import { useMemo, useRef, useState } from 'react';
import { CAMERA_DIRECTIONS, InputAspectMode } from '../types/panorama';
import { normalizeYawSigned, sampleFrustumBoundary } from '../utils/geometry';

interface PanoramaSourceStripProps {
  sourceUrl: string | null;
  inputMode: InputAspectMode;
  hfovDeg: number;
  yawOffsetDeg: number;
  onYawOffsetChange: (deg: number) => void;
  showFrustum: boolean;
  onToggleFrustum: () => void;
}

const VIEW_STROKE_COLORS: Record<string, string> = {
  front: '#E5A93C',
  right: '#7CA6D6',
  back: '#7BB89D',
  left: '#C495B8',
};

export function PanoramaSourceStrip({
  sourceUrl,
  inputMode,
  hfovDeg,
  yawOffsetDeg,
  onYawOffsetChange,
  showFrustum,
  onToggleFrustum,
}: PanoramaSourceStripProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{ startX: number; startYaw: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const frustumPolys = useMemo(() => {
    return CAMERA_DIRECTIONS.map((dir) => ({
      dir,
      polys: sampleFrustumBoundary(dir.baseYaw + yawOffsetDeg, hfovDeg, inputMode, 28),
    }));
  }, [hfovDeg, inputMode, yawOffsetDeg]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sourceUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = { startX: e.clientX, startYaw: yawOffsetDeg };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current || !containerRef.current) return;
    const width = containerRef.current.clientWidth || 1;
    const dx = e.clientX - dragStateRef.current.startX;
    // Dragging panorama left/right shifts front yaw smoothly
    const deltaDeg = -(dx / width) * 360;
    const next = Math.round(normalizeYawSigned(dragStateRef.current.startYaw + deltaDeg) * 2) / 2;
    onYawOffsetChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      dragStateRef.current = null;
      setIsDragging(false);
    }
  };

  const aspectClass = inputMode === '3:1' ? 'aspect-[3/1]' : 'aspect-[2/1]';

  return (
    <section className="bg-[#121216] border border-white/[0.08] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-white/[0.06]">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h2 className="text-[13px] font-semibold text-[#F2F2F5] whitespace-nowrap">
            入力パノラマ / 4方向カバレッジ
          </h2>
          <span className="text-[11px] text-[#8E8E9B] truncate">
            左右ドラッグで正面方位オフセットを調整可能
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden md:flex items-center gap-3 text-[11px] text-[#9A9AA6]">
            {CAMERA_DIRECTIONS.map((dir) => (
              <span key={dir.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="inline-block w-2.5 h-0.5 rounded-full"
                  style={{ backgroundColor: VIEW_STROKE_COLORS[dir.id] }}
                />
                {dir.index} {dir.labelEn}
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleFrustum}
            className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 border ${
              showFrustum
                ? 'bg-[#E5A93C]/15 text-[#F2D18E] border-[#E5A93C]/40'
                : 'bg-white/[0.04] text-[#9A9AA6] border-white/[0.08] hover:text-[#F2F2F5]'
            }`}
          >
            画角枠 {showFrustum ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      <div className="p-3 bg-[#08080A]">
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`relative w-full ${inputMode === '2:1' ? 'max-w-[760px]' : ''} ${aspectClass} mx-auto bg-[#08080A] overflow-hidden select-none touch-none rounded-sm ${
            isDragging ? 'cursor-grabbing' : sourceUrl ? 'cursor-grab' : ''
          }`}
        >
        {sourceUrl && (
          <img
            src={sourceUrl}
            alt="入力パノラマ画像"
            draggable={false}
            referrerPolicy="no-referrer"
            className="w-full h-full object-fill block pointer-events-none"
          />
        )}

        {/* Live projected camera frustums */}
        {showFrustum && sourceUrl && (
          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            {/* Exact Horizon line */}
            <line
              x1="0"
              y1="500"
              x2="1000"
              y2="500"
              stroke="rgba(229,169,60,0.45)"
              strokeWidth="1.5"
              strokeDasharray="6 6"
              vectorEffect="non-scaling-stroke"
            />

            {frustumPolys.map(({ dir, polys }) => {
              const color = VIEW_STROKE_COLORS[dir.id];
              return polys.map((poly, idx) => {
                const pointsStr = poly
                  .map((p) => `${(p.u * 1000).toFixed(2)},${(p.v * 1000).toFixed(2)}`)
                  .join(' ');
                return (
                  <polygon
                    key={`${dir.id}-${idx}`}
                    points={pointsStr}
                    fill={color}
                    fillOpacity={0.09}
                    stroke={color}
                    strokeWidth="1.75"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              });
            })}
          </svg>
        )}

        {/* Minimal corner coordinate hint */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 px-2.5 py-1 flex items-center justify-between bg-gradient-to-t from-black/75 to-transparent font-mono text-[10px] text-white/75 tabular-nums">
          <span>-180°</span>
          <span>
            {inputMode === '3:1' ? '垂直 120° (-60° 〜 +60°)' : '垂直 180° (-90° 〜 +90°)'}
          </span>
          <span>+180°</span>
        </div>
        </div>
      </div>
    </section>
  );
}
