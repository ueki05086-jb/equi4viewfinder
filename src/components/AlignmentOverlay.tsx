import { PlanMetrics } from '../utils/geometry';

interface AlignmentOverlayProps {
  metrics: PlanMetrics;
  pitchDeg: number;
  compact?: boolean;
}

/**
 * Preview-only optical alignment overlay (overlap zone, center reticle,
 * and horizon indicator on level shots). Never baked into exported files.
 */
export function AlignmentOverlay({ metrics, pitchDeg, compact = false }: AlignmentOverlayProps) {
  const isLevel = Math.abs(pitchDeg) < 0.1;
  const edgePct = isLevel ? metrics.projectedEdgePercent : 0;
  const hasOverlap = edgePct > 0.5;

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      {hasOverlap && (
        <>
          <div
            className="absolute inset-y-0 left-0 bg-[#E5A93C]/[0.11] border-r border-dashed border-[#E5A93C]/70"
            style={{ width: `${edgePct}%` }}
          />
          <div
            className="absolute inset-y-0 right-0 bg-[#E5A93C]/[0.11] border-l border-dashed border-[#E5A93C]/70"
            style={{ width: `${edgePct}%` }}
          />
        </>
      )}

      {/* Subtle thirds */}
      <div className="absolute inset-y-0 left-1/3 border-l border-white/[0.1]" />
      <div className="absolute inset-y-0 left-2/3 border-l border-white/[0.1]" />
      <div className="absolute inset-x-0 top-1/3 border-t border-white/[0.1]" />
      <div className="absolute inset-x-0 top-2/3 border-t border-white/[0.1]" />

      {/* Center axis */}
      <div className="absolute inset-y-0 left-1/2 -translate-x-px border-l border-white/35" />
      <div
        className={`absolute inset-x-0 top-1/2 -translate-y-px border-t ${
          isLevel ? 'border-[#E5A93C]/85' : 'border-white/30'
        }`}
      />

      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        <div
          className={`w-4 h-4 rounded-full border ${
            isLevel ? 'border-[#E5A93C]/85' : 'border-white/55'
          }`}
        />
      </div>

      {!compact && hasOverlap && (
        <span
          className="absolute top-2 px-1 py-0.5 rounded bg-black/65 font-mono text-[10px] leading-none text-[#F2D18E] tabular-nums whitespace-nowrap"
          style={{ left: `min(${edgePct}% + 4px, 38%)` }}
        >
          重なり {metrics.projectedEdgePercent.toFixed(0)}%
        </span>
      )}
      {!compact && (
        <span className="absolute left-2 top-1/2 -translate-y-1/2 mt-3 px-1 py-0.5 rounded bg-black/65 font-mono text-[10px] leading-none text-white/85 tabular-nums">
          P {pitchDeg > 0 ? `+${pitchDeg.toFixed(1)}°` : `${pitchDeg.toFixed(1)}°`}
        </span>
      )}
      {compact && (
        <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/70 font-mono text-[9px] leading-none text-white/85 tabular-nums">
          P{pitchDeg > 0 ? `+${pitchDeg.toFixed(0)}` : pitchDeg.toFixed(0)}°
        </span>
      )}
    </div>
  );
}
