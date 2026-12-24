import {
  DEFAULT_PANINI_D,
  DecompositionPlan,
  InputAspectMode,
  ProjectionMode,
} from '../types/panorama';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function getMaxLatDeg(mode: InputAspectMode): number {
  return mode === '3:1' ? 60 : 90;
}

/**
 * Unprojects normalized screen coordinates (nx, ny in [-1, 1]) into world-space
 * (lon, lat) relative to yaw=0 for any projection mode and camera pitch (Roll = 0°).
 */
export function unprojectWithPitch(
  nx: number,
  ny: number,
  params: {
    projectionMode: ProjectionMode;
    hfovDeg: number;
    heightOverWidth: number;
    pitchDeg: number;
    cylindricalVfovDeg: number;
    paniniD?: number;
  },
): { dLonRad: number; latRad: number } {
  const halfHRad = params.hfovDeg * DEG_TO_RAD * 0.5;
  const pitchRad = params.pitchDeg * DEG_TO_RAD;

  if (params.projectionMode === 'cylindrical') {
    const halfVRad = params.cylindricalVfovDeg * DEG_TO_RAD * 0.5;
    return {
      dLonRad: nx * halfHRad,
      latRad: pitchRad + ny * halfVRad,
    };
  }

  if (params.projectionMode === 'panini') {
    const d = params.paniniD ?? DEFAULT_PANINI_D;
    const xMax = ((d + 1) * Math.sin(halfHRad)) / (d + Math.cos(halfHRad));
    const yMax = params.heightOverWidth * xMax;
    const x = nx * xMax;
    const y = ny * yMax;
    const m = x / (d + 1);
    const m2 = m * m;
    const disc = Math.max(0, 1 + m2 * (1 - d * d));
    const cosT = (-m2 * d + Math.sqrt(disc)) / (m2 + 1);
    const sinT = m * (d + cosT);
    const theta = Math.atan2(sinT, cosT);
    const baseLat = Math.atan((y * (d + cosT)) / (d + 1));
    if (Math.abs(pitchRad) < 1e-6) {
      return { dLonRad: theta, latRad: baseLat };
    }
    // Rotate panini ray on unit sphere by pitch around X axis
    const cosL = Math.cos(baseLat);
    const rx = cosL * Math.sin(theta);
    const ry = Math.sin(baseLat);
    const rz = cosL * Math.cos(theta);
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);
    const wy = ry * cosP + rz * sinP;
    const wz = -ry * sinP + rz * cosP;
    return {
      dLonRad: Math.atan2(rx, wz),
      latRad: Math.atan2(wy, Math.sqrt(rx * rx + wz * wz)),
    };
  }

  // Exact Rectilinear pinhole with Pitch rotation around X axis (Roll = 0°)
  const tanHalfH = Math.tan(halfHRad);
  const tanHalfV = params.heightOverWidth * tanHalfH;
  const rx = nx * tanHalfH;
  const ry = ny * tanHalfV;
  const rz = 1;
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const wx = rx;
  const wy = ry * cosP + rz * sinP;
  const wz = -ry * sinP + rz * cosP;
  return {
    dLonRad: Math.atan2(wx, wz),
    latRad: Math.atan2(wy, Math.sqrt(wx * wx + wz * wz)),
  };
}

/**
 * Computes maximum safe pitch (degrees) so upper/lower tiers hug the exact top/bottom
 * edge of the input panorama with ZERO black bars or clamped edge smearing.
 */
export function computeAutoSafePitchDeg(params: {
  projectionMode: ProjectionMode;
  inputMode: InputAspectMode;
  hfovDeg: number;
  heightOverWidth: number;
  cylindricalVfovDeg: number;
}): number {
  const maxLatDeg = getMaxLatDeg(params.inputMode);
  const topCenter = unprojectWithPitch(0, 1, {
    ...params,
    pitchDeg: 0,
  });
  const halfVfovDeg = Math.abs(topCenter.latRad) * RAD_TO_DEG;
  const maxAllowed = Math.max(0, maxLatDeg - halfVfovDeg - 0.15);
  // In 2:1 full-sphere mode, cap at 42° so floor/ceiling shots still include wall landmarks
  const cap = params.inputMode === '2:1' ? 42 : maxLatDeg;
  return Math.round(Math.min(maxAllowed, cap) * 10) / 10;
}

export interface PlanMetrics {
  levelSpacingDeg: number;
  horizOverlapDeg: number;
  horizOverlapPct: number;
  /** Exact horizontal edge width on level frames overlapping neighbors. */
  projectedEdgeFraction: number;
  projectedEdgePercent: number;
  /** Center vertical half-angle of a single shot (degrees). */
  singleHalfVfovDeg: number;
  /** Total vertical coverage span across all active tiers (degrees, e.g. ±59.9°). */
  totalMaxLatDeg: number;
  totalVerticalCoverPct: number;
  /** Vertical overlap percentage between level ring and upper/lower tiers. */
  verticalOverlapPct: number;
  equivFocalMm: number;
  safePitchDeg: number;
}

