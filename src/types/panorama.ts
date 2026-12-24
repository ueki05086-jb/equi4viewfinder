export type InputAspectMode = '3:1' | '2:1';

export type OutputAspectRatio = '4:3' | '16:9';

export type ProjectionMode = 'rectilinear' | 'panini' | 'cylindrical';

export type DecompositionPlanId = 'atlas16' | 'atlas24' | 'atlas12' | 'classic4';

export type ExportFormat = 'webp' | 'jpeg' | 'png';

export type TierId = 'upper' | 'level' | 'lower';

export type RenderBackend = 'webgl' | 'canvas2d';

export interface ResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface CameraShot {
  id: string;
  index: string;
  tier: TierId;
  tierLabel: string;
  labelEn: string;
  labelJa: string;
  baseYaw: number;
  pitchDeg: number;
  filename: string;
  accentHex: string;
}

export interface SourcePanoramaMeta {
  name: string;
  width: number;
  height: number;
  aspectRatio: number;
  isSample: boolean;
  fileSizeBytes?: number;
  loadedAt: number;
}

export interface DecompositionPlan {
  id: DecompositionPlanId;
  label: string;
  shortLabel: string;
  totalCount: number;
  levelCount: number;
  lowerCount: number;
  upperCount: number;
  summary: string;
  defaultHfovDeg: number;
  defaultProjectionMode: ProjectionMode;
  staggerUpperLower: boolean;
}

export const DECOMPOSITION_PLANS: DecompositionPlan[] = [
  {
    id: 'atlas16',
    label: 'Atlas 推奨 16枚',
    shortLabel: '16枚',
    totalCount: 16,
    levelCount: 8,
    lowerCount: 4,
    upperCount: 4,
    summary: '水平8 + 下段4 + 上段4（千鳥配置・床/天井網羅）',
    defaultHfovDeg: 92,
    defaultProjectionMode: 'rectilinear',
    staggerUpperLower: true,
  },
  {
    id: 'atlas24',
    label: '高重複 24枚',
    shortLabel: '24枚',
    totalCount: 24,
    levelCount: 12,
    lowerCount: 6,
    upperCount: 6,
    summary: '水平12 + 下段6 + 上段6（水平重複 約67%以上）',
    defaultHfovDeg: 94,
    defaultProjectionMode: 'rectilinear',
    staggerUpperLower: true,
  },
  {
    id: 'atlas12',
    label: '軽量 12枚（床重視）',
    shortLabel: '12枚',
    totalCount: 12,
    levelCount: 8,
    lowerCount: 4,
    upperCount: 0,
    summary: '水平8 + 下段4（動線・壁を優先して枚数を抑制）',
    defaultHfovDeg: 96,
    defaultProjectionMode: 'rectilinear',
    staggerUpperLower: true,
  },
  {
    id: 'classic4',
    label: '従来 4枚（水平のみ）',
    shortLabel: '4枚',
    totalCount: 4,
    levelCount: 4,
    lowerCount: 0,
    upperCount: 0,
    summary: '0° / 90° / 180° / 270°（Pitch 0° 固定）',
    defaultHfovDeg: 118,
    defaultProjectionMode: 'rectilinear',
    staggerUpperLower: false,
  },
];

export const PROJECTION_MODES: Array<{
  id: ProjectionMode;
  label: string;
  description: string;
}> = [
  {
    id: 'rectilinear',
    label: '透視投影',
    description: '歪みゼロの標準ピンホール。Atlas Camera推定に最も忠実。',
  },
  {
    id: 'panini',
    label: 'パニーニ',
    description: '垂直線を保ちつつ広角時の左右の引き伸ばし歪みを軽減。',
  },
  {
    id: 'cylindrical',
    label: '広角円筒',
    description: '端まで均一な高さで上下カバー重視（水平線に軽微な湾曲）。',
  },
];

