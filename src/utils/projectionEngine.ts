import {
  DEFAULT_PANINI_D,
  EXPORT_FORMATS,
  ExportFormat,
  InputAspectMode,
  ProjectionMode,
  RenderBackend,
} from '../types/panorama';

const DEG_TO_RAD = Math.PI / 180;

const VERTEX_SHADER_SRC = `
attribute vec2 a_position;
varying vec2 v_ndc;

void main() {
  v_ndc = a_position;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Multi-projection inverse mapping supporting Pitch + Yaw (Roll = 0°),
// seamless ±180° horizontal wrap-around bilinear interpolation, optional 4x RGSS,
// and optional subtle unsharp-mask crispness enhancement for Atlas feature matching.
const FRAGMENT_SHADER_SRC = `
precision highp float;

varying vec2 v_ndc;

uniform sampler2D u_tex;
uniform vec2 u_srcSize;
uniform vec2 u_outSize;
uniform float u_projMode;
uniform float u_yawRad;
uniform float u_pitchRad;
uniform float u_tanHalfH;
uniform float u_tanHalfV;
uniform float u_halfHRad;
uniform float u_halfVRad;
uniform float u_paniniD;
uniform float u_paniniXMax;
uniform float u_paniniYMax;
uniform float u_maxLatRad;
uniform float u_supersample;
uniform float u_sharpen;

const float TWO_PI = 6.28318530717958647692;

float modPos(float a, float m) {
  return a - m * floor(a / m);
}

vec4 sampleBilinearSeamless(float u, float vTop) {
  float w = u_srcSize.x;
  float h = u_srcSize.y;

  float sx = u * w - 0.5;
  float sy = vTop * h - 0.5;

  float x0 = floor(sx);
  float y0 = floor(sy);
  float fx = sx - x0;
  float fy = sy - y0;

  float ix0 = modPos(x0, w);
  float ix1 = modPos(x0 + 1.0, w);
  float iy0 = clamp(y0, 0.0, h - 1.0);
  float iy1 = clamp(y0 + 1.0, 0.0, h - 1.0);

  vec4 c00 = texture2D(u_tex, vec2((ix0 + 0.5) / w, (iy0 + 0.5) / h));
  vec4 c10 = texture2D(u_tex, vec2((ix1 + 0.5) / w, (iy0 + 0.5) / h));
  vec4 c01 = texture2D(u_tex, vec2((ix0 + 0.5) / w, (iy1 + 0.5) / h));
  vec4 c11 = texture2D(u_tex, vec2((ix1 + 0.5) / w, (iy1 + 0.5) / h));

  return mix(mix(c00, c10, fx), mix(c01, c11, fx), fy);
}

vec4 renderRay(vec2 ndc) {
  float lon = 0.0;
  float lat = 0.0;

  if (u_projMode > 1.5) {
    // Cylindrical mode
    lon = u_yawRad + ndc.x * u_halfHRad;
    lat = u_pitchRad + ndc.y * u_halfVRad;
  } else if (u_projMode > 0.5) {
    // Panini mode with exact pitch rotation
    float x = ndc.x * u_paniniXMax;
    float y = ndc.y * u_paniniYMax;
    float d = u_paniniD;
    float m = x / (d + 1.0);
    float m2 = m * m;
    float disc = max(0.0, 1.0 + m2 * (1.0 - d * d));
    float cosT = (-m2 * d + sqrt(disc)) / (m2 + 1.0);
    float sinT = m * (d + cosT);
    float theta = atan(sinT, cosT);
    float baseLat = atan(y * (d + cosT) / (d + 1.0));

    float cosL = cos(baseLat);
    float rx = cosL * sin(theta);
    float ry = sin(baseLat);
    float rz = cosL * cos(theta);

    float cosP = cos(u_pitchRad);
    float sinP = sin(u_pitchRad);
    float py = ry * cosP + rz * sinP;
    float pz = -ry * sinP + rz * cosP;

    float hDist = max(length(vec2(rx, pz)), 1e-6);
    lon = u_yawRad + atan(rx, pz);
    lat = atan(py, hDist);
  } else {
    // Exact Rectilinear pinhole with Pitch + Yaw (Roll = 0°)
    float rx = ndc.x * u_tanHalfH;
    float ry = ndc.y * u_tanHalfV;
    float rz = 1.0;

    float cosP = cos(u_pitchRad);
    float sinP = sin(u_pitchRad);
    float py = ry * cosP + rz * sinP;
    float pz = -ry * sinP + rz * cosP;

    float cosY = cos(u_yawRad);
    float sinY = sin(u_yawRad);
    float wx = rx * cosY + pz * sinY;
    float wy = py;
    float wz = -rx * sinY + pz * cosY;

    float hDist = max(length(vec2(wx, wz)), 1e-6);
    lon = atan(wx, wz);
    lat = atan(wy, hDist);
  }

  float u = (lon / TWO_PI) + 0.5;
  float vTop = 0.5 - (lat / (2.0 * u_maxLatRad));

  return sampleBilinearSeamless(u, vTop);
}

