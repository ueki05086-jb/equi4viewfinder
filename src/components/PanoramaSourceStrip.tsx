import { CheckCircle2, ImagePlus, Loader2, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  CameraShot,
  InputAspectMode,
  ProjectionMode,
  SourcePanoramaMeta,
  TIER_COLORS,
  TierId,
} from '../types/panorama';
import { formatFileSize, normalizeYawSigned, sampleFrustumBoundary } from '../utils/geometry';

interface PanoramaSourceStripProps {
  sourceUrl: string | null;
  sourceMeta: SourcePanoramaMeta | null;
  shots: CameraShot[];
  excludedIds: Set<string>;
  projectionMode: ProjectionMode;
  inputMode: InputAspectMode;
  heightOverWidth: number;
  hfovDeg: number;
  cylindricalVfovDeg: number;
  yawOffsetDeg: number;
  onYawOffsetChange: (deg: number) => void;
  showFrustum: boolean;
  onToggleFrustum: () => void;
  tierFilter: TierId | 'all';
  onTierFilterChange: (tier: TierId | 'all') => void;
  hoveredShotId: string | null;
  onRequestUpload: () => void;
  onLoadSample: () => void;
  suggestedMode: InputAspectMode | null;
  onApplySuggestedMode: (mode: InputAspectMode) => void;
  isLoadingImage: boolean;
}

