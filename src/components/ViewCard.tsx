import { Download, Maximize2 } from 'lucide-react';
import { RefObject } from 'react';
import { CameraDirection } from '../types/panorama';
import { normalizeYaw360, OverlapMetrics } from '../utils/geometry';
import { AlignmentOverlay } from './AlignmentOverlay';

interface ViewCardProps {
  direction: CameraDirection;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  yawOffsetDeg: number;
  showGrid: boolean;
  overlapMetrics: OverlapMetrics;
  isExporting: boolean;
  isStripMode: boolean;
  hasSource: boolean;
  onExpand: (direction: CameraDirection) => void;
  onDownload: (direction: CameraDirection) => void;
}

export function ViewCard({
  direction,
  canvasRef,
  yawOffsetDeg,
  showGrid,
  overlapMetrics,
  isExporting,
  isStripMode,
  hasSource,
  onExpand,
  onDownload,
}: ViewCardProps) {
  const actualYaw = normalizeYaw360(direction.baseYaw + yawOffsetDeg);

  return (
    <article className="group flex flex-col bg-[#121216] border border-white/[0.08] rounded-lg overflow-hidden transition-colors hover:border-white/[0.18]">
      {/* Unboxed minimal metadata bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/[0.06]">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="font-mono text-[11px] font-medium text-[#E5A93C] tabular-nums shrink-0">
            {direction.index}
          </span>
          <h3 className="text-[13px] font-semibold text-[#F2F2F5] truncate">
            {direction.labelEn} {direction.baseYaw}°
          </h3>
          <span className="text-[11px] text-[#8E8E9B] whitespace-nowrap hidden sm:inline">
            {direction.labelJa}
            {Math.abs(yawOffsetDeg) > 0.01 && (
              <>
                <span className="mx-1.5 text-white/20">·</span>
                <span className="font-mono tabular-nums text-[#C9C9D4]">
                  実方位 {actualYaw.toFixed(1)}°
                </span>
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onExpand(direction)}
            disabled={!hasSource}
            title="拡大プレビュー"
            aria-label={`${direction.labelEn} を拡大表示`}
            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-[#9A9AA6] hover:text-[#F2F2F5] hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-[#E5A93C] transition-colors disabled:opacity-35 disabled:pointer-events-none"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDownload(direction)}
            disabled={!hasSource || isExporting}
            title={`${direction.filename} をダウンロード`}
            aria-label={`${direction.filename} を保存`}
            className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-[11px] font-medium text-[#C9C9D4] hover:text-[#F2F2F5] hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-[#E5A93C] transition-colors whitespace-nowrap disabled:opacity-35 disabled:pointer-events-none"
          >
            <Download className="w-3.5 h-3.5" />
            {!isStripMode && <span className="hidden sm:inline">PNG</span>}
          </button>
        </div>
      </div>

      {/* Exact 4:3 rectilinear canvas stage */}
      <button
        type="button"
        onClick={() => hasSource && onExpand(direction)}
        className="relative aspect-[4/3] w-full bg-[#09090B] block text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#E5A93C]"
        aria-label={`${direction.labelEn} 4:3 プレビューを拡大`}
      >
        <canvas
          ref={canvasRef}
          className="w-full h-full block object-cover"
        />
        {showGrid && hasSource && (
          <AlignmentOverlay metrics={overlapMetrics} compact={isStripMode} />
        )}
      </button>

      {/* Quiet unboxed optical footer */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-white/[0.05] text-[11px] text-[#7D7D8A] font-mono tabular-nums">
        <span className="truncate">{direction.filename}</span>
        <span className="whitespace-nowrap shrink-0">P 0.0° · R 0.0°</span>
      </div>
    </article>
  );
}