export const EXPORT_FORMATS: Array<{
  id: ExportFormat;
  label: string;
  mime: string;
  ext: string;
  quality?: number;
  note: string;
}> = [
  { id: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp', quality: 0.9, note: '軽量・高画質（4MB以下目安に最適）' },
  { id: 'jpeg', label: 'JPG', mime: 'image/jpeg', ext: 'jpg', quality: 0.92, note: '汎用互換・シャープ保持（4MB以下目安）' },
  { id: 'png', label: 'PNG', mime: 'image/png', ext: 'png', note: '無劣化（高解像度では4MBを超える場合あり）' },
];

export const OUTPUT_ASPECT_RATIOS: Array<{
  id: OutputAspectRatio;
  label: string;
  heightOverWidth: number;
  defaultResolutionId: string;
  presets: ResolutionPreset[];
}> = [
  {
    id: '4:3',
    label: '4:3',
    heightOverWidth: 3 / 4,
    defaultResolutionId: '1600x1200',
    presets: [
      { id: '1200x900', label: '1200 × 900', width: 1200, height: 900 },
      { id: '1600x1200', label: '1600 × 1200', width: 1600, height: 1200 },
      { id: '2000x1500', label: '2000 × 1500', width: 2000, height: 1500 },
    ],
  },
  {
    id: '16:9',
    label: '16:9',
    heightOverWidth: 9 / 16,
    defaultResolutionId: '1920x1080',
    presets: [
      { id: '1280x720', label: '1280 × 720', width: 1280, height: 720 },
      { id: '1920x1080', label: '1920 × 1080', width: 1920, height: 1080 },
      { id: '2560x1440', label: '2560 × 1440', width: 2560, height: 1440 },
    ],
  },
];

export const TIER_COLORS: Record<TierId, string> = {
  upper: '#7CA6D6',
  level: '#E5A93C',
  lower: '#7BB89D',
};

export const TIER_LABELS: Record<TierId, { title: string; subtitle: string }> = {
  level: { title: '中段（水平）', subtitle: 'Pitch 0.0° · 壁・開口部・対角奥行き' },
  lower: { title: '下段（床・動線）', subtitle: '床面と遠景の壁を同時収録' },
  upper: { title: '上段（天井・梁）', subtitle: '天井・照明・上端まで欠損なく回収' },
};

export function getOutputAspectConfig(aspect: OutputAspectRatio) {
  return OUTPUT_ASPECT_RATIOS.find((item) => item.id === aspect) ?? OUTPUT_ASPECT_RATIOS[0];
}

export function getDecompositionPlan(id: DecompositionPlanId): DecompositionPlan {
  return DECOMPOSITION_PLANS.find((p) => p.id === id) ?? DECOMPOSITION_PLANS[0];
}

export const DEFAULT_PLAN_ID: DecompositionPlanId = 'atlas16';
export const DEFAULT_OUTPUT_ASPECT: OutputAspectRatio = '4:3';
export const DEFAULT_RESOLUTION_ID = '1600x1200';
export const DEFAULT_PROJECTION_MODE: ProjectionMode = 'rectilinear';
export const DEFAULT_EXPORT_FORMAT: ExportFormat = 'webp';
export const DEFAULT_HFOV_DEG = 92;
export const MIN_HFOV_DEG = 70;
export const MAX_HFOV_DEG = 130;
export const DEFAULT_CYLINDRICAL_VFOV_3X1 = 116;
export const DEFAULT_CYLINDRICAL_VFOV_2X1 = 148;
export const DEFAULT_PANINI_D = 0.65;

function compassLabel(yaw: number): { en: string; ja: string } {
  const y = ((Math.round(yaw) % 360) + 360) % 360;
  if (y === 0) return { en: 'Front', ja: '前' };
  if (y === 45) return { en: 'FR', ja: '右前' };
  if (y === 90) return { en: 'Right', ja: '右' };
  if (y === 135) return { en: 'BR', ja: '右後' };
  if (y === 180) return { en: 'Back', ja: '後' };
  if (y === 225) return { en: 'BL', ja: '左後' };
  if (y === 270) return { en: 'Left', ja: '左' };
  if (y === 315) return { en: 'FL', ja: '左前' };
  return { en: `Y${y}`, ja: `${y}°` };
}

/**
 * Generates ordered CameraShot definitions for any plan, using auto-computed safe pitch
 * so upper/lower tiers hug the panorama's exact vertical edges with zero stretching/black bars.
 */
export function buildCameraShots(
  planId: DecompositionPlanId,
  safePitchDeg: number,
  exportFormat: ExportFormat,
): CameraShot[] {
  const plan = getDecompositionPlan(planId);
  const ext = EXPORT_FORMATS.find((f) => f.id === exportFormat)?.ext ?? 'webp';
  const shots: CameraShot[] = [];
  let seq = 1;

  const pad = (n: number) => String(n).padStart(2, '0');
  const pitchTag = (p: number) => {
    const rounded = Math.round(p);
    if (rounded === 0) return 'p0';
    return rounded > 0 ? `p+${rounded}` : `p${rounded}`;
  };

  // Level ring (Pitch 0°)
  const levelStep = 360 / plan.levelCount;
  for (let i = 0; i < plan.levelCount; i++) {
    const yaw = i * levelStep;
    const comp = compassLabel(yaw);
    const id = `level_${Math.round(yaw)}`;
    const idx = pad(seq++);
    shots.push({
      id,
      index: idx,
      tier: 'level',
      tierLabel: '中段',
      labelEn: `${comp.en} ${Math.round(yaw)}°`,
      labelJa: comp.ja,
      baseYaw: yaw,
      pitchDeg: 0,
      filename:
        planId === 'classic4'
          ? `${idx}_${comp.en.toLowerCase()}_${Math.round(yaw)}deg.${ext}`
          : `${idx}_level_y${Math.round(yaw)}_${pitchTag(0)}.${ext}`,
      accentHex: TIER_COLORS.level,
    });
  }

  // Lower tier (Floor & far wall anchor — negative pitch)
  if (plan.lowerCount > 0) {
    const step = 360 / plan.lowerCount;
    const offset = plan.staggerUpperLower ? step * 0.5 : 0;
    const pitch = -Math.max(0, safePitchDeg);
    for (let i = 0; i < plan.lowerCount; i++) {
      const yaw = (i * step + offset) % 360;
      const comp = compassLabel(yaw);
      const id = `lower_${Math.round(yaw)}`;
      const idx = pad(seq++);
      shots.push({
        id,
        index: idx,
        tier: 'lower',
        tierLabel: '下段',
        labelEn: `${comp.en} ${Math.round(yaw)}°`,
        labelJa: `${comp.ja}・床`,
        baseYaw: yaw,
        pitchDeg: pitch,
        filename: `${idx}_floor_y${Math.round(yaw)}_${pitchTag(pitch)}.${ext}`,
        accentHex: TIER_COLORS.lower,
      });
    }
  }

  // Upper tier (Ceiling & beams — positive pitch)
  if (plan.upperCount > 0) {
    const step = 360 / plan.upperCount;
    const offset = plan.staggerUpperLower ? step * 0.5 : 0;
    const pitch = Math.max(0, safePitchDeg);
    for (let i = 0; i < plan.upperCount; i++) {
      const yaw = (i * step + offset) % 360;
      const comp = compassLabel(yaw);
      const id = `upper_${Math.round(yaw)}`;
      const idx = pad(seq++);
      shots.push({
        id,
        index: idx,
        tier: 'upper',
        tierLabel: '上段',
        labelEn: `${comp.en} ${Math.round(yaw)}°`,
        labelJa: `${comp.ja}・天井`,
        baseYaw: yaw,
        pitchDeg: pitch,
        filename: `${idx}_ceil_y${Math.round(yaw)}_${pitchTag(pitch)}.${ext}`,
        accentHex: TIER_COLORS.upper,
      });
    }
  }

  return shots;
}
