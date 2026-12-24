import { Check, Download, EyeOff, Maximize2 } from 'lucide-react';
import { CameraShot, OutputAspectRatio } from '../types/panorama';
import { normalizeYaw360, PlanMetrics } from '../utils/geometry';
import { AlignmentOverlay } from './AlignmentOverlay';

interface ViewCardProps {
  shot: CameraShot;
  onCanvasMount: (shotId: string, el: HTMLCanvasElement | null) => void;
  outputAspect: OutputAspectRatio;
  yawOffsetDeg: number;
  showGrid: boolean;
  metrics: PlanMetrics;
  isExporting: boolean;
  hasSource: boolean;
  isIncluded: boolean;
  isHighlighted: boolean;
  isDimmed: boolean;
  justUpdated: boolean;
  onToggleInclude: (shotId: string) => void;
  onHoverChange: (shotId: string | null) => void;
  onExpand: (shot: CameraShot) => void;
  onDownload: (shot: CameraShot) => void;
}

export function ViewCard({
  shot,
  onCanvasMount,
  outputAspect,
  yawOffsetDeg,
  showGrid,
  metrics,
  isExporting,
  hasSource,
  isIncluded,
  isHighlighted,
  isDimmed,
  justUpdated,
  onToggleInclude,
  onHoverChange,
  onExpand,
  onDownload,
}: ViewCardProps) {
  const actualYaw = normalizeYaw360(shot.baseYaw + yawOffsetDeg);
  const aspectClass = outputAspect === '16:9' ? 'aspect-[16/9]' : 'aspect-[4/3]';

  return (
    <article
      onMouseEnter={() => onHoverChange(shot.id)}
      onMouseLeave={() => onHoverChange(null)}
      className={`group flex flex-col bg-[#121216] rounded-lg overflow-hidden transition-all duration-150 border ${
        !isIncluded
          ? 'border-white/[0.05] opacity-45'
          : isHighlighted
            ? 'border-white/45 ring-1 ring-white/20'
            : 'border-white/[0.08] hover:border-white/[0.22]'
      } ${isDimmed && isIncluded ? 'opacity-60' : ''} ${
        justUpdated && isIncluded ? 'animate-regenerated' : ''
      }`}
    >
      <div
        className="h-[2px] w-full shrink-0"
        style={{ backgroundColor: isIncluded ? shot.accentHex : 'rgba(255,255,255,0.12)' }}
        aria-hidden="true"
      />

      <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onToggleInclude(shot.id)}
            title={isIncluded ? 'ZIP出力から除外する（鏡・白飛び対策）' : 'ZIP出力に含める'}
            aria-label={isIncluded ? `${shot.filename} を除外` : `${shot.filename} を含める`}
            aria-pressed={isIncluded}
            className={`inline-flex items-center justify-center w-4 h-4 rounded shrink-0 border transition-colors ${
              isIncluded
                ? 'bg-[#E5A93C] border-[#E5A93C] text-[#0A0A0C]'
                : 'bg-transparent border-white/25 text-transparent hover:border-white/55'
            }`}
          >
            <Check className="w-3 h-3 stroke-[3]" />
          </button>

          <span
            className="font-mono text-[10px] font-semibold tabular-nums shrink-0"
            style={{ color: isIncluded ? shot.accentHex : '#7D7D8A' }}
          >
            {shot.index}
          </span>
          <h3 className="text-[12px] font-semibold text-[#F2F2F5] truncate">
            {shot.labelEn}
          </h3>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onExpand(shot)}
            disabled={!hasSource}
            title="拡大プレビュー"
            aria-label={`${shot.labelEn} を拡大表示`}
            className="inline-flex items-center justify-center w-6 h-6 rounded text-[#9A9AA6] hover:text-[#F2F2F5] hover:bg-white/[0.08] transition-colors disabled:opacity-35"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onDownload(shot)}
            disabled={!hasSource || isExporting}
            title={`${shot.filename} を保存`}
            aria-label={`${shot.filename} を保存`}
            className="inline-flex items-center justify-center w-6 h-6 rounded text-[#C9C9D4] hover:text-[#F2F2F5] hover:bg-white/[0.08] transition-colors disabled:opacity-35"
          >
            <Download className="w-3 h-3" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => hasSource && onExpand(shot)}
        className={`relative ${aspectClass} w-full bg-[#09090B] block text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#E5A93C]`}
        aria-label={`${shot.labelEn} プレビューを拡大`}
      >
        <canvas
          ref={(el) => onCanvasMount(shot.id, el)}
          className="w-full h-full block object-cover"
        />
        {showGrid && hasSource && isIncluded && (
          <AlignmentOverlay metrics={metrics} pitchDeg={shot.pitchDeg} compact />
        )}
        {!isIncluded && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-[11px] font-medium text-white/85 gap-1">
            <EyeOff className="w-3.5 h-3.5" />
            <span>出力から除外中</span>
          </div>
        )}
      </button>

      <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-t border-white/[0.05] text-[10px] text-[#7D7D8A] font-mono tabular-nums">
        <span className="truncate">{shot.filename}</span>
        <span className="whitespace-nowrap shrink-0">
          Y{actualYaw.toFixed(0)}°
        </span>
      </div>
    </article>
  );
}
