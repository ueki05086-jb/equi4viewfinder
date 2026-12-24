import { Check, ChevronLeft, ChevronRight, Download, Grid3X3, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  CameraShot,
  EXPORT_FORMATS,
  ExportFormat,
  InputAspectMode,
  OutputAspectRatio,
  ProjectionMode,
} from '../types/panorama';
import { normalizeYaw360, PlanMetrics } from '../utils/geometry';
import { ProjectionEngine } from '../utils/projectionEngine';
import { AlignmentOverlay } from './AlignmentOverlay';

interface LightboxModalProps {
  shot: CameraShot | null;
  shots: CameraShot[];
  engine: ProjectionEngine | null;
  projectionMode: ProjectionMode;
  outputAspect: OutputAspectRatio;
  exportFormat: ExportFormat;
  hfovDeg: number;
  cylindricalVfovDeg: number;
  yawOffsetDeg: number;
  inputMode: InputAspectMode;
  supersample: boolean;
  sharpen: number;
  showGrid: boolean;
  metrics: PlanMetrics;
  isIncluded: boolean;
  isExporting: boolean;
  onToggleInclude: (shotId: string) => void;
  onToggleGrid: () => void;
  onNavigate: (shot: CameraShot) => void;
  onDownload: (shot: CameraShot) => void;
  onClose: () => void;
}

export function LightboxModal({
  shot,
  shots,
  engine,
  projectionMode,
  outputAspect,
  exportFormat,
  hfovDeg,
  cylindricalVfovDeg,
  yawOffsetDeg,
  inputMode,
  supersample,
  sharpen,
  showGrid,
  metrics,
  isIncluded,
  isExporting,
  onToggleInclude,
  onToggleGrid,
  onNavigate,
  onDownload,
  onClose,
}: LightboxModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!shot) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        const idx = shots.findIndex((s) => s.id === shot.id);
        onNavigate(shots[(idx + 1) % shots.length]);
      } else if (e.key === 'ArrowLeft') {
        const idx = shots.findIndex((s) => s.id === shot.id);
        onNavigate(shots[(idx + shots.length - 1) % shots.length]);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, onNavigate, shot, shots]);

  useEffect(() => {
    if (!shot || !engine || !canvasRef.current || !engine.hasSource()) return;
    const previewW = outputAspect === '16:9' ? 1280 : 1200;
    const previewH = outputAspect === '16:9' ? 720 : 900;
    engine.renderToCanvas(canvasRef.current, {
      projectionMode,
      yawDeg: shot.baseYaw + yawOffsetDeg,
      pitchDeg: shot.pitchDeg,
      hfovDeg,
      cylindricalVfovDeg,
      inputMode,
      width: previewW,
      height: previewH,
      supersample,
      sharpen,
    });
  }, [
    cylindricalVfovDeg,
    engine,
    hfovDeg,
    inputMode,
    outputAspect,
    projectionMode,
    sharpen,
    shot,
    supersample,
    yawOffsetDeg,
  ]);

  if (!shot) return null;

  const idx = shots.findIndex((s) => s.id === shot.id);
  const safeIdx = idx === -1 ? 0 : idx;
  const prevShot = shots[(safeIdx + shots.length - 1) % shots.length];
  const nextShot = shots[(safeIdx + 1) % shots.length];
  const actualYaw = normalizeYaw360(shot.baseYaw + yawOffsetDeg);
  const aspectClass = outputAspect === '16:9' ? 'aspect-[16/9]' : 'aspect-[4/3]';
  const fmtLabel = EXPORT_FORMATS.find((f) => f.id === exportFormat)?.label ?? 'WebP';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/88 backdrop-blur-sm p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`${shot.labelEn} 拡大プレビュー`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl flex flex-col bg-[#121216] border border-white/[0.12] rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08]">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <span className="font-mono text-xs font-semibold tabular-nums" style={{ color: shot.accentHex }}>
              {shot.index}
            </span>
            <h3 className="text-[15px] font-semibold text-[#F2F2F5] whitespace-nowrap">
              {shot.tierLabel} · {shot.labelEn} ({shot.labelJa})
            </h3>
            <span className="hidden sm:inline font-mono text-xs text-[#8E8E9B] tabular-nums whitespace-nowrap">
              Yaw {actualYaw.toFixed(1)}° · Pitch {shot.pitchDeg > 0 ? `+${shot.pitchDeg.toFixed(1)}` : shot.pitchDeg.toFixed(1)}° · HFOV {hfovDeg.toFixed(0)}°
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleInclude(shot.id)}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                isIncluded
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-white/[0.05] text-[#9A9AA6] border-white/[0.12] hover:text-white'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              {isIncluded ? '出力に含める' : '除外中'}
            </button>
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
              ガイド
            </button>
            <button
              type="button"
              onClick={() => onDownload(shot)}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold bg-[#E5A93C] text-[#0A0A0C] hover:bg-[#F0B84F] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {fmtLabel}保存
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

        <div className="relative bg-[#070709] flex items-center justify-center">
          <div className={`relative ${aspectClass} w-full max-h-[70vh]`}>
            <canvas ref={canvasRef} className="w-full h-full block object-contain" />
            {showGrid && <AlignmentOverlay metrics={metrics} pitchDeg={shot.pitchDeg} />}
          </div>

          <button
            type="button"
            onClick={() => onNavigate(prevShot)}
            aria-label={`前のカット (${prevShot.labelEn})`}
            className="absolute left-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white/85 hover:text-white hover:bg-black/85 transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(nextShot)}
            aria-label={`次のカット (${nextShot.labelEn})`}
            className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white/85 hover:text-white hover:bg-black/85 transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-white/[0.08]">
          <span className="font-mono text-[11px] text-[#9A9AA6] tabular-nums">
            {safeIdx + 1} / {shots.length} · {shot.filename}
          </span>
          <span className="font-mono text-[11px] text-[#7D7D8A] whitespace-nowrap">
            ← / → で切替 · Esc で閉じる
          </span>
        </div>
      </div>
    </div>
  );
}
