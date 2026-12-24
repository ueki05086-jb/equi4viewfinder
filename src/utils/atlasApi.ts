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

    const imageAsset = ref.assetId
      ? { assetId: ref.assetId }
      : ref.inlineBase64
        ? { inlineData: { data: ref.inlineBase64, mimeType: ref.mimeType || 'image/webp' } }
        : { assetId: `<UPLOAD_AND_SET_ASSET_ID_${shot.index}>` };

    if (!config.includeExplicitPose) {
      return { imageAsset };
    }

    return {
      imageAsset,
      camera: {
        coordinateSystem: 'rub',
        pose: {
          position: pose.position,
          orientation: pose.quaternion,
        },
        intrinsics: {
          fx: pose.intrinsics.fx,
          fy: pose.intrinsics.fy,
          cx: pose.intrinsics.cx,
          cy: pose.intrinsics.cy,
          width: pose.intrinsics.width,
          height: pose.intrinsics.height,
        },
      },
    };
  });

  return {
    frames,
    canonicalizeToFirstFrame: config.canonicalizeToFirstFrame,
  };
}

/**
 * Generates a standalone Node.js 20+ CLI uploader script (`upload_to_atlas.mjs`) that
 * reads the exported images + `cameras.json` in the same folder, runs the real Atlas v2
 * Assets API signed-URL upload lifecycle, submits the task with explicit camera poses,
 * and polls the resulting operation. Zero extra npm dependencies required.
 */
