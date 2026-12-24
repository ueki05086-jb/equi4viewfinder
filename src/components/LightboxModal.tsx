import { ChevronLeft, ChevronRight, Download, Grid3X3, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { CAMERA_DIRECTIONS, CameraDirection, InputAspectMode } from '../types/panorama';
import { computeVfovDeg, normalizeYaw360, OverlapMetrics } from '../utils/geometry';
import { ProjectionEngine } from '../utils/projectionEngine';
import { AlignmentOverlay } from './AlignmentOverlay';

interface LightboxModalProps {
  direction: CameraDirection | null;
  engine: ProjectionEngine | null;
  hfovDeg: number;
  yawOffsetDeg: number;
  inputMode: InputAspectMode;
  supersample: boolean;
  showGrid: boolean;
  overlapMetrics: OverlapMetrics;
  isExporting: boolean;
  onToggleGrid: () => void;
  onNavigate: (direction: CameraDirection) => void;
  onDownload: (direction: CameraDirection) => void;
  onClose: () => void;
}

export function LightboxModal({
  direction,
  engine,
  hfovDeg,
  yawOffsetDeg,
  inputMode,
  supersample,
  showGrid,
  overlapMetrics,
  isExporting,
  onToggleGrid,
  onNavigate,
  onDownload,
  onClose,
}: LightboxModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!direction) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        const idx = CAMERA_DIRECTIONS.findIndex((d) => d.id === direction.id);
        onNavigate(CAMERA_DIRECTIONS[(idx + 1) % CAMERA_DIRECTIONS.length]);
      } else if (e.key === 'ArrowLeft') {
        const idx = CAMERA_DIRECTIONS.findIndex((d) => d.id === direction.id);
        onNavigate(CAMERA_DIRECTIONS[(idx + CAMERA_DIRECTIONS.length - 1) % CAMERA_DIRECTIONS.length]);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [direction, onClose, onNavigate]);

  useEffect(() => {
    if (!direction || !engine || !canvasRef.current || !engine.hasSource()) return;
    engine.renderToCanvas(canvasRef.current, {
      yawDeg: direction.baseYaw + yawOffsetDeg,
      hfovDeg,
      inputMode,
      width: 1200,
      height: 900,
      supersample,
    });
  }, [direction, engine, hfovDeg, yawOffsetDeg, inputMode, supersample]);

  if (!direction) return null;

  const idx = CAMERA_DIRECTIONS.findIndex((d) => d.id === direction.id);
  const prevDir = CAMERA_DIRECTIONS[(idx + CAMERA_DIRECTIONS.length - 1) % CAMERA_DIRECTIONS.length];
  const nextDir = CAMERA_DIRECTIONS[(idx + 1) % CAMERA_DIRECTIONS.length];
  const actualYaw = normalizeYaw360(direction.baseYaw + yawOffsetDeg);
  const vfovDeg = computeVfovDeg(hfovDeg);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/88 backdrop-blur-sm p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`${direction.labelEn} 拡大プレビュー`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl flex flex-col bg-[#121216] border border-white/[0.12] rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08]">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <span className="font-mono text-xs font-medium text-[#E5A93C] tabular-nums">
              {direction.index}
            </span>
            <h3 className="text-[15px] font-semibold text-[#F2F2F5] whitespace-nowrap">
              {direction.labelEn} ({direction.labelJa})
            </h3>
            <span className="hidden sm:inline font-mono text-xs text-[#8E8E9B] tabular-nums whitespace-nowrap">
              Yaw {actualYaw.toFixed(1)}° · Pitch 0.0° · Roll 0.0° · HFOV {hfovDeg.toFixed(1)}° · VFOV {vfovDeg.toFixed(1)}°
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleGrid}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                showGrid
                  ? 'bg-[#E5A93C]/15 text-[#F2D18E] border-[#E5A93C]/40'
                  : 'bg-white/[0.04] text-[#C9C9D4] border-white/[0.1] hover:text-[#F2F2F5]'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              グリッド
            </button>
            <button
              type="button"
              onClick={() => onDownload(direction)}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold bg-[#E5A93C] text-[#0A0A0C] hover:bg-[#F0B84F] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              PNG保存
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-[#9A9AA6] hover:text-[#F2F2F5] hover:bg-white/[0.08] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* High-res canvas stage */}
        <div className="relative bg-[#070709] flex items-center justify-center">
          <div className="relative aspect-[4/3] w-full max-h-[70vh]">
            <canvas ref={canvasRef} className="w-full h-full block object-contain" />
            {showGrid && <AlignmentOverlay metrics={overlapMetrics} />}
          </div>

          <button
            type="button"
            onClick={() => onNavigate(prevDir)}
            aria-label={`前の方向 (${prevDir.labelEn})`}
            className="absolute left-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white/85 hover:text-white hover:bg-black/85 transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(nextDir)}
            aria-label={`次の方向 (${nextDir.labelEn})`}
            className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white/85 hover:text-white hover:bg-black/85 transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Bottom quick switch strip */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-white/[0.08]">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {CAMERA_DIRECTIONS.map((dir) => (
              <button
                key={dir.id}
                type="button"
                onClick={() => onNavigate(dir)}
                className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                  dir.id === direction.id
                    ? 'bg-white/[0.12] text-[#F2F2F5]'
                    : 'text-[#8E8E9B] hover:text-[#E2E2E8] hover:bg-white/[0.05]'
                }`}
              >
                {dir.index} {dir.labelEn}
              </button>
            ))}
          </div>
          <span className="font-mono text-[11px] text-[#7D7D8A] whitespace-nowrap hidden sm:inline">
            ← / → で切替 · Esc で閉じる
          </span>
        </div>
      </div>
    </div>
  );
}
