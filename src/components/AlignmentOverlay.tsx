import { OverlapMetrics } from '../utils/geometry';

interface AlignmentOverlayProps {
  metrics: OverlapMetrics;
  compact?: boolean;
}

/**
 * Preview-only optical alignment overlay (horizon 0°, center axis,
 * and exact projected left/right overlap regions matching adjacent 90° cameras).
 * Strictly rendered as a DOM/SVG layer — never baked into exported PNGs.
 */
export function AlignmentOverlay({ metrics, compact = false }: AlignmentOverlayProps) {
  const edgePct = metrics.projectedEdgePercent;
  const hasOverlap = edgePct > 0.05;

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      {/* Left and Right exact projected overlap strips */}
      {hasOverlap && (
        <>
          <div
            className="absolute inset-y-0 left-0 bg-[#E5A93C]/[0.14] border-r border-dashed border-[#E5A93C]/80"
            style={{ width: `${edgePct}%` }}
          />
          <div
            className="absolute inset-y-0 right-0 bg-[#E5A93C]/[0.14] border-l border-dashed border-[#E5A93C]/80"
            style={{ width: `${edgePct}%` }}
          />
        </>
      )}

      {/* Subtle rule-of-thirds / framing grid */}
      <div className="absolute inset-y-0 left-1/3 border-l border-white/[0.12]" />
      <div className="absolute inset-y-0 left-2/3 border-l border-white/[0.12]" />
      <div className="absolute inset-x-0 top-1/3 border-t border-white/[0.12]" />
      <div className="absolute inset-x-0 top-2/3 border-t border-white/[0.12]" />

      {/* Center vertical axis (Yaw center) */}
      <div className="absolute inset-y-0 left-1/2 -translate-x-px border-l border-white/45" />

      {/* Exact horizon line (Pitch 0.0° / Latitude 0.0°) */}
      <div className="absolute inset-x-0 top-1/2 -translate-y-px border-t border-[#E5A93C]/90" />

      {/* Center optical reticle */}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        <div className="w-5 h-5 rounded-full border border-[#E5A93C]/85" />
      </div>

      {/* Tiny horizon / overlap labels on preview */}
      {!compact && (
        <>
          <span className="absolute left-2 top-1/2 -translate-y-1/2 mt-3 px-1 py-0.5 rounded bg-black/60 font-mono text-[10px] leading-none text-[#F2D18E] tabular-nums">
            H 0.0°
          </span>
          {hasOverlap && (
            <>
              <span
                className="absolute top-2 px-1 py-0.5 rounded bg-black/65 font-mono text-[10px] leading-none text-[#F2D18E] tabular-nums whitespace-nowrap"
                style={{ left: `min(${edgePct}% + 4px, 30%)` }}
              >
                重なり {metrics.projectedEdgePercent.toFixed(1)}%
              </span>
              <span
                className="absolute top-2 px-1 py-0.5 rounded bg-black/65 font-mono text-[10px] leading-none text-[#F2D18E] tabular-nums whitespace-nowrap"
                style={{ right: `min(${edgePct}% + 4px, 30%)` }}
              >
                重なり {metrics.projectedEdgePercent.toFixed(1)}%
              </span>
            </>
          )}
        </>
      )}
      {compact && hasOverlap && (
        <span className="absolute bottom-1.5 left-1.5 px-1 py-0.5 rounded bg-black/65 font-mono text-[9px] leading-none text-[#F2D18E] tabular-nums">
          ±{metrics.projectedEdgePercent.toFixed(1)}%
        </span>
      )}
    </div>
  );
}
