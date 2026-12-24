import { CameraShot, ExportFormat, InputAspectMode, ProjectionMode } from '../types/panorama';
import { normalizeYaw360 } from './geometry';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const DEFAULT_ATLAS_BASE_URL = 'https://api.atlas-beta.worldlabs.ai/api/v2';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface QuatXYZW {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface CameraIntrinsics {
  width: number;
  height: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  hfovDeg: number;
  vfovDeg: number;
  model: 'pinhole';
}

export interface CameraPoseEntry {
  index: string;
  id: string;
  filename: string;
  tier: CameraShot['tier'];
  yawDeg: number;
  pitchDeg: number;
  rollDeg: 0;
  coordinateSystem: 'rub';
  position: Vec3;
  quaternion: QuatXYZW;
  /** Row-major 4x4 camera-to-world transformation matrix (OpenGL / Three.js RUB, camera looks down -Z). */
  worldFromCamera4x4: number[];
  intrinsics: CameraIntrinsics;
}

export interface AtlasManifestOptions {
  sourceName: string;
  inputMode: InputAspectMode;
  projectionMode: ProjectionMode;
  width: number;
  height: number;
  hfovDeg: number;
  yawOffsetDeg: number;
  exportFormat: ExportFormat;
  /** Optional synthetic radial offset in meters from panorama origin (0 = pure rotation). */
  syntheticRadiusM?: number;
  /** Camera height (Y) in meters. */
  cameraHeightM?: number;
}

export interface AtlasApiConfig {
  baseUrl: string;
  apiKey: string;
  taskPath: string;
  uploadMode: 'assets' | 'inline';
  includeExplicitPose: boolean;
  canonicalizeToFirstFrame: boolean;
  syntheticRadiusM: number;
  cameraHeightM: number;
}

export interface AtlasLogEntry {
  time: string;
  level: 'info' | 'success' | 'error';
  message: string;
}

/**
 * Exact pinhole camera intrinsics matching our Rectilinear projection shader.
 * Square pixels (fx === fy), principal point at exact image center.
 */
export function computePinholeIntrinsics(
  width: number,
  height: number,
  hfovDeg: number,
): CameraIntrinsics {
  const halfH = hfovDeg * DEG_TO_RAD * 0.5;
  const tanHalfH = Math.tan(halfH);
  const fx = (width * 0.5) / Math.max(1e-6, tanHalfH);
  const fy = fx;
  const vfovDeg = 2 * Math.atan((height * 0.5) / fx) * RAD_TO_DEG;

  return {
    width,
    height,
    fx: round6(fx),
    fy: round6(fy),
    cx: round6(width * 0.5),
    cy: round6(height * 0.5),
    hfovDeg: round4(hfovDeg),
    vfovDeg: round4(vfovDeg),
    model: 'pinhole',
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round6(n: number): number {
  return Math.round(n * 1000000) / 1000000;
}

/**
 * Exact camera-to-world pose in OpenGL / Three.js RUB (Right-Up-Back) convention:
 * - World axes: +X right, +Y up, +Z backward (camera at identity looks along -Z).
 * - Clockwise yaw (0° Front -> 90° Right -> 180° Back -> 270° Left) = right-hand rotation by -yaw around +Y.
 * - Positive pitch (looking UP toward ceiling) = right-hand rotation by +pitch around local +X.
 * - Roll strictly 0°.
 */
export function computeCameraPoseRub(
  yawDeg: number,
  pitchDeg: number,
  cameraHeightM = 1.5,
  syntheticRadiusM = 0,
): {
  position: Vec3;
  quaternion: QuatXYZW;
  worldFromCamera4x4: number[];
} {
  const yawRad = yawDeg * DEG_TO_RAD;
  const pitchRad = pitchDeg * DEG_TO_RAD;

  // q = qYaw(-yawRad) * qPitch(+pitchRad)
  const halfY = -yawRad * 0.5;
  const halfP = pitchRad * 0.5;
  const cY = Math.cos(halfY);
  const sY = Math.sin(halfY);
  const cP = Math.cos(halfP);
  const sP = Math.sin(halfP);

  const qx = cY * sP;
  const qy = sY * cP;
  const qz = -sY * sP;
  const qw = cY * cP;

  // Normalize defensively
  const norm = Math.hypot(qx, qy, qz, qw) || 1;
  const x = qx / norm;
  const y = qy / norm;
  const z = qz / norm;
  const w = qw / norm;

  // Forward direction in world space (camera local -Z rotated by q)
  // Rotate vector (0, 0, -1) by q:
  const fx = -2 * (x * z + w * y);
  const fy = -2 * (y * z - w * x);
  const fz = -(1 - 2 * (x * x + y * y));

  // Optional tiny synthetic position offset along horizontal forward direction
  const hLen = Math.hypot(fx, fz) || 1;
  const px = syntheticRadiusM > 0 ? (fx / hLen) * syntheticRadiusM : 0;
  const py = cameraHeightM;
  const pz = syntheticRadiusM > 0 ? (fz / hLen) * syntheticRadiusM : 0;

  // 3x3 rotation matrix from unit quaternion (row-major)
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);

  const worldFromCamera4x4 = [
    round6(r00), round6(r01), round6(r02), round6(px),
    round6(r10), round6(r11), round6(r12), round6(py),
    round6(r20), round6(r21), round6(r22), round6(pz),
    0, 0, 0, 1,
  ];

  return {
    position: { x: round6(px), y: round6(py), z: round6(pz) },
    quaternion: { x: round6(x), y: round6(y), z: round6(z), w: round6(w) },
    worldFromCamera4x4,
  };
}

export function buildCameraPoseEntries(
  shots: CameraShot[],
  options: AtlasManifestOptions,
): CameraPoseEntry[] {
  const intrinsics = computePinholeIntrinsics(options.width, options.height, options.hfovDeg);
  const heightM = options.cameraHeightM ?? 1.5;
  const radiusM = options.syntheticRadiusM ?? 0;

  return shots.map((shot) => {
    const yawDeg = round4(normalizeYaw360(shot.baseYaw + options.yawOffsetDeg));
    const pitchDeg = round4(shot.pitchDeg);
    const pose = computeCameraPoseRub(yawDeg, pitchDeg, heightM, radiusM);

    return {
      index: shot.index,
      id: shot.id,
      filename: shot.filename,
      tier: shot.tier,
      yawDeg,
      pitchDeg,
      rollDeg: 0,
      coordinateSystem: 'rub',
      position: pose.position,
      quaternion: pose.quaternion,
      worldFromCamera4x4: pose.worldFromCamera4x4,
      intrinsics,
    };
  });
}

export function buildAtlasManifest(shots: CameraShot[], options: AtlasManifestOptions) {
  const cameras = buildCameraPoseEntries(shots, options);
  return {
    schema: 'equi4-atlas-cameras/v1',
    source: options.sourceName,
    coordinateConvention: {
      system: 'rub',
      description: 'OpenGL / Three.js right-handed Right(+X)-Up(+Y)-Back(+Z); camera looks down local -Z',
      quaternionOrder: 'xyzw',
      matrixOrder: 'row-major',
      transformDirection: 'worldFromCamera',
      units: 'meters',
    },
    projectionMode: options.projectionMode,
    inputFormat: options.inputMode,
    shotCount: cameras.length,
    cameras,
  };
}

export interface FrameAssetRef {
  filename: string;
  assetId?: string;
  inlineBase64?: string;
  mimeType?: string;
}

/**
 * Builds the JSON request body matching World Labs Atlas API v2 `/tasks:images2PosedRGBD`
 * with optional explicit camera poses (position + quaternion XYZW + pinhole intrinsics).
 */
export function buildAtlasTaskPayload(
  shots: CameraShot[],
  options: AtlasManifestOptions,
  refs: FrameAssetRef[],
  config: Pick<AtlasApiConfig, 'includeExplicitPose' | 'canonicalizeToFirstFrame'>,
) {
  const poses = buildCameraPoseEntries(shots, options);

  const frames = shots.map((shot, idx) => {
    const ref = refs[idx] ?? { filename: shot.filename, assetId: `<ASSET_ID_${shot.index}>` };
    const pose = poses[idx];
    const mimeType = ref.mimeType || 'image/webp';

    const imageAsset = ref.assetId
      ? { assetId: ref.assetId }
      : ref.inlineBase64
        ? {
            base64: ref.inlineBase64.startsWith('data:')
              ? ref.inlineBase64
              : `data:${mimeType};base64,${ref.inlineBase64}`,
          }
        : { assetId: `<UPLOAD_AND_SET_ASSET_ID_${shot.index}>` };

    if (!config.includeExplicitPose) {
      return { imageAsset };
    }

    // Official World Labs Atlas v2 camera schema (verified against worldlabsai/atlas-camera-studio)
    return {
      imageAsset,
      camera: {
        intrinsics: {
          width: pose.intrinsics.width,
          height: pose.intrinsics.height,
          fx: pose.intrinsics.fx,
          fy: pose.intrinsics.fy,
          cx: pose.intrinsics.cx,
          cy: pose.intrinsics.cy,
        },
        extrinsics: {
          position: [pose.position.x, pose.position.y, pose.position.z],
          quaternion: [pose.quaternion.x, pose.quaternion.y, pose.quaternion.z, pose.quaternion.w],
          coordinateSystem: 'rub',
        },
      },
    };
  });

  return {
    frames,
    canonicalizeToFirstFrame: config.canonicalizeToFirstFrame,
    targetResolution: [options.width, options.height],
  };
}

/**
 * Generates a standalone Node.js 20+ CLI uploader script (`upload_to_atlas.mjs`) that
 * reads the exported images + `cameras.json` in the same folder, submits via either
 * Assets API (`POST /assets` with `{ asset: { ... } }` wrapper) or official inline
 * data-URI base64 (`imageAsset.base64`), attaches exact RUB camera intrinsics/extrinsics
 * when enabled, and polls `GET /operations/{id}`. Zero extra npm dependencies required.
 */
export function generateAtlasNodeScript(config: {
  baseUrl: string;
  taskPath: string;
  uploadMode?: 'assets' | 'inline';
  includeExplicitPose: boolean;
  canonicalizeToFirstFrame: boolean;
}): string {
  const cleanBase = config.baseUrl.replace(/\/+$/, '');
  const cleanTask = config.taskPath.startsWith('/') ? config.taskPath : `/${config.taskPath}`;
  const defaultUploadMode = config.uploadMode ?? 'assets';

  return `#!/usr/bin/env node
/**
 * World Labs Atlas API v2 — Posed Multi-View Uploader (generated by Equi4 Viewfinder)
 *
 * Usage:
 *   WLT_API_KEY="your_project_api_key" node upload_to_atlas.mjs
 *
 * Optional env vars:
 *   WLT_API_BASE_URL="${cleanBase}"
 *   WLT_TASK_PATH="${cleanTask}"
 *   WLT_UPLOAD_MODE="${defaultUploadMode}"   ("assets" or "inline")
 *   WLT_INCLUDE_POSE="${config.includeExplicitPose ? 'true' : 'false'}"
 *   WLT_RUN_SPLATS="draft" | "refine"  (optional Stage 2: submit exact cameras.json poses + Stage 1 depth to /tasks:posedImages2Splats)
 *
 * Requirements:
 *   Node.js 20+ (no npm install required)
 *   API Key Scopes: assets.create, assets.read, tasks.create, operations.read
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.WLT_API_BASE_URL || '${cleanBase}').replace(/\\/+$/, '');
const TASK_PATH = process.env.WLT_TASK_PATH || '${cleanTask}';
const UPLOAD_MODE = (process.env.WLT_UPLOAD_MODE || '${defaultUploadMode}').toLowerCase();
const API_KEY = process.env.WLT_API_KEY;
const RUN_SPLATS = (process.env.WLT_RUN_SPLATS || '').toLowerCase(); // "" | "draft" | "refine"
const IS_IMAGES_2_POSED = /images2posedrgbd/i.test(TASK_PATH);
const INCLUDE_POSE = IS_IMAGES_2_POSED
  ? false
  : process.env.WLT_INCLUDE_POSE !== undefined
    ? process.env.WLT_INCLUDE_POSE === 'true'
    : ${config.includeExplicitPose ? 'true' : 'false'};
const CANONICALIZE = ${config.canonicalizeToFirstFrame ? 'true' : 'false'};
const ASSET_CACHE_FILE = 'uploaded_assets.json';

if (!API_KEY) {
  console.error('Error: WLT_API_KEY environment variable is required.');
  process.exit(1);
}

const MIME_BY_EXT = {
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

function buildExactCamera(cam) {
  return {
    intrinsics: {
      width: cam.intrinsics.width,
      height: cam.intrinsics.height,
      fx: cam.intrinsics.fx,
      fy: cam.intrinsics.fy,
      cx: cam.intrinsics.cx,
      cy: cam.intrinsics.cy,
    },
    extrinsics: {
      position: [cam.position.x, cam.position.y, cam.position.z],
      quaternion: [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w],
      coordinateSystem: 'rub',
    },
  };
}

async function readJsonIfExists(filepath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filepath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function apiJson(method, endpoint, body, extraHeaders = {}) {
  const url = endpoint.startsWith('http') ? endpoint : \`\${BASE_URL}\${endpoint}\`;
  const res = await fetch(url, {
    method,
    headers: {
      'WLT-Api-Key': API_KEY,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    throw new Error(\`\${method} \${endpoint} failed (\${res.status}): \${text.slice(0, 600)}\`);
  }
  return json;
}

async function uploadImageAsset(filepath, displayName) {
  const ext = path.extname(filepath).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] || 'image/webp';
  const data = await fs.readFile(filepath);

  // 1. Create asset metadata record (Atlas v2 wraps metadata under "asset")
  const created = await apiJson('POST', '/assets', {
    asset: {
      displayName,
      mimeType,
    },
  });
  const assetId =
    created?.assetId ||
    created?.asset?.assetId ||
    created?.asset?.id ||
    created?.id ||
    created?.name?.split('/').pop();
  if (!assetId) throw new Error(\`Could not read assetId from /assets response: \${JSON.stringify(created)}\`);

  // 2. Request signed upload URL
  const uploadInfo = await apiJson('POST', \`/assets/\${assetId}:createUploadUrl\`, {
    contentType: mimeType,
    contentLength: data.byteLength,
  });
  const uploadUrl = uploadInfo?.uploadUrl || uploadInfo?.url;
  const uploadHeaders = uploadInfo?.headers || { 'Content-Type': mimeType };
  if (!uploadUrl) throw new Error(\`Could not read uploadUrl for \${assetId}: \${JSON.stringify(uploadInfo)}\`);

  // 3. PUT binary directly to signed URL (do NOT send WLT-Api-Key here)
  const putRes = await fetch(uploadUrl, {
    method: uploadInfo?.method || 'PUT',
    headers: uploadHeaders,
    body: data,
  });
  if (!putRes.ok) {
    throw new Error(\`Signed PUT failed (\${putRes.status}) for \${displayName}\`);
  }

  // 4. Finalize asset upload
  await apiJson('POST', \`/assets/\${assetId}:completeUpload\`, {});
  return assetId;
}

async function loadImageDataUri(filepath) {
  const ext = path.extname(filepath).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] || 'image/webp';
  const data = await fs.readFile(filepath);
  return \`data:\${mimeType};base64,\${data.toString('base64')}\`;
}

async function pollOperation(taskRes, outFile) {
  const opId =
    taskRes?.id ||
    taskRes?.operationId ||
    taskRes?.operation?.id ||
    taskRes?.operation?.operationId ||
    taskRes?.name?.split('/').pop();
  if (!opId || taskRes?.done === true) return taskRes;

  console.log(\`Polling operation: \${opId} (Ctrl+C to stop waiting)...\`);
  for (let attempt = 0; attempt < 240; attempt++) {
    await new Promise((r) => setTimeout(r, 5000));
    const op = await apiJson('GET', \`/operations/\${encodeURIComponent(opId)}\`);
    console.log(\`  [\${attempt + 1}] done=\${op?.done ?? false} error=\${op?.error?.message || 'none'}\`);
    if (op?.done) {
      await fs.writeFile(outFile, JSON.stringify(op, null, 2));
      console.log(\`Operation finished! Saved to \${outFile}\`);
      if (op?.error) {
        throw new Error(\`Operation \${opId} failed: \${JSON.stringify(op.error)}\`);
      }
      return op;
    }
  }
  throw new Error(\`Timed out waiting for operation \${opId}\`);
}

async function main() {
  const manifestRaw = await fs.readFile('cameras.json', 'utf8');
  const manifest = JSON.parse(manifestRaw);
  if (IS_IMAGES_2_POSED) {
    console.log('Note: images2PosedRGBD estimates cameras internally, so frames[].camera is omitted for Stage 1.');
  }
  console.log(\`Loaded cameras.json (\${manifest.cameras.length} shots, mode=\${UPLOAD_MODE}, includePose=\${INCLUDE_POSE}, system=\${manifest.coordinateConvention.system})\`);

  const cache = UPLOAD_MODE === 'assets' ? await readJsonIfExists(ASSET_CACHE_FILE, {}) : {};
  const frames = [];
  for (let i = 0; i < manifest.cameras.length; i++) {
    const cam = manifest.cameras[i];
    let imageAsset;
    if (UPLOAD_MODE === 'inline') {
      console.log(\`[\${i + 1}/\${manifest.cameras.length}] Encoding \${cam.filename} as data URI...\`);
      imageAsset = { base64: await loadImageDataUri(cam.filename) };
    } else if (cache[cam.filename]) {
      console.log(\`[\${i + 1}/\${manifest.cameras.length}] Reusing cached asset for \${cam.filename}: \${cache[cam.filename]}\`);
      imageAsset = { assetId: cache[cam.filename] };
    } else {
      console.log(\`[\${i + 1}/\${manifest.cameras.length}] Uploading \${cam.filename}...\`);
      const assetId = await uploadImageAsset(cam.filename, cam.filename);
      cache[cam.filename] = assetId;
      await fs.writeFile(ASSET_CACHE_FILE, JSON.stringify(cache, null, 2));
      imageAsset = { assetId };
    }

    const frame = { imageAsset };
    if (INCLUDE_POSE) {
      frame.camera = buildExactCamera(cam);
    }
    frames.push(frame);
  }

  // If Stage 2 payload already exists from a previous run, reuse it immediately (avoids re-running / re-billing Stage 1)
  if (IS_IMAGES_2_POSED && (RUN_SPLATS === 'draft' || RUN_SPLATS === 'refine')) {
    const cachedSplat = await readJsonIfExists('posed_frames_exact_camera.json', null);
    if (cachedSplat?.posedFrames?.length > 0) {
      const splatPayload = { ...cachedSplat, refine: RUN_SPLATS === 'refine' };
      console.log(\`Reusing cached posed_frames_exact_camera.json (\${splatPayload.posedFrames.length} frames) — skipping Stage 1!\`);
      console.log(\`Submitting Stage 2 POST /tasks:posedImages2Splats (refine=\${splatPayload.refine})...\`);
      const splatTask = await apiJson('POST', '/tasks:posedImages2Splats', splatPayload, {
        'Idempotency-Key': \`equi4-splat-\${crypto.randomUUID()}\`,
      });
      await fs.writeFile('atlas_splat_task_response.json', JSON.stringify(splatTask, null, 2));
      await pollOperation(splatTask, 'atlas_splat_result.json');
      return;
    }
  }

  let stage1Op = IS_IMAGES_2_POSED ? await readJsonIfExists('atlas_operation_result.json', null) : null;
  if (stage1Op?.response?.frames?.length > 0) {
    console.log(\`Reusing cached atlas_operation_result.json (\${stage1Op.response.frames.length} frames) — skipping Stage 1!\`);
  } else {
    const firstCam = manifest.cameras[0];
    const body = {
      frames,
      canonicalizeToFirstFrame: CANONICALIZE,
      ...(firstCam ? { targetResolution: [firstCam.intrinsics.width, firstCam.intrinsics.height] } : {}),
    };

    console.log(\`Submitting Stage 1 task to \${BASE_URL}\${TASK_PATH}...\`);
    const taskRes = await apiJson('POST', TASK_PATH, body, {
      'Idempotency-Key': \`equi4-\${crypto.randomUUID()}\`,
    });
    await fs.writeFile('atlas_task_response.json', JSON.stringify(taskRes, null, 2));
    console.log('Task submitted! Saved response to atlas_task_response.json');
    console.log(JSON.stringify(taskRes, null, 2));

    stage1Op = await pollOperation(taskRes, 'atlas_operation_result.json');
  }
  const stage1Frames = stage1Op?.response?.frames || [];

  // Stage 2 preparation: merge Stage 1 returned depth maps with EXACT cameras.json RUB poses!
  if (IS_IMAGES_2_POSED && stage1Frames.length > 0) {
    const posedFrames = stage1Frames.map((rf, idx) => {
      const cam = manifest.cameras[idx];
      return {
        imageAsset: rf.imageAsset || frames[idx]?.imageAsset,
        ...(rf.depth ? { depth: rf.depth } : {}),
        camera: cam ? buildExactCamera(cam) : rf.camera,
      };
    });
    const splatPayload = {
      posedFrames,
      refine: RUN_SPLATS === 'refine',
    };
    await fs.writeFile('posed_frames_exact_camera.json', JSON.stringify(splatPayload, null, 2));
    console.log('Saved exact-pose Stage 2 payload to posed_frames_exact_camera.json');

    if (RUN_SPLATS === 'draft' || RUN_SPLATS === 'refine') {
      console.log(\`Submitting Stage 2 POST /tasks:posedImages2Splats (refine=\${splatPayload.refine})...\`);
      const splatTask = await apiJson('POST', '/tasks:posedImages2Splats', splatPayload, {
        'Idempotency-Key': \`equi4-splat-\${crypto.randomUUID()}\`,
      });
      await fs.writeFile('atlas_splat_task_response.json', JSON.stringify(splatTask, null, 2));
      await pollOperation(splatTask, 'atlas_splat_result.json');
    } else {
      console.log('To reconstruct 3D Gaussian Splats using the EXACT cameras.json poses, run again with:');
      console.log('  WLT_API_KEY=... WLT_RUN_SPLATS=draft node upload_to_atlas.mjs');
    }
  }
}

main().catch((err) => {
  console.error('Atlas upload failed:', err.message);
  process.exit(1);
});
`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Base64変換に失敗しました'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Executes a real Atlas API v2 submission directly from the browser using user-provided credentials.
 * Gracefully reports CORS, auth, or API schema errors with actionable diagnostics.
 */
export async function submitToAtlasApi(params: {
  config: AtlasApiConfig;
  shots: CameraShot[];
  blobs: Blob[];
  manifestOptions: AtlasManifestOptions;
  onLog: (entry: AtlasLogEntry) => void;
}): Promise<{ response: unknown; operationId?: string }> {
  const { config, shots, blobs, manifestOptions, onLog } = params;
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const taskPath = config.taskPath.startsWith('/') ? config.taskPath : `/${config.taskPath}`;

  const log = (level: AtlasLogEntry['level'], message: string) => {
    onLog({
      time: new Date().toLocaleTimeString('ja-JP', { hour12: false }),
      level,
      message,
    });
  };

  if (!config.apiKey.trim()) {
    throw new Error('WLT-Api-Key が入力されていません。');
  }

  const apiJson = async (method: string, endpoint: string, body?: unknown, extraHeaders?: Record<string, string>) => {
    const url = endpoint.startsWith('http') ? endpoint : `${baseUrl}${endpoint}`;
    const res = await fetch(url, {
      method,
      headers: {
        'WLT-Api-Key': config.apiKey.trim(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(extraHeaders ?? {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      throw new Error(`${method} ${endpoint} → HTTP ${res.status}: ${text.slice(0, 320)}`);
    }
    return parsed;
  };

  const refs: FrameAssetRef[] = [];

  try {
    if (config.uploadMode === 'assets') {
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i];
        const blob = blobs[i];
        const mimeType = blob.type || 'image/webp';
        log('info', `[${i + 1}/${shots.length}] Asset登録中: ${shot.filename}`);

        const created = await apiJson('POST', '/assets', {
          asset: {
            displayName: shot.filename,
            mimeType,
          },
        });
        const assetObj = created?.asset as Record<string, unknown> | undefined;
        const assetId =
          (created?.assetId as string | undefined) ||
          (assetObj?.assetId as string | undefined) ||
          (assetObj?.id as string | undefined) ||
          (created?.id as string | undefined) ||
          (typeof created?.name === 'string' ? created.name.split('/').pop() : undefined);
        if (!assetId) {
          throw new Error(`assetId を取得できませんでした (${shot.filename})`);
        }

        const uploadInfo = await apiJson('POST', `/assets/${assetId}:createUploadUrl`, {
          contentType: mimeType,
          contentLength: blob.size,
        });
        const uploadUrl = (uploadInfo?.uploadUrl || uploadInfo?.url) as string | undefined;
        if (!uploadUrl) {
          throw new Error(`uploadUrl を取得できませんでした (${assetId})`);
        }

        const putRes = await fetch(uploadUrl, {
          method: (uploadInfo?.method as string) || 'PUT',
          headers: (uploadInfo?.headers as Record<string, string>) || { 'Content-Type': mimeType },
          body: blob,
        });
        if (!putRes.ok) {
          throw new Error(`バイナリPUT失敗 HTTP ${putRes.status} (${shot.filename})`);
        }

        await apiJson('POST', `/assets/${assetId}:completeUpload`, {});
        refs.push({ filename: shot.filename, assetId });
        log('success', `[${i + 1}/${shots.length}] アップロード完了 (assetId: ${assetId})`);
      }
    } else {
      log('info', `${shots.length}枚の画像をインラインBase64 (data URI) へ変換中...`);
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i];
        const blob = blobs[i];
        const b64 = await blobToBase64(blob);
        refs.push({ filename: shot.filename, inlineBase64: b64, mimeType: blob.type || 'image/webp' });
      }
      log('success', 'Base64変換完了');
    }

    const isImages2Posed = /images2posedrgbd/i.test(taskPath);
    if (isImages2Posed && config.includeExplicitPose) {
      log('info', 'images2PosedRGBDはカメラを自動推定するため frames[].camera を除外して送信します');
    }

    const payload = buildAtlasTaskPayload(shots, manifestOptions, refs, {
      includeExplicitPose: isImages2Posed ? false : config.includeExplicitPose,
      canonicalizeToFirstFrame: config.canonicalizeToFirstFrame,
    });

    log('info', `タスク送信中: POST ${taskPath}`);
    const idempotencyKey =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? `equi4-${crypto.randomUUID()}`
        : `equi4-${Date.now()}`;
    const response = await apiJson('POST', taskPath, payload, {
      'Idempotency-Key': idempotencyKey,
    });
    const opId =
      (response?.id as string | undefined) ||
      (response?.operationId as string | undefined) ||
      ((response?.operation as Record<string, unknown> | undefined)?.id as string | undefined) ||
      ((response?.operation as Record<string, unknown> | undefined)?.operationId as string | undefined) ||
      (typeof response?.name === 'string' ? response.name.split('/').pop() : undefined);

    log('success', opId ? `送信成功 (operationId: ${opId})` : '送信成功（レスポンスを受信）');
    return { response, operationId: opId };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const likelyCors = err instanceof TypeError && /fetch|network/i.test(rawMsg);
    if (likelyCors) {
      const msg =
        'ブラウザからAtlas APIへの通信がCORSまたはネットワーク制限でブロックされました。ZIP内の cameras.json と upload_to_atlas.mjs を使ってローカルのNode.jsから実行してください。';
      log('error', msg);
      throw new Error(msg);
    }
    log('error', rawMsg);
    throw err;
  }
}