vec4 samplePixel(vec2 ndc) {
  if (u_supersample > 0.5) {
    vec2 pxStep = 2.0 / u_outSize;
    vec4 acc = vec4(0.0);
    acc += renderRay(ndc + pxStep * vec2(-0.375, -0.125));
    acc += renderRay(ndc + pxStep * vec2( 0.125, -0.375));
    acc += renderRay(ndc + pxStep * vec2( 0.375,  0.125));
    acc += renderRay(ndc + pxStep * vec2(-0.125,  0.375));
    return acc * 0.25;
  }
  return renderRay(ndc);
}

void main() {
  vec4 center = samplePixel(v_ndc);
  if (u_sharpen > 0.01) {
    vec2 step = 2.0 / u_outSize;
    vec4 blur = (
      renderRay(v_ndc + vec2(step.x, 0.0)) +
      renderRay(v_ndc - vec2(step.x, 0.0)) +
      renderRay(v_ndc + vec2(0.0, step.y)) +
      renderRay(v_ndc - vec2(0.0, step.y))
    ) * 0.25;
    vec3 sharpened = clamp(center.rgb + (center.rgb - blur.rgb) * u_sharpen, 0.0, 1.0);
    gl_FragColor = vec4(sharpened, 1.0);
  } else {
    gl_FragColor = center;
  }
}
`;

export interface RenderOptions {
  projectionMode: ProjectionMode;
  yawDeg: number;
  pitchDeg: number;
  hfovDeg: number;
  cylindricalVfovDeg: number;
  paniniD?: number;
  inputMode: InputAspectMode;
  width: number;
  height: number;
  supersample?: boolean;
  sharpen?: number;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL shader');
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
  if (!program) throw new Error('Failed to create WebGL program');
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
        u_projMode: gl.getUniformLocation(program, 'u_projMode'),
        u_yawRad: gl.getUniformLocation(program, 'u_yawRad'),
        u_pitchRad: gl.getUniformLocation(program, 'u_pitchRad'),
        u_tanHalfH: gl.getUniformLocation(program, 'u_tanHalfH'),
        u_tanHalfV: gl.getUniformLocation(program, 'u_tanHalfV'),
        u_halfHRad: gl.getUniformLocation(program, 'u_halfHRad'),
        u_halfVRad: gl.getUniformLocation(program, 'u_halfVRad'),
        u_paniniD: gl.getUniformLocation(program, 'u_paniniD'),
        u_paniniXMax: gl.getUniformLocation(program, 'u_paniniXMax'),
        u_paniniYMax: gl.getUniformLocation(program, 'u_paniniYMax'),
        u_maxLatRad: gl.getUniformLocation(program, 'u_maxLatRad'),
        u_supersample: gl.getUniformLocation(program, 'u_supersample'),
        u_sharpen: gl.getUniformLocation(program, 'u_sharpen'),
      };

      this.backend = 'webgl';
    } catch {
      this.gl = null;
      this.backend = 'canvas2d';
    }
  }

  private fitSourceIfNeeded(source: HTMLImageElement | HTMLCanvasElement, maxDim: number) {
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
    const {
      projectionMode,
      width,
      height,
      yawDeg,
      pitchDeg,
      hfovDeg,
      cylindricalVfovDeg,
      paniniD = DEFAULT_PANINI_D,
      inputMode,
      supersample = true,
      sharpen = 0.0,
    } = options;

    if (this.glCanvas.width !== width || this.glCanvas.height !== height) {
      this.glCanvas.width = width;
      this.glCanvas.height = height;
    }

    const aspect = height / width;
    const halfHRad = hfovDeg * DEG_TO_RAD * 0.5;
    const halfVRad = cylindricalVfovDeg * DEG_TO_RAD * 0.5;
    const tanHalfH = Math.tan(halfHRad);
    const tanHalfV = aspect * tanHalfH;
    const paniniXMax = ((paniniD + 1) * Math.sin(halfHRad)) / (paniniD + Math.cos(halfHRad));
    const paniniYMax = aspect * paniniXMax;
    const maxLatRad = (inputMode === '3:1' ? 60 : 90) * DEG_TO_RAD;
    const projCode = projectionMode === 'cylindrical' ? 2.0 : projectionMode === 'panini' ? 1.0 : 0.0;

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);

    gl.uniform1i(this.uniforms.u_tex, 0);
    gl.uniform2f(this.uniforms.u_srcSize, this.sourceWidth, this.sourceHeight);
    gl.uniform2f(this.uniforms.u_outSize, width, height);
    gl.uniform1f(this.uniforms.u_projMode, projCode);
    gl.uniform1f(this.uniforms.u_yawRad, yawDeg * DEG_TO_RAD);
    gl.uniform1f(this.uniforms.u_pitchRad, pitchDeg * DEG_TO_RAD);
    gl.uniform1f(this.uniforms.u_tanHalfH, tanHalfH);
    gl.uniform1f(this.uniforms.u_tanHalfV, tanHalfV);
    gl.uniform1f(this.uniforms.u_halfHRad, halfHRad);
    gl.uniform1f(this.uniforms.u_halfVRad, halfVRad);
    gl.uniform1f(this.uniforms.u_paniniD, paniniD);
    gl.uniform1f(this.uniforms.u_paniniXMax, paniniXMax);
    gl.uniform1f(this.uniforms.u_paniniYMax, paniniYMax);
    gl.uniform1f(this.uniforms.u_maxLatRad, maxLatRad);
    gl.uniform1f(this.uniforms.u_supersample, supersample ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_sharpen, sharpen);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private renderCanvas2D(ctx: CanvasRenderingContext2D, options: RenderOptions): void {
    if (!this.lastSourceElement) return;
    const srcImg = this.prepareCanvas2DFallbackData(this.lastSourceElement);
    if (!srcImg) return;

    const {
      projectionMode,
      width,
      height,
      yawDeg,
      pitchDeg,
      hfovDeg,
      cylindricalVfovDeg,
      paniniD = DEFAULT_PANINI_D,
      inputMode,
    } = options;

    const srcData = srcImg.data;
    const srcW = srcImg.width;
    const srcH = srcImg.height;
    const outImg = ctx.createImageData(width, height);
    const outData = outImg.data;

    const aspect = height / width;
    const halfHRad = hfovDeg * DEG_TO_RAD * 0.5;
    const halfVRad = cylindricalVfovDeg * DEG_TO_RAD * 0.5;
    const tanHalfH = Math.tan(halfHRad);
    const tanHalfV = aspect * tanHalfH;
    const paniniXMax = ((paniniD + 1) * Math.sin(halfHRad)) / (paniniD + Math.cos(halfHRad));
    const paniniYMax = aspect * paniniXMax;
    const yawRad = yawDeg * DEG_TO_RAD;
    const pitchRad = pitchDeg * DEG_TO_RAD;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);
    const maxLatRad = (inputMode === '3:1' ? 60 : 90) * DEG_TO_RAD;
    const invTwoPi = 1 / (2 * Math.PI);
    const invTwoMaxLat = 1 / (2 * maxLatRad);

    for (let py = 0; py < height; py++) {
      const ny = 1 - (2 * (py + 0.5)) / height;
      const ry = ny * tanHalfV;
      const rowOffset = py * width * 4;

      for (let px = 0; px < width; px++) {
        const nx = (2 * (px + 0.5)) / width - 1;
        let lon = 0;
        let lat = 0;

        if (projectionMode === 'cylindrical') {
          lon = yawRad + nx * halfHRad;
          lat = pitchRad + ny * halfVRad;
        } else if (projectionMode === 'panini') {
          const x = nx * paniniXMax;
          const y = ny * paniniYMax;
          const m = x / (paniniD + 1);
          const m2 = m * m;
          const disc = Math.max(0, 1 + m2 * (1 - paniniD * paniniD));
          const cosT = (-m2 * paniniD + Math.sqrt(disc)) / (m2 + 1);
          const sinT = m * (paniniD + cosT);
          const theta = Math.atan2(sinT, cosT);
          const baseLat = Math.atan((y * (paniniD + cosT)) / (paniniD + 1));
          const cosL = Math.cos(baseLat);
          const rx = cosL * Math.sin(theta);
          const pr = Math.sin(baseLat);
          const rz = cosL * Math.cos(theta);
          const pwy = pr * cosP + rz * sinP;
          const pwz = -pr * sinP + rz * cosP;
          lon = yawRad + Math.atan2(rx, pwz);
          lat = Math.atan2(pwy, Math.sqrt(rx * rx + pwz * pwz));
        } else {
          const rx = nx * tanHalfH;
          const rz = 1;
          const pry = ry * cosP + rz * sinP;
          const prz = -ry * sinP + rz * cosP;
          const wx = rx * cosY + prz * sinY;
          const wy = pry;
          const wz = -rx * sinY + prz * cosY;
          lon = Math.atan2(wx, wz);
          lat = Math.atan2(wy, Math.sqrt(wx * wx + wz * wz));
        }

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
        outData[oIdx] = srcData[idx00] * w00 + srcData[idx10] * w10 + srcData[idx01] * w01 + srcData[idx11] * w11;
        outData[oIdx + 1] = srcData[idx00 + 1] * w00 + srcData[idx10 + 1] * w10 + srcData[idx01 + 1] * w01 + srcData[idx11 + 1] * w11;
        outData[oIdx + 2] = srcData[idx00 + 2] * w00 + srcData[idx10 + 2] * w10 + srcData[idx01 + 2] * w01 + srcData[idx11 + 2] * w11;
        outData[oIdx + 3] = 255;
      }
    }

    ctx.putImageData(outImg, 0, 0);
  }

  public async renderToBlob(options: RenderOptions, format: ExportFormat): Promise<Blob> {
    const outCanvas = document.createElement('canvas');
    this.renderToCanvas(outCanvas, options);
    const fmt = EXPORT_FORMATS.find((f) => f.id === format) ?? EXPORT_FORMATS[0];
    return new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error(`${fmt.label}エンコードに失敗しました`));
        },
        fmt.mime,
        fmt.quality,
      );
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