export function computePlanMetrics(params: {
  plan: DecompositionPlan;
  projectionMode: ProjectionMode;
  inputMode: InputAspectMode;
  hfovDeg: number;
  heightOverWidth: number;
  cylindricalVfovDeg: number;
}): PlanMetrics {
  const maxLatDeg = getMaxLatDeg(params.inputMode);
  const levelSpacingDeg = 360 / params.plan.levelCount;
  const horizOverlapDeg = Math.max(0, params.hfovDeg - levelSpacingDeg);
  const horizOverlapPct = (horizOverlapDeg / params.hfovDeg) * 100;

  const halfHRad = params.hfovDeg * DEG_TO_RAD * 0.5;
  const seamHalfRad = Math.max(0, (levelSpacingDeg - params.hfovDeg * 0.5) * DEG_TO_RAD);

  let projectedEdgeFraction = 0;
  if (horizOverlapDeg > 0) {
    if (params.projectionMode === 'cylindrical') {
      projectedEdgeFraction = Math.max(0, Math.min(0.5, (1 - seamHalfRad / Math.max(1e-6, halfHRad)) * 0.5));
    } else if (params.projectionMode === 'panini') {
      const d = DEFAULT_PANINI_D;
      const xMax = ((d + 1) * Math.sin(halfHRad)) / (d + Math.cos(halfHRad));
      const xSeam = ((d + 1) * Math.sin(seamHalfRad)) / (d + Math.cos(seamHalfRad));
      projectedEdgeFraction = Math.max(0, Math.min(0.5, (1 - xSeam / Math.max(1e-6, xMax)) * 0.5));
    } else {
      const tanHalfH = Math.tan(halfHRad);
      const nxSeam = Math.tan(seamHalfRad) / Math.max(1e-6, tanHalfH);
      projectedEdgeFraction = Math.max(0, Math.min(0.5, (1 - nxSeam) * 0.5));
    }
  }

  const singleHalfVfovDeg = Math.abs(
    unprojectWithPitch(0, 1, {
      projectionMode: params.projectionMode,
      hfovDeg: params.hfovDeg,
      heightOverWidth: params.heightOverWidth,
      pitchDeg: 0,
      cylindricalVfovDeg: params.cylindricalVfovDeg,
    }).latRad,
  ) * RAD_TO_DEG;

  const safePitchDeg = computeAutoSafePitchDeg(params);
  const hasTiltedTier = params.plan.lowerCount > 0 || params.plan.upperCount > 0;

  const totalMaxLatDeg = hasTiltedTier
    ? Math.min(maxLatDeg, safePitchDeg + singleHalfVfovDeg)
    : Math.min(maxLatDeg, singleHalfVfovDeg);

  // Average coverage considering whether both floor & ceiling tiers are active
  let totalVerticalCoverPct = 0;
  if (params.plan.lowerCount > 0 && params.plan.upperCount > 0) {
    totalVerticalCoverPct = (totalMaxLatDeg / maxLatDeg) * 100;
  } else if (params.plan.lowerCount > 0) {
    const floorSpan = Math.min(maxLatDeg, safePitchDeg + singleHalfVfovDeg);
    const ceilSpan = Math.min(maxLatDeg, singleHalfVfovDeg);
    totalVerticalCoverPct = ((floorSpan + ceilSpan) / (2 * maxLatDeg)) * 100;
  } else {
    totalVerticalCoverPct = (Math.min(maxLatDeg, singleHalfVfovDeg) / maxLatDeg) * 100;
  }

  // Exact vertical overlap between level tier and tilted tier
  let verticalOverlapPct = 0;
  if (hasTiltedTier && singleHalfVfovDeg > 0) {
    const shared = Math.max(0, 2 * singleHalfVfovDeg - safePitchDeg);
    verticalOverlapPct = Math.min(100, (shared / (2 * singleHalfVfovDeg)) * 100);
  }

  const equivFocalMm = 18 / Math.max(0.1, Math.tan(Math.min(halfHRad, 1.48)));

  return {
    levelSpacingDeg,
    horizOverlapDeg,
    horizOverlapPct,
    projectedEdgeFraction,
    projectedEdgePercent: projectedEdgeFraction * 100,
    singleHalfVfovDeg,
    totalMaxLatDeg,
    totalVerticalCoverPct: Math.min(100, totalVerticalCoverPct),
    verticalOverlapPct,
    equivFocalMm,
    safePitchDeg,
  };
}

export function normalizeYaw360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function normalizeYawSigned(deg: number): number {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d === -180 && deg > 0) d = 180;
  return d;
}

/**
 * Generates normalized SVG polygon boundary points (u, v in [0, 1]) for a camera frustum
 * projected onto the source equirectangular plane, supporting Pitch + Yaw + seam split.
 */
export function sampleFrustumBoundary(
  yawDeg: number,
  pitchDeg: number,
  params: {
    projectionMode: ProjectionMode;
    inputMode: InputAspectMode;
    hfovDeg: number;
    heightOverWidth: number;
    cylindricalVfovDeg: number;
  },
  stepsPerEdge = 24,
): Array<Array<{ u: number; v: number }>> {
  const maxLatRad = getMaxLatDeg(params.inputMode) * DEG_TO_RAD;
  const yawRad = yawDeg * DEG_TO_RAD;

  const project = (nx: number, ny: number): { u: number; v: number } => {
    const { dLonRad, latRad } = unprojectWithPitch(nx, ny, {
      ...params,
      pitchDeg,
    });
    const lon = yawRad + dLonRad;
    const clampedLat = Math.max(-maxLatRad, Math.min(maxLatRad, latRad));
    const u = (lon / (2 * Math.PI) + 0.5 + 10) % 1;
    const v = 0.5 - clampedLat / (2 * maxLatRad);
    return { u, v };
  };

  const top: Array<{ u: number; v: number }> = [];
  const bottom: Array<{ u: number; v: number }> = [];
  for (let i = 0; i <= stepsPerEdge; i++) {
    const nx = -1 + (2 * i) / stepsPerEdge;
    top.push(project(nx, 1));
    bottom.push(project(nx, -1));
  }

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