export function PanoramaSourceStrip({
  sourceUrl,
  sourceMeta,
  shots,
  excludedIds,
  projectionMode,
  inputMode,
  heightOverWidth,
  hfovDeg,
  cylindricalVfovDeg,
  yawOffsetDeg,
  onYawOffsetChange,
  showFrustum,
  onToggleFrustum,
  tierFilter,
  onTierFilterChange,
  hoveredShotId,
  onRequestUpload,
  onLoadSample,
  suggestedMode,
  onApplySuggestedMode,
  isLoadingImage,
}: PanoramaSourceStripProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{ startX: number; startYaw: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const hasLower = useMemo(() => shots.some((s) => s.tier === 'lower'), [shots]);
  const hasUpper = useMemo(() => shots.some((s) => s.tier === 'upper'), [shots]);

  const visibleShots = useMemo(() => {
    return shots.filter((s) => tierFilter === 'all' || s.tier === tierFilter);
  }, [shots, tierFilter]);

  const frustumPolys = useMemo(() => {
    return visibleShots.map((shot) => ({
      shot,
      polys: sampleFrustumBoundary(
        shot.baseYaw + yawOffsetDeg,
        shot.pitchDeg,
        {
          projectionMode,
          inputMode,
          hfovDeg,
          heightOverWidth,
          cylindricalVfovDeg,
        },
        22,
      ),
    }));
  }, [cylindricalVfovDeg, hfovDeg, heightOverWidth, inputMode, projectionMode, visibleShots, yawOffsetDeg]);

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
  const isCustomUpload = Boolean(sourceMeta && !sourceMeta.isSample);

  const tierTabs: Array<{ id: TierId | 'all'; label: string; color?: string }> = [
    { id: 'all', label: '全段' },
    { id: 'level', label: '中段', color: TIER_COLORS.level },
    ...(hasLower ? [{ id: 'lower' as TierId, label: '下段(床)', color: TIER_COLORS.lower }] : []),
    ...(hasUpper ? [{ id: 'upper' as TierId, label: '上段(天井)', color: TIER_COLORS.upper }] : []),
  ];

  return (
    <section
      id="source-map"
      className="scroll-mt-20 bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden"
    >
      <div className="grid grid-cols-1 xl:grid-cols-[310px_1fr] items-stretch">
        {/* Left: Upload Status & Action */}
        <div className="flex flex-col justify-between gap-3 p-4 border-b xl:border-b-0 xl:border-r border-white/[0.07] bg-[#141419]/60">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold tracking-wide text-[#9A9AA6]">
                1. 入力パノラマ
              </span>
              {isLoadingImage ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#E5A93C] whitespace-nowrap">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  読込中...
                </span>
              ) : isCustomUpload ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  読込完了
                </span>
              ) : (
                <span className="text-[11px] font-medium text-[#E5A93C] whitespace-nowrap">
                  校正サンプル表示中
                </span>
              )}
            </div>

            {sourceMeta ? (
              <div className="flex flex-col gap-0.5 min-w-0">
                <p className="text-[14px] font-semibold text-[#F2F2F5] truncate" title={sourceMeta.name}>
                  {sourceMeta.name}
                </p>
                <p className="font-mono text-[11px] text-[#8E8E9B] tabular-nums flex items-center flex-wrap gap-x-1.5">
                  <span>
                    {sourceMeta.width}×{sourceMeta.height}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>比率 {sourceMeta.aspectRatio.toFixed(2)}:1</span>
                  {sourceMeta.fileSizeBytes ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatFileSize(sourceMeta.fileSizeBytes)}</span>
                    </>
                  ) : null}
                </p>
              </div>
            ) : (
              <p className="text-[12px] text-[#8E8E9B]">PNG / JPG / WebP パノラマ画像を選択</p>
            )}

            {suggestedMode && (
              <div className="flex items-center justify-between gap-2 mt-0.5 px-2.5 py-1.5 rounded-md bg-[#E5A93C]/10 border border-[#E5A93C]/30 text-[11px] text-[#F2D18E]">
                <span className="truncate">比率から「{suggestedMode}」推奨</span>
                <button
                  type="button"
                  onClick={() => onApplySuggestedMode(suggestedMode)}
                  className="font-semibold underline underline-offset-2 hover:text-white whitespace-nowrap shrink-0"
                >
                  切替
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onRequestUpload}
              className="flex-1 inline-flex items-center justify-center gap-2 h-9 px-3 rounded-md bg-[#F2F2F5] text-[#0A0A0C] text-[12px] font-semibold hover:bg-white transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93C]"
            >
              <ImagePlus className="w-3.5 h-3.5 shrink-0" />
              <span>{isCustomUpload ? '別の画像に変更' : '画像をアップロード'}</span>
            </button>

            {isCustomUpload && (
              <button
                type="button"
                onClick={onLoadSample}
                title="校正用サンプル画像に戻す"
                aria-label="校正サンプルに戻す"
                className="inline-flex items-center justify-center w-9 h-9 rounded-md border border-white/[0.12] text-[#9A9AA6] hover:text-[#F2F2F5] hover:bg-white/[0.06] transition-colors shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right: Multi-tier Frustum Map */}
        <div className="flex flex-col justify-between p-3 gap-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#16161B] border border-white/[0.06]">
              {tierTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTierFilterChange(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    tierFilter === tab.id
                      ? 'bg-[#26262F] text-[#F2F2F5]'
                      : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                  }`}
                >
                  {tab.color && (
                    <span
                      className="inline-block w-2 h-2 rounded-xs shrink-0"
                      style={{ backgroundColor: tab.color }}
                    />
                  )}
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="hidden sm:inline text-[11px] text-[#7D7D8A] whitespace-nowrap">
                ドラッグで方位調整
              </span>
              <button
                type="button"
                onClick={onToggleFrustum}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap border ${
                  showFrustum
                    ? 'bg-[#E5A93C]/15 text-[#F2D18E] border-[#E5A93C]/35'
                    : 'bg-white/[0.04] text-[#8E8E9B] border-white/[0.08] hover:text-[#F2F2F5]'
                }`}
              >
                枠 {showFrustum ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <div
            ref={containerRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`relative w-full ${
              inputMode === '2:1' ? 'max-w-[380px]' : 'max-w-[560px]'
            } ${aspectClass} mx-auto bg-[#08080A] overflow-hidden select-none touch-none rounded-md border border-white/[0.08] ${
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

            {showFrustum && sourceUrl && (
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              >
                <line
                  x1="0"
                  y1="500"
                  x2="1000"
                  y2="500"
                  stroke="rgba(229,169,60,0.45)"
                  strokeWidth="1.25"
                  strokeDasharray="5 5"
                  vectorEffect="non-scaling-stroke"
                />

                {frustumPolys.map(({ shot, polys }) => {
                  const isExcluded = excludedIds.has(shot.id);
                  const isActive = hoveredShotId === shot.id;
                  const isDimmed = (hoveredShotId !== null && !isActive) || isExcluded;
                  return polys.map((poly, idx) => {
                    const pointsStr = poly
                      .map((p) => `${(p.u * 1000).toFixed(2)},${(p.v * 1000).toFixed(2)}`)
                      .join(' ');
                    return (
                      <polygon
                        key={`${shot.id}-${idx}`}
                        points={pointsStr}
                        fill={shot.accentHex}
                        fillOpacity={isActive ? 0.28 : isDimmed ? 0.01 : 0.04}
                        stroke={shot.accentHex}
                        strokeOpacity={isActive ? 1 : isExcluded ? 0.2 : isDimmed ? 0.2 : 0.72}
                        strokeWidth={isActive ? '2.5' : '1.15'}
                        strokeDasharray={isExcluded ? '3 3' : undefined}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  });
                })}
              </svg>
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-0 px-2 py-0.5 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent font-mono text-[9px] text-white/75 tabular-nums">
              <span>-180°</span>
              <span>
                {inputMode === '3:1' ? '3:1 · 垂直120° (-60°〜+60°)' : '2:1 · 垂直180° (-90°〜+90°)'}
              </span>
              <span>+180°</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
