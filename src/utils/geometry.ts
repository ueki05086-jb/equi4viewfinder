import { InputAspectMode } from '../types/panorama';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Computes exact vertical FOV (degrees) for a given horizontal FOV and output aspect ratio (height/width).
 * For 4:3 output: VFOV = 2 * atan((3/4) * tan(HFOV / 2))
 */
export function computeVfovDeg(hfovDeg: number, heightOverWidth = 3 / 4): number {
  const halfH = (hfovDeg * DEG_TO_RAD) * 0.5;
  return 2 * Math.atan(heightOverWidth * Math.tan(halfH)) * RAD_TO_DEG;
}

export interface OverlapMetrics {
  /** Angular overlap between two adjacent 90° cameras, in degrees. */
  overlapDeg: number;
  /** Angular overlap as a fraction of a single camera's HFOV (0..100%). */
  angularOverlapPercent: number;
  /**
   * Exact fractional width on each left/right edge of the flat 4:3 rectilinear image
   * that is shared with the adjacent 90° camera (accounting for perspective stretch).
   */
  projectedEdgeFraction: number;
  /** Exact projected edge overlap as percentage (0..50%). */
  projectedEdgePercent: number;
  /** Equivalent 35mm full-frame focal length (based on 36mm horizontal sensor). */
  equivFocalMm: number;
}

export function computeOverlapMetrics(hfovDeg: number): OverlapMetrics {
  const overlapDeg = Math.max(0, hfovDeg - 90);
  const angularOverlapPercent = (overlapDeg / hfovDeg) * 100;

  const halfHRad = (hfovDeg * DEG_TO_RAD) * 0.5;
  const tanHalfH = Math.tan(halfHRad);
  const seamAngleRad = (90 - hfovDeg * 0.5) * DEG_TO_RAD;
  const nxSeam = Math.tan(seamAngleRad) / tanHalfH; // normalized [-1, 1] coord where overlap starts
  const projectedEdgeFraction = Math.max(0, Math.min(0.5, (1 - nxSeam) * 0.5));
  const projectedEdgePercent = projectedEdgeFraction * 100;

  const equivFocalMm = 18 / tanHalfH;

  return {
    overlapDeg,
    angularOverlapPercent,
    projectedEdgeFraction,
    projectedEdgePercent,
    equivFocalMm,
  };
}

/** Normalize angle into [0, 360) */
export function normalizeYaw360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Normalize angle into [-180, 180) */
export function normalizeYawSigned(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180 && deg > 0) d = 180;
  return d;
}

export function getMaxLatDeg(mode: InputAspectMode): number {
  return mode === '3:1' ? 60 : 90;
}

/**
 * Generates normalized SVG polygon boundary points (u, v in [0, 1]) for a rectilinear camera
 * frustum projected onto the source equirectangular plane.
 * Handles horizontal ±180° wrap-around by splitting into contiguous segments if needed.
 */
export function sampleFrustumBoundary(
  yawDeg: number,
  hfovDeg: number,
  mode: InputAspectMode,
  stepsPerEdge = 32,
): Array<Array<{ u: number; v: number }>> {
  const maxLatRad = getMaxLatDeg(mode) * DEG_TO_RAD;
  const tanHalfH = Math.tan((hfovDeg * DEG_TO_RAD) * 0.5);
  const tanHalfV = (3 / 4) * tanHalfH;
  const yawRad = yawDeg * DEG_TO_RAD;
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);

  const project = (nx: number, ny: number): { u: number; v: number } => {
    const rx = nx * tanHalfH;
    const ry = ny * tanHalfV;
    const rz = 1;
    const wx = rx * cosY + rz * sinY;
    const wy = ry;
    const wz = -rx * sinY + rz * cosY;
    const lon = Math.atan2(wx, wz);
    const lat = Math.atan2(wy, Math.sqrt(wx * wx + wz * wz));
    const u = ((lon / (2 * Math.PI)) + 0.5 + 10) % 1;
    const v = 0.5 - lat / (2 * maxLatRad);
    return { u, v };
  };

  const top: Array<{ u: number; v: number }> = [];
  const bottom: Array<{ u: number; v: number }> = [];
  for (let i = 0; i <= stepsPerEdge; i++) {
    const nx = -1 + (2 * i) / stepsPerEdge;
    top.push(project(nx, 1));
    bottom.push(project(nx, -1));
  }

  // Check for seam crossing along top edge
  let splitIdx = -1;
  for (let i = 1; i < top.length; i++) {
    if (Math.abs(top[i].u - top[i - 1].u) > 0.5) {
      splitIdx = i;
      break;
    }
  }

  const buildHalfPoly = (
    topPts: Array<{ u: number; v: number }>,
    botPts: Array<{ u: number; v: number }>,
  ) => [...topPts, ...[...botPts].reverse()];

  if (splitIdx === -1) {
    return [buildHalfPoly(top, bottom)];
  }

  // Interpolate seam edge crossing to create two clean non-wrapping polygons
  const prevTop = top[splitIdx - 1];
  const nextTop = top[splitIdx];
  const goingRight = prevTop.u > 0.5 && nextTop.u < 0.5;
  const edgeA = goingRight ? 1 : 0;
  const edgeB = goingRight ? 0 : 1;

  const dPrev = Math.abs(edgeA - prevTop.u);
  const dNext = Math.abs(nextTop.u - edgeB);
  const t = dPrev / Math.max(1e-6, dPrev + dNext);

  const crossTopV = prevTop.v + (nextTop.v - prevTop.v) * t;
  const crossBotV = bottom[splitIdx - 1].v + (bottom[splitIdx].v - bottom[splitIdx - 1].v) * t;

  const leftTop = [...top.slice(0, splitIdx), { u: edgeA, v: crossTopV }];
  const leftBot = [...bottom.slice(0, splitIdx), { u: edgeA, v: crossBotV }];

  const rightTop = [{ u: edgeB, v: crossTopV }, ...top.slice(splitIdx)];
  const rightBot = [{ u: edgeB, v: crossBotV }, ...bottom.slice(splitIdx)];

  return [buildHalfPoly(leftTop, leftBot), buildHalfPoly(rightTop, rightBot)];
}

/**
 * Checks whether the uploaded image aspect ratio differs meaningfully from the selected input mode.
 */
export function detectSuggestedInputMode(width: number, height: number): InputAspectMode | null {
  if (height <= 0) return null;
  const ratio = width / height;
  if (Math.abs(ratio - 2.0) < 0.25) return '2:1';
  if (Math.abs(ratio - 3.0) < 0.35) return '3:1';
  return null;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
