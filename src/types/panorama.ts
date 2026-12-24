export type InputAspectMode = '3:1' | '2:1';

export type LayoutMode = 'grid' | 'strip';

export type RenderBackend = 'webgl' | 'canvas2d';

export interface ResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface CameraDirection {
  id: 'front' | 'right' | 'back' | 'left';
  index: string;
  labelEn: string;
  labelJa: string;
  baseYaw: number;
  filename: string;
}

export interface ProjectionParams {
  inputMode: InputAspectMode;
  hfovDeg: number;
  yawOffsetDeg: number;
  resolutionId: string;
  supersample: boolean;
}

export interface SourcePanoramaMeta {
  name: string;
  width: number;
  height: number;
  aspectRatio: number;
  isSample: boolean;
  fileSizeBytes?: number;
}

export const RESOLUTION_PRESETS: ResolutionPreset[] = [
  { id: '1200x900', label: '1200 × 900', width: 1200, height: 900 },
  { id: '1600x1200', label: '1600 × 1200', width: 1600, height: 1200 },
  { id: '2000x1500', label: '2000 × 1500', width: 2000, height: 1500 },
];

export const DEFAULT_RESOLUTION_ID = '1600x1200';
export const DEFAULT_HFOV_DEG = 95;
export const MIN_HFOV_DEG = 90;
export const MAX_HFOV_DEG = 105;

export const CAMERA_DIRECTIONS: CameraDirection[] = [
  {
    id: 'front',
    index: '01',
    labelEn: 'Front',
    labelJa: '前',
    baseYaw: 0,
    filename: '01_front_0deg.png',
  },
  {
    id: 'right',
    index: '02',
    labelEn: 'Right',
    labelJa: '右',
    baseYaw: 90,
    filename: '02_right_90deg.png',
  },
  {
    id: 'back',
    index: '03',
    labelEn: 'Back',
    labelJa: '後',
    baseYaw: 180,
    filename: '03_back_180deg.png',
  },
  {
    id: 'left',
    index: '04',
    labelEn: 'Left',
    labelJa: '左',
    baseYaw: 270,
    filename: '04_left_270deg.png',
  },
];
