import { InputAspectMode, RenderBackend } from '../types/panorama';

const DEG_TO_RAD = Math.PI / 180;

const VERTEX_SHADER_SRC = `
attribute vec2 a_position;
varying vec2 v_ndc;

void main() {
  v_ndc = a_position;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Exact equirectangular-to-rectilinear inverse mapping with manual seamless wrap-around
// bilinear interpolation (works on ANY non-power-of-two texture size in WebGL1/2)
// and optional 2x2 rotated-grid supersampling (RGSS) for alias-free architectural lines.
const FRAGMENT_SHADER_SRC = `
precision highp float;

varying vec2 v_ndc;

uniform sampler2D u_tex;
uniform vec2 u_srcSize;
uniform vec2 u_outSize;
uniform float u_yawRad;
uniform float u_tanHalfH;
uniform float u_tanHalfV;
uniform float u_maxLatRad;
uniform float u_supersample;

const float PI = 3.14159265358979323846;
const float TWO_PI = 6.28318530717958647692;

float modPos(float a, float m) {
  return a - m * floor(a / m);
}

vec4 sampleBilinearSeamless(float u, float vTop) {
  float w = u_srcSize.x;
  float h = u_srcSize.y;

  // Map normalized coordinates to continuous texel-center indices
  float sx = u * w - 0.5;
  float sy = vTop * h - 0.5;

  float x0 = floor(sx);
  float y0 = floor(sy);
  float fx = sx - x0;
  float fy = sy - y0;

  // Seamless horizontal wrap-around at +-180 degrees
  float ix0 = modPos(x0, w);
  float ix1 = modPos(x0 + 1.0, w);

  // Clamp vertically to valid image latitude range
  float iy0 = clamp(y0, 0.0, h - 1.0);
  float iy1 = clamp(y0 + 1.0, 0.0, h - 1.0);

  vec2 uv00 = vec2((ix0 + 0.5) / w, (iy0 + 0.5) / h);
  vec2 uv10 = vec2((ix1 + 0.5) / w, (iy0 + 0.5) / h);
  vec2 uv01 = vec2((ix0 + 0.5) / w, (iy1 + 0.5) / h);
  vec2 uv11 = vec2((ix1 + 0.5) / w, (iy1 + 0.5) / h);

  vec4 c00 = texture2D(u_tex, uv00);
  vec4 c10 = texture2D(u_tex, uv10);
  vec4 c01 = texture2D(u_tex, uv01);
  vec4 c11 = texture2D(u_tex, uv11);

  return mix(mix(c00, c10, fx), mix(c01, c11, fx), fy);
}

vec4 renderRay(vec2 ndc) {
  float rx = ndc.x * u_tanHalfH;
  float ry = ndc.y * u_tanHalfV;
  float rz = 1.0;

  // Clockwise yaw around +Y up axis; Pitch = 0, Roll = 0 strictly locked
  float cosY = cos(u_yawRad);
  float sinY = sin(u_yawRad);
  float wx = rx * cosY + rz * sinY;
  float wy = ry;
  float wz = -rx * sinY + rz * cosY;

  float hDist = max(length(vec2(wx, wz)), 1e-6);
  float lon = atan(wx, wz);
  float lat = atan(wy, hDist);

  float u = (lon / TWO_PI) + 0.5;
  float vTop = 0.5 - (lat / (2.0 * u_maxLatRad));

  return sampleBilinearSeamless(u, vTop);
}