export function generateAtlasNodeScript(config: {
  baseUrl: string;
  taskPath: string;
  includeExplicitPose: boolean;
  canonicalizeToFirstFrame: boolean;
}): string {
  const cleanBase = config.baseUrl.replace(/\/+$/, '');
  const cleanTask = config.taskPath.startsWith('/') ? config.taskPath : `/${config.taskPath}`;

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
 *
 * Requirements:
 *   Node.js 20+ (no npm install required)
 *   API Key Scopes: assets.create, assets.read, tasks.create, operations.read
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = (process.env.WLT_API_BASE_URL || '${cleanBase}').replace(/\\/+$/, '');
const TASK_PATH = process.env.WLT_TASK_PATH || '${cleanTask}';
const API_KEY = process.env.WLT_API_KEY;
const INCLUDE_POSE = ${config.includeExplicitPose ? 'true' : 'false'};
const CANONICALIZE = ${config.canonicalizeToFirstFrame ? 'true' : 'false'};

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

async function apiJson(method, endpoint, body) {
  const url = endpoint.startsWith('http') ? endpoint : \`\${BASE_URL}\${endpoint}\`;
  const res = await fetch(url, {
    method,
    headers: {
      'WLT-Api-Key': API_KEY,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    throw new Error(\`\${method} \${endpoint} failed (\${res.status}): \${text.slice(0, 400)}\`);
  }
  return json;
}

async function uploadImageAsset(filepath, displayName) {
  const ext = path.extname(filepath).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] || 'image/webp';
  const data = await fs.readFile(filepath);

  // 1. Create asset metadata record
  const created = await apiJson('POST', '/assets', {
    displayName,
    kind: 'IMAGE',
    mimeType,
  });
  const assetId = created.assetId || created.id || created.name?.split('/').pop();
  if (!assetId) throw new Error(\`Could not read assetId from /assets response: \${JSON.stringify(created)}\`);

  // 2. Request signed upload URL
  const uploadInfo = await apiJson('POST', \`/assets/\${assetId}:createUploadUrl\`, {
    contentType: mimeType,
    sizeBytes: data.byteLength,
  });
  const uploadUrl = uploadInfo.uploadUrl || uploadInfo.url;
  const uploadHeaders = uploadInfo.headers || { 'Content-Type': mimeType };
  if (!uploadUrl) throw new Error(\`Could not read uploadUrl for \${assetId}\`);

  // 3. PUT binary directly to signed URL
  const putRes = await fetch(uploadUrl, {
    method: uploadInfo.method || 'PUT',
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

async function main() {
  const manifestRaw = await fs.readFile('cameras.json', 'utf8');
  const manifest = JSON.parse(manifestRaw);
  console.log(\`Loaded cameras.json (\${manifest.cameras.length} shots, system=\${manifest.coordinateConvention.system})\`);

  const frames = [];
  for (let i = 0; i < manifest.cameras.length; i++) {
    const cam = manifest.cameras[i];
    console.log(\`[\${i + 1}/\${manifest.cameras.length}] Uploading \${cam.filename}...\`);
    const assetId = await uploadImageAsset(cam.filename, cam.filename);
    const frame = { imageAsset: { assetId } };
    if (INCLUDE_POSE) {
      frame.camera = {
        coordinateSystem: 'rub',
        pose: {
          position: cam.position,
          orientation: cam.quaternion,
        },
        intrinsics: {
          fx: cam.intrinsics.fx,
          fy: cam.intrinsics.fy,
          cx: cam.intrinsics.cx,
          cy: cam.intrinsics.cy,
          width: cam.intrinsics.width,
          height: cam.intrinsics.height,
        },
      };
    }
    frames.push(frame);
  }

  console.log(\`Submitting task to \${BASE_URL}\${TASK_PATH}...\`);
  const taskRes = await apiJson('POST', TASK_PATH, {
    frames,
    canonicalizeToFirstFrame: CANONICALIZE,
  });
  await fs.writeFile('atlas_task_response.json', JSON.stringify(taskRes, null, 2));
  console.log('Task submitted! Saved response to atlas_task_response.json');
  console.log(JSON.stringify(taskRes, null, 2));

  // Optional operation polling if an operationId / name was returned
  const opId = taskRes?.operationId || taskRes?.operation?.operationId || taskRes?.name?.split('/').pop();
  if (opId && taskRes?.done !== true) {
    console.log(\`Polling operation: \${opId} (Ctrl+C to stop waiting)...\`);
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise((r) => setTimeout(r, 5000));
      const op = await apiJson('GET', \`/operations/\${opId}\`);
      console.log(\`  [\${attempt + 1}] done=\${op?.done ?? false} state=\${op?.state || op?.status || 'running'}\`);
      if (op?.done) {
        await fs.writeFile('atlas_operation_result.json', JSON.stringify(op, null, 2));
        console.log('Operation finished! Saved to atlas_operation_result.json');
        break;
      }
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

  const apiJson = async (method: string, endpoint: string, body?: unknown) => {
    const url = endpoint.startsWith('http') ? endpoint : `${baseUrl}${endpoint}`;
    const res = await fetch(url, {
      method,
      headers: {
        'WLT-Api-Key': config.apiKey.trim(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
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
      throw new Error(`${method} ${endpoint} → HTTP ${res.status}: ${text.slice(0, 260)}`);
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
          displayName: shot.filename,
          kind: 'IMAGE',
          mimeType,
        });
        const assetId =
          (created?.assetId as string | undefined) ||
          (created?.id as string | undefined) ||
          (typeof created?.name === 'string' ? created.name.split('/').pop() : undefined);
        if (!assetId) {
          throw new Error(`assetId を取得できませんでした (${shot.filename})`);
        }

        const uploadInfo = await apiJson('POST', `/assets/${assetId}:createUploadUrl`, {
          contentType: mimeType,
          sizeBytes: blob.size,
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
      log('info', `${shots.length}枚の画像をインラインBase64へ変換中...`);
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i];
        const blob = blobs[i];
        const b64 = await blobToBase64(blob);
        refs.push({ filename: shot.filename, inlineBase64: b64, mimeType: blob.type || 'image/webp' });
      }
      log('success', 'Base64変換完了');
    }

    const payload = buildAtlasTaskPayload(shots, manifestOptions, refs, {
      includeExplicitPose: config.includeExplicitPose,
      canonicalizeToFirstFrame: config.canonicalizeToFirstFrame,
    });

    log('info', `タスク送信中: POST ${taskPath}`);
    const response = await apiJson('POST', taskPath, payload);
    const opId =
      (response?.operationId as string | undefined) ||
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