void main() {
  if (u_supersample > 0.5) {
    // 4-tap rotated grid supersampling in output pixel space
    vec2 pxStep = 2.0 / u_outSize;
    vec4 acc = vec4(0.0);
    acc += renderRay(v_ndc + pxStep * vec2(-0.375, -0.125));
    acc += renderRay(v_ndc + pxStep * vec2( 0.125, -0.375));
    acc += renderRay(v_ndc + pxStep * vec2( 0.375,  0.125));
    acc += renderRay(v_ndc + pxStep * vec2(-0.125,  0.375));
    gl_FragColor = acc * 0.25;
  } else {
    gl_FragColor = renderRay(v_ndc);
  }
}
`;

export interface RenderOptions {
  yawDeg: number;
  hfovDeg: number;
  inputMode: InputAspectMode;
  width: number;
  height: number;
  supersample?: boolean;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to create WebGL shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Failed to create WebGL program');
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'Unknown program link error';
    gl.deleteProgram(program);
    throw new Error(log);
  }
  return program;
}

export class ProjectionEngine {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vertexBuffer: WebGLBuffer | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private maxTextureSize = 4096;

  private sourceWidth = 0;
  private sourceHeight = 0;
  private sourceImageData: ImageData | null = null;
  private lastSourceElement: HTMLImageElement | HTMLCanvasElement | null = null;
  private contextLost = false;

  public backend: RenderBackend = 'canvas2d';
  public onContextLostChange?: (lost: boolean) => void;

  private readonly handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.backend = 'canvas2d';
    this.onContextLostChange?.(true);
  };

  private readonly handleContextRestored = () => {
    this.contextLost = false;
    this.initWebGL();
    if (this.lastSourceElement && this.gl) {
      this.uploadTexture(this.lastSourceElement);
    }
    this.onContextLostChange?.(false);
  };

  constructor() {
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.glCanvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    this.initWebGL();
  }

  private initWebGL(): void {
    try {
      const gl = this.glCanvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      if (!gl) {
        this.backend = 'canvas2d';
        return;
      }

      const program = createProgram(gl);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW,
      );

      const posLoc = gl.getAttribLocation(program, 'a_position');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      // NEAREST so the shader's manual bilinear interpolation accesses exact texel centers
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      this.gl = gl;
      this.program = program;
      this.vertexBuffer = buffer;
      this.texture = texture;
      this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;

      this.uniforms = {
        u_tex: gl.getUniformLocation(program, 'u_tex'),
        u_srcSize: gl.getUniformLocation(program, 'u_srcSize'),
        u_outSize: gl.getUniformLocation(program, 'u_outSize'),
        u_yawRad: gl.getUniformLocation(program, 'u_yawRad'),
        u_tanHalfH: gl.getUniformLocation(program, 'u_tanHalfH'),
        u_tanHalfV: gl.getUniformLocation(program, 'u_tanHalfV'),
        u_maxLatRad: gl.getUniformLocation(program, 'u_maxLatRad'),
        u_supersample: gl.getUniformLocation(program, 'u_supersample'),
      };

      this.backend = 'webgl';
    } catch {
      this.gl = null;
      this.backend = 'canvas2d';
    }
  }

  private fitSourceIfNeeded(source: HTMLImageElement | HTMLCanvasElement, maxDim: number): {
    el: HTMLImageElement | HTMLCanvasElement;
    w: number;
    h: number;
  } {
    const origW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const origH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (origW <= maxDim && origH <= maxDim) {
      return { el: source, w: origW, h: origH };
    }
    const scale = maxDim / Math.max(origW, origH);
    const w = Math.max(1, Math.round(origW * scale));
    const h = Math.max(1, Math.round(origH * scale));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, w, h);
    }
    return { el: off, w, h };
  }

  private uploadTexture(source: HTMLImageElement | HTMLCanvasElement): void {
    if (!this.gl || !this.texture) return;
    const gl = this.gl;
    const fitted = this.fitSourceIfNeeded(source, this.maxTextureSize);
    this.sourceWidth = fitted.w;
    this.sourceHeight = fitted.h;

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitted.el);
  }

  public setSource(source: HTMLImageElement | HTMLCanvasElement): void {
    this.lastSourceElement = source;
    const origW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const origH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    this.sourceWidth = origW;
    this.sourceHeight = origH;
    this.sourceImageData = null;

    if (this.gl && !this.contextLost) {
      this.uploadTexture(source);
    } else {
      this.prepareCanvas2DFallbackData(source);
    }
  }

  private prepareCanvas2DFallbackData(source: HTMLImageElement | HTMLCanvasElement): ImageData | null {
    if (this.sourceImageData) return this.sourceImageData;
    const fitted = this.fitSourceIfNeeded(source, 4096);
    const canvas = document.createElement('canvas');
    canvas.width = fitted.w;
    canvas.height = fitted.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(fitted.el, 0, 0);
    this.sourceImageData = ctx.getImageData(0, 0, fitted.w, fitted.h);
    this.sourceWidth = fitted.w;
    this.sourceHeight = fitted.h;
    return this.sourceImageData;
  }

  public hasSource(): boolean {
    return this.lastSourceElement !== null && this.sourceWidth > 0 && this.sourceHeight > 0;
  }

  public renderToCanvas(target: HTMLCanvasElement, options: RenderOptions): void {
    if (!this.hasSource()) return;

    const { width, height } = options;
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;

    const ctx = target.getContext('2d');
    if (!ctx) return;

    if (this.gl && this.program && this.texture && !this.contextLost) {
      this.renderWebGL(options);
      ctx.drawImage(this.glCanvas, 0, 0, width, height);
    } else {
      this.renderCanvas2D(ctx, options);
    }
  }

  private renderWebGL(options: RenderOptions): void {
    const gl = this.gl!;
    const { width, height, yawDeg, hfovDeg, inputMode, supersample = true } = options;

    if (this.glCanvas.width !== width || this.glCanvas.height !== height) {
      this.glCanvas.width = width;
      this.glCanvas.height = height;
    }

    const tanHalfH = Math.tan((hfovDeg * DEG_TO_RAD) * 0.5);
    const tanHalfV = (height / width) * tanHalfH;
    const maxLatRad = (inputMode === '3:1' ? 60 : 90) * DEG_TO_RAD;

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);

    gl.uniform1i(this.uniforms.u_tex, 0);
    gl.uniform2f(this.uniforms.u_srcSize, this.sourceWidth, this.sourceHeight);
    gl.uniform2f(this.uniforms.u_outSize, width, height);
    gl.uniform1f(this.uniforms.u_yawRad, yawDeg * DEG_TO_RAD);
    gl.uniform1f(this.uniforms.u_tanHalfH, tanHalfH);
    gl.uniform1f(this.uniforms.u_tanHalfV, tanHalfV);
    gl.uniform1f(this.uniforms.u_maxLatRad, maxLatRad);
    gl.uniform1f(this.uniforms.u_supersample, supersample ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /**
   * Pure Canvas 2D inverse-mapping fallback with exact bilinear interpolation
   * and seamless horizontal modulo wrap-around.
   */
  private renderCanvas2D(ctx: CanvasRenderingContext2D, options: RenderOptions): void {
    if (!this.lastSourceElement) return;
    const srcImg = this.prepareCanvas2DFallbackData(this.lastSourceElement);
    if (!srcImg) return;

    const { width, height, yawDeg, hfovDeg, inputMode } = options;
    const srcData = srcImg.data;
    const srcW = srcImg.width;
    const srcH = srcImg.height;

    const outImg = ctx.createImageData(width, height);
    const outData = outImg.data;

    const tanHalfH = Math.tan((hfovDeg * DEG_TO_RAD) * 0.5);
    const tanHalfV = (height / width) * tanHalfH;
    const yawRad = yawDeg * DEG_TO_RAD;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const maxLatRad = (inputMode === '3:1' ? 60 : 90) * DEG_TO_RAD;
    const invTwoPi = 1 / (2 * Math.PI);
    const invTwoMaxLat = 1 / (2 * maxLatRad);

    for (let py = 0; py < height; py++) {
      const ny = 1 - (2 * (py + 0.5)) / height;
      const ry = ny * tanHalfV;
      const rowOffset = py * width * 4;

      for (let px = 0; px < width; px++) {
        const nx = (2 * (px + 0.5)) / width - 1;
        const rx = nx * tanHalfH;
        const rz = 1;

        const wx = rx * cosY + rz * sinY;
        const wy = ry;
        const wz = -rx * sinY + rz * cosY;

        const lon = Math.atan2(wx, wz);
        const hDist = Math.sqrt(wx * wx + wz * wz);
        const lat = Math.atan2(wy, hDist);

        const u = lon * invTwoPi + 0.5;
        const vTop = 0.5 - lat * invTwoMaxLat;

        const sx = u * srcW - 0.5;
        const sy = vTop * srcH - 0.5;

        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;

        const ix0 = ((x0 % srcW) + srcW) % srcW;
        const ix1 = (ix0 + 1) % srcW;
        const iy0 = y0 < 0 ? 0 : y0 >= srcH ? srcH - 1 : y0;
        const iy1 = y0 + 1 < 0 ? 0 : y0 + 1 >= srcH ? srcH - 1 : y0 + 1;

        const idx00 = (iy0 * srcW + ix0) * 4;
        const idx10 = (iy0 * srcW + ix1) * 4;
        const idx01 = (iy1 * srcW + ix0) * 4;
        const idx11 = (iy1 * srcW + ix1) * 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const oIdx = rowOffset + px * 4;
        outData[oIdx] =
          srcData[idx00] * w00 +
          srcData[idx10] * w10 +
          srcData[idx01] * w01 +
          srcData[idx11] * w11;
        outData[oIdx + 1] =
          srcData[idx00 + 1] * w00 +
          srcData[idx10 + 1] * w10 +
          srcData[idx01 + 1] * w01 +
          srcData[idx11 + 1] * w11;
        outData[oIdx + 2] =
          srcData[idx00 + 2] * w00 +
          srcData[idx10 + 2] * w10 +
          srcData[idx01 + 2] * w01 +
          srcData[idx11 + 2] * w11;
        outData[oIdx + 3] = 255;
      }
    }

    ctx.putImageData(outImg, 0, 0);
  }

  public async renderToPngBlob(options: RenderOptions): Promise<Blob> {
    const outCanvas = document.createElement('canvas');
    this.renderToCanvas(outCanvas, options);
    return new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('PNGエンコードに失敗しました'));
        }
      }, 'image/png');
    });
  }

  public dispose(): void {
    this.glCanvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.glCanvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.vertexBuffer) this.gl.deleteBuffer(this.vertexBuffer);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.sourceImageData = null;
    this.lastSourceElement = null;
  }
}
