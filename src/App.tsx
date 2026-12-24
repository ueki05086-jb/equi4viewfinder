import JSZip from 'jszip';
import {
  AlertCircle,
  Check,
  Download,
  Grid3X3,
  ImagePlus,
  Loader2,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LightboxModal } from './components/LightboxModal';
import { PanoramaSourceStrip } from './components/PanoramaSourceStrip';
import { ViewCard } from './components/ViewCard';
import {
  CAMERA_DIRECTIONS,
  CameraDirection,
  DEFAULT_HFOV_DEG,
  DEFAULT_RESOLUTION_ID,
  InputAspectMode,
  LayoutMode,
  MAX_HFOV_DEG,
  MIN_HFOV_DEG,
  RenderBackend,
  RESOLUTION_PRESETS,
  SourcePanoramaMeta,
} from './types/panorama';
import {
  computeOverlapMetrics,
  computeVfovDeg,
  detectSuggestedInputMode,
  formatFileSize,
  normalizeYawSigned,
} from './utils/geometry';
import { ProjectionEngine } from './utils/projectionEngine';
import { generateCalibrationPanorama } from './utils/samplePanorama';

const ACCEPTED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function App() {
  // Core optical parameters
  const [inputMode, setInputMode] = useState<InputAspectMode>('3:1');
  const [hfovDeg, setHfovDeg] = useState<number>(DEFAULT_HFOV_DEG);
  const [yawOffsetDeg, setYawOffsetDeg] = useState<number>(0);
  const [resolutionId, setResolutionId] = useState<string>(DEFAULT_RESOLUTION_ID);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showFrustum, setShowFrustum] = useState<boolean>(true);
  const [supersample, setSupersample] = useState<boolean>(true);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid');

  // Source image & renderer state
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceMeta, setSourceMeta] = useState<SourcePanoramaMeta | null>(null);
  const [sourceVersion, setSourceVersion] = useState<number>(0);
  const [renderBackend, setRenderBackend] = useState<RenderBackend>('webgl');
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [isLoadingImage, setIsLoadingImage] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Drag & drop UI state
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragCounterRef = useRef<number>(0);

  // Export & modal state
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportSuccessFlash, setExportSuccessFlash] = useState<boolean>(false);
  const [expandedDir, setExpandedDir] = useState<CameraDirection | null>(null);

  // Refs for rendering engine & the 4 live preview canvases
  const engineRef = useRef<ProjectionEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const frontCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const canvasRefs = useMemo(
    () => ({
      front: frontCanvasRef,
      right: rightCanvasRef,
      back: backCanvasRef,
      left: leftCanvasRef,
    }),
    [],
  );

  // Derived optical values
  const activePreset = useMemo(
    () => RESOLUTION_PRESETS.find((p) => p.id === resolutionId) ?? RESOLUTION_PRESETS[1],
    [resolutionId],
  );
  const vfovDeg = useMemo(() => computeVfovDeg(hfovDeg, 3 / 4), [hfovDeg]);
  const overlapMetrics = useMemo(() => computeOverlapMetrics(hfovDeg), [hfovDeg]);
  const suggestedMode = useMemo(() => {
    if (!sourceMeta) return null;
    const detected = detectSuggestedInputMode(sourceMeta.width, sourceMeta.height);
    return detected && detected !== inputMode ? detected : null;
  }, [sourceMeta, inputMode]);

  const clearPreviousObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const loadCalibrationSample = useCallback(() => {
    if (!engineRef.current) return;
    setErrorMessage(null);
    setIsLoadingImage(true);
    clearPreviousObjectUrl();

    // Generate on next frame so UI paints cleanly
    window.setTimeout(() => {
      try {
        const sampleCanvas = generateCalibrationPanorama(2400, 800);
        const dataUrl = sampleCanvas.toDataURL('image/png');
        engineRef.current?.setSource(sampleCanvas);
        setRenderBackend(engineRef.current?.backend ?? 'canvas2d');
        setSourceUrl(dataUrl);
        setSourceMeta({
          name: 'calibration_studio_3x1.png',
          width: sampleCanvas.width,
          height: sampleCanvas.height,
          aspectRatio: sampleCanvas.width / sampleCanvas.height,
          isSample: true,
        });
        setInputMode('3:1');
        setSourceVersion((v) => v + 1);
      } catch {
        setErrorMessage('サンプル校正パノラマの生成に失敗しました。');
      } finally {
        setIsLoadingImage(false);
      }
    }, 10);
  }, [clearPreviousObjectUrl]);

  // Initialize shared ProjectionEngine once and load calibration studio sample
  useEffect(() => {
    const engine = new ProjectionEngine();
    engine.onContextLostChange = (lost) => {
      setContextLost(lost);
      setRenderBackend(engine.backend);
      setSourceVersion((v) => v + 1);
    };
    engineRef.current = engine;
    setRenderBackend(engine.backend);

    loadCalibrationSample();

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      clearPreviousObjectUrl();
      engine.dispose();
      engineRef.current = null;
    };
  }, [clearPreviousObjectUrl, loadCalibrationSample]);

  // Coalesced real-time render of all 4 rectilinear preview canvases
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !engine.hasSource() || sourceVersion === 0) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      // Preview dimensions matched for crisp Retina clarity and real-time responsiveness
      const previewW = layoutMode === 'strip' ? 640 : 880;
      const previewH = Math.round((previewW * 3) / 4);
      const useSupersample = engine.backend === 'webgl' && supersample;

      for (const dir of CAMERA_DIRECTIONS) {
        const canvas = canvasRefs[dir.id].current;
        if (!canvas) continue;
        engine.renderToCanvas(canvas, {
          yawDeg: dir.baseYaw + yawOffsetDeg,
          hfovDeg,
          inputMode,
          width: previewW,
          height: previewH,
          supersample: useSupersample,
        });
      }
    });
  }, [canvasRefs, hfovDeg, inputMode, layoutMode, sourceVersion, supersample, yawOffsetDeg]);

  // Load user-uploaded image file
  const handleFileSelected = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      if (!ACCEPTED_MIME_TYPES.includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        setErrorMessage('PNG / JPG / WebP 形式の画像ファイルを選択してください。');
        return;
      }

      setErrorMessage(null);
      setIsLoadingImage(true);
      const nextUrl = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';

      img.onload = () => {
        if (!engineRef.current) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        clearPreviousObjectUrl();
        objectUrlRef.current = nextUrl;

        engineRef.current.setSource(img);
        setRenderBackend(engineRef.current.backend);
        setSourceUrl(nextUrl);
        setSourceMeta({
          name: file.name,
          width: img.naturalWidth,
          height: img.naturalHeight,
          aspectRatio: img.naturalWidth / Math.max(1, img.naturalHeight),
          isSample: false,
          fileSizeBytes: file.size,
        });
        setSourceVersion((v) => v + 1);
        setIsLoadingImage(false);
      };

      img.onerror = () => {
        URL.revokeObjectURL(nextUrl);
        setErrorMessage('画像の読み込みに失敗しました。破損していないPNG/JPG/WebP画像をお試しください。');
        setIsLoadingImage(false);
      };

      img.src = nextUrl;
    },
    [clearPreviousObjectUrl],
  );

  // Full-window drag and drop handlers
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDraggingFile(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dragCounterRef.current -= 1;
      if (dragCounterRef.current <= 0) {
        dragCounterRef.current = 0;
        setIsDraggingFile(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingFile(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFileSelected(file);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleFileSelected]);

  // Individual full-resolution PNG download (never includes grid overlay)
  const handleDownloadSingle = useCallback(
    async (dir: CameraDirection) => {
      const engine = engineRef.current;
      if (!engine || !engine.hasSource() || isExporting) return;

      setIsExporting(true);
      setExportStatus(`${dir.filename} を生成中...`);
      setErrorMessage(null);

      try {
        const blob = await engine.renderToPngBlob({
          yawDeg: dir.baseYaw + yawOffsetDeg,
          hfovDeg,
          inputMode,
          width: activePreset.width,
          height: activePreset.height,
          supersample: engine.backend === 'webgl' && supersample,
        });
        triggerBlobDownload(blob, dir.filename);
        setExportSuccessFlash(true);
        window.setTimeout(() => setExportSuccessFlash(false), 1800);
      } catch {
        setErrorMessage(`${dir.filename} の書き出しに失敗しました。`);
      } finally {
        setIsExporting(false);
        setExportStatus(null);
      }
    },
    [activePreset.height, activePreset.width, hfovDeg, inputMode, isExporting, supersample, yawOffsetDeg],
  );

  // Batch ZIP export containing exact 4 rectilinear PNG files
  const handleDownloadZip = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !engine.hasSource() || isExporting) return;

    setIsExporting(true);
    setErrorMessage(null);

    try {
      const zip = new JSZip();
      for (let i = 0; i < CAMERA_DIRECTIONS.length; i++) {
        const dir = CAMERA_DIRECTIONS[i];
        setExportStatus(`${i + 1} / 4 変換中 (${dir.labelEn})...`);
        // Yield briefly so progress label paints cleanly
        await new Promise((r) => window.setTimeout(r, 16));
        const blob = await engine.renderToPngBlob({
          yawDeg: dir.baseYaw + yawOffsetDeg,
          hfovDeg,
          inputMode,
          width: activePreset.width,
          height: activePreset.height,
          supersample: engine.backend === 'webgl' && supersample,
        });
        zip.file(dir.filename, blob);
      }

      setExportStatus('ZIPアーカイブを作成中...');
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const baseName = (sourceMeta?.name ?? 'panorama')
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w\-一-龥ぁ-んァ-ヶ]/g, '_')
        .slice(0, 40);
      const zipName = `${baseName}_4views_${activePreset.width}x${activePreset.height}_hfov${hfovDeg.toFixed(1).replace('.0', '')}.zip`;

      triggerBlobDownload(zipBlob, zipName);
      setExportSuccessFlash(true);
      window.setTimeout(() => setExportSuccessFlash(false), 2200);
    } catch {
      setErrorMessage('ZIPファイルの作成に失敗しました。解像度を下げて再試行してください。');
    } finally {
      setIsExporting(false);
      setExportStatus(null);
    }
  }, [activePreset.height, activePreset.width, hfovDeg, inputMode, isExporting, sourceMeta?.name, supersample, yawOffsetDeg]);

  const hasSource = sourceMeta !== null && sourceUrl !== null;

  return (
    <div className="min-h-screen flex flex-col bg-[#0A0A0C] text-[#F2F2F5]">
      {/* Hidden file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Full-window drag-and-drop overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs pointer-events-none p-6">
          <div className="flex flex-col items-center gap-3 px-10 py-8 rounded-xl border-2 border-dashed border-[#E5A93C] bg-[#121216]/95 text-center">
            <Upload className="w-8 h-8 text-[#E5A93C]" />
            <p className="text-base font-semibold text-[#F2F2F5]">
              パノラマ画像をドロップして読み込み
            </p>
            <p className="text-xs text-[#9A9AA6]">
              PNG / JPG / WebP 対応（3:1 または 2:1 正距円筒図法）
            </p>
          </div>
        </div>
      )}

      {/* Clean 3-zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 flex items-center justify-between gap-8 px-4 sm:px-6 bg-[#0A0A0C]/92 backdrop-blur-md border-b border-white/[0.08]">
        {/* Zone 1: Single text wordmark */}
        <a
          href="#top"
          className="text-[15px] font-semibold tracking-tight text-[#F2F2F5] whitespace-nowrap shrink-0"
        >
          Equi4 Viewfinder
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-[#9A9AA6]">
          <a
            href="#preview-stage"
            className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0"
          >
            4方向プレビュー
          </a>
          <a
            href="#source-map"
            className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0"
          >
            入力パノラマ
          </a>
          <a
            href="#optical-specs"
            className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0"
          >
            光学仕様
          </a>
        </nav>

        {/* Zone 3: 1 primary CTA */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={!hasSource || isExporting}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#E5A93C] text-[#0A0A0C] text-[13px] font-semibold hover:bg-[#F0B84F] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A93C] transition-all whitespace-nowrap shrink-0 disabled:opacity-45 disabled:pointer-events-none"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{exportStatus || '書き出し中...'}</span>
              </>
            ) : exportSuccessFlash ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>保存しました</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>4枚を一括ZIP保存</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main workstation layout */}
      <div id="top" className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left Control Rail */}
        <aside className="w-full lg:w-[320px] xl:w-[340px] shrink-0 bg-[#0F0F13] border-b lg:border-b-0 lg:border-r border-white/[0.08] p-5 flex flex-col gap-6">
          {/* Section 1: File upload */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[12px] font-semibold text-[#D6D6DF]">入力パノラマ画像</h2>
              {sourceMeta && !sourceMeta.isSample && (
                <button
                  type="button"
                  onClick={loadCalibrationSample}
                  className="text-[11px] text-[#9A9AA6] hover:text-[#E5A93C] transition-colors whitespace-nowrap"
                >
                  サンプルに戻す
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="group w-full flex flex-col items-center justify-center gap-2 px-4 py-5 rounded-lg border border-dashed border-white/[0.16] bg-[#141419] hover:border-[#E5A93C]/65 hover:bg-[#191920] focus-visible:outline-2 focus-visible:outline-[#E5A93C] transition-colors text-center"
            >
              <ImagePlus className="w-5 h-5 text-[#9A9AA6] group-hover:text-[#E5A93C] transition-colors" />
              <span className="text-[13px] font-medium text-[#F2F2F5]">
                画像をドロップ / ファイルを選択
              </span>
              <span className="text-[11px] text-[#8E8E9B]">
                PNG · JPG · WebP（推奨 3:1）
              </span>
            </button>

            {sourceMeta && (
              <div className="flex flex-col gap-1 text-[11px] text-[#8E8E9B]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#D6D6DF] font-medium truncate" title={sourceMeta.name}>
                    {sourceMeta.name}
                  </span>
                  {sourceMeta.isSample && (
                    <span className="text-[#E5A93C] whitespace-nowrap shrink-0">校正サンプル</span>
                  )}
                </div>
                <div className="font-mono tabular-nums flex items-center gap-1.5 flex-wrap">
                  <span>
                    {sourceMeta.width} × {sourceMeta.height} px
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>比率 {sourceMeta.aspectRatio.toFixed(2)}:1</span>
                  {sourceMeta.fileSizeBytes ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatFileSize(sourceMeta.fileSizeBytes)}</span>
                    </>
                  ) : null}
                </div>
              </div>
            )}

            {/* Helpful aspect ratio mismatch hint */}
            {suggestedMode && (
              <div className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-[#E5A93C]/10 border border-[#E5A93C]/30 text-[11px] text-[#F2D18E]">
                <span>
                  画像比率が {sourceMeta?.aspectRatio.toFixed(2)}:1 です。「{suggestedMode}」モードの可能性があります。
                </span>
                <button
                  type="button"
                  onClick={() => setInputMode(suggestedMode)}
                  className="shrink-0 font-semibold underline underline-offset-2 hover:text-white whitespace-nowrap"
                >
                  {suggestedMode}へ切替
                </button>
              </div>
            )}
          </section>

          <hr className="border-white/[0.07]" />

          {/* Section 2: Input aspect ratio toggle */}
          <section className="flex flex-col gap-2.5">
            <h2 className="text-[12px] font-semibold text-[#D6D6DF]">入力形式（垂直マッピング）</h2>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#16161B] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setInputMode('3:1')}
                className={`py-2 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                  inputMode === '3:1'
                    ? 'bg-[#26262F] text-[#F2F2F5] shadow-sm'
                    : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                3:1（120°）
              </button>
              <button
                type="button"
                onClick={() => setInputMode('2:1')}
                className={`py-2 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                  inputMode === '2:1'
                    ? 'bg-[#26262F] text-[#F2F2F5] shadow-sm'
                    : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                2:1（180°）
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-[#8E8E9B]">
              {inputMode === '3:1'
                ? '水平360° / 垂直120°（緯度 -60°〜+60°）。上下各30°がカットされた3:1パノラマとして厳密に球面変換します。'
                : '水平360° / 垂直180°（緯度 -90°〜+90°）。通常の2:1全天球パノラマとしてマッピングします。'}
            </p>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Section 3: HFOV slider & real-time overlap readout */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="hfov-slider" className="text-[12px] font-semibold text-[#D6D6DF]">
                水平画角（HFOV）
              </label>
              <div className="flex items-center gap-2">
                {hfovDeg !== DEFAULT_HFOV_DEG && (
                  <button
                    type="button"
                    onClick={() => setHfovDeg(DEFAULT_HFOV_DEG)}
                    title="デフォルトの95°に戻す"
                    className="inline-flex items-center gap-1 text-[11px] text-[#8E8E9B] hover:text-[#E5A93C] transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    95°
                  </button>
                )}
                <span className="font-mono text-[14px] font-semibold text-[#E5A93C] tabular-nums">
                  {hfovDeg.toFixed(1)}°
                </span>
              </div>
            </div>

            <input
              id="hfov-slider"
              type="range"
              className="optical-slider"
              min={MIN_HFOV_DEG}
              max={MAX_HFOV_DEG}
              step={0.5}
              value={hfovDeg}
              onChange={(e) => setHfovDeg(parseFloat(e.target.value))}
            />

            <div className="flex items-center justify-between text-[10px] font-mono text-[#7D7D8A] tabular-nums -mt-1">
              <span>90°（重なり0%）</span>
              <span>95°（推奨）</span>
              <span>105°</span>
            </div>

            {/* Clean tabular optical readouts */}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2 border-t border-white/[0.06] text-[12px]">
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">垂直画角 VFOV</dt>
                <dd className="font-mono font-medium text-[#F2F2F5] tabular-nums">
                  {vfovDeg.toFixed(1)}°
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">隣接オーバーラップ</dt>
                <dd className="font-mono font-medium text-[#F2D18E] tabular-nums">
                  {overlapMetrics.overlapDeg.toFixed(1)}°（約{overlapMetrics.angularOverlapPercent.toFixed(1)}%）
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">画像端の重なり幅</dt>
                <dd className="font-mono font-medium text-[#C9C9D4] tabular-nums">
                  左右 各{overlapMetrics.projectedEdgePercent.toFixed(1)}%
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">35mm換算焦点距離</dt>
                <dd className="font-mono font-medium text-[#C9C9D4] tabular-nums">
                  {overlapMetrics.equivFocalMm.toFixed(1)} mm
                </dd>
              </div>
            </dl>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Section 4: Yaw Offset */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="yaw-slider" className="text-[12px] font-semibold text-[#D6D6DF]">
                基準方位オフセット
              </label>
              <span className="font-mono text-[13px] font-medium text-[#F2F2F5] tabular-nums">
                {yawOffsetDeg > 0 ? `+${yawOffsetDeg.toFixed(1)}°` : `${yawOffsetDeg.toFixed(1)}°`}
              </span>
            </div>

            <input
              id="yaw-slider"
              type="range"
              className="optical-slider"
              min={-180}
              max={180}
              step={0.5}
              value={yawOffsetDeg}
              onChange={(e) => setYawOffsetDeg(parseFloat(e.target.value))}
            />

            <div className="flex items-center gap-1.5">
              {[-90, 0, 90].map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() =>
                    setYawOffsetDeg(step === 0 ? 0 : normalizeYawSigned(yawOffsetDeg + step))
                  }
                  className="flex-1 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] font-mono text-[11px] text-[#C9C9D4] tabular-nums transition-colors"
                >
                  {step === 0 ? '0° リセット' : step > 0 ? `+${step}°` : `${step}°`}
                </button>
              ))}
            </div>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Section 5: Output resolution selector */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[12px] font-semibold text-[#D6D6DF]">出力解像度（4:3固定）</h2>
              <span className="font-mono text-[11px] text-[#8E8E9B] tabular-nums">PNG</span>
            </div>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#16161B] border border-white/[0.06]">
              {RESOLUTION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setResolutionId(preset.id)}
                  className={`py-2 px-1 rounded-md font-mono text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                    resolutionId === preset.id
                      ? 'bg-[#26262F] text-[#F2F2F5] shadow-sm'
                      : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                  }`}
                >
                  {preset.id.replace('x', '×')}
                </button>
              ))}
            </div>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Section 6: Overlay & rendering quality toggles */}
          <section className="flex flex-col gap-3">
            <label className="flex items-center justify-between gap-3 select-none">
              <span className="flex flex-col">
                <span className="text-[12px] font-medium text-[#E4E4EC]">
                  アライメント確認グリッド
                </span>
                <span className="text-[11px] text-[#8E8E9B]">
                  プレビュー専用（保存画像には未焼込）
                </span>
              </span>
              <input
                type="checkbox"
                checked={showGrid}
                onChange={(e) => setShowGrid(e.target.checked)}
                className="sr-only peer"
              />
              <span
                aria-hidden="true"
                className="relative w-9 h-5 rounded-full bg-white/[0.14] peer-checked:bg-[#E5A93C] transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-full after:bg-white peer-checked:after:bg-[#0A0A0C] peer-checked:after:translate-x-4 after:transition-transform"
              />
            </label>

            {renderBackend === 'webgl' && (
              <label className="flex items-center justify-between gap-3 select-none">
                <span className="flex flex-col">
                  <span className="text-[12px] font-medium text-[#E4E4EC]">
                    4× スーパーサンプリング
                  </span>
                  <span className="text-[11px] text-[#8E8E9B]">
                    細い建築線のジャギー・モアレを抑制
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={supersample}
                  onChange={(e) => setSupersample(e.target.checked)}
                  className="sr-only peer"
                />
                <span
                  aria-hidden="true"
                  className="relative w-9 h-5 rounded-full bg-white/[0.14] peer-checked:bg-[#E5A93C] transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-full after:bg-white peer-checked:after:bg-[#0A0A0C] peer-checked:after:translate-x-4 after:transition-transform"
                />
              </label>
            )}
          </section>

          <p className="mt-auto pt-2 text-[11px] leading-relaxed text-[#7D7D8A] font-mono tabular-nums">
            Pitch 0.0° / Roll 0.0° 固定
            <br />
            ±180° シームレス補間 · {renderBackend === 'webgl' ? 'WebGL GLSL' : 'Canvas 2D Bilinear'}
          </p>
        </aside>

        {/* Right Main Stage */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 flex flex-col gap-6">
          {/* Error / WebGL notice */}
          {errorMessage && (
            <div
              role="alert"
              className="flex items-center gap-2.5 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-[13px] text-red-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
              <span className="flex-1">{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-xs underline underline-offset-2 hover:text-white whitespace-nowrap"
              >
                閉じる
              </button>
            </div>
          )}

          {contextLost && (
            <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-[#E5A93C]/10 border border-[#E5A93C]/30 text-[12px] text-[#F2D18E]">
              WebGLコンテキストが一時中断されたため、Canvas 2Dバイリニア補間へ自動フォールバックしました。
            </div>
          )}

          {/* Stage toolbar (clean unboxed metadata + layout switcher) */}
          <section id="preview-stage" className="scroll-mt-20 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5 min-w-0">
                <h1 className="text-[18px] sm:text-[20px] font-semibold tracking-tight text-[#F2F2F5]">
                  4方向 透視投影プレビュー
                </h1>
                <p className="text-[12px] text-[#8E8E9B] font-mono tabular-nums flex items-center flex-wrap gap-x-2 gap-y-0.5">
                  <span>{inputMode === '3:1' ? '3:1 (120°)' : '2:1 (180°)'} → 4×4:3</span>
                  <span aria-hidden="true">·</span>
                  <span>{activePreset.label} px</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    HFOV {hfovDeg.toFixed(1)}° / VFOV {vfovDeg.toFixed(1)}°
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F2D18E]">
                    重なり {overlapMetrics.overlapDeg.toFixed(1)}°（約{overlapMetrics.angularOverlapPercent.toFixed(1)}%）
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium border transition-colors whitespace-nowrap ${
                    showGrid
                      ? 'bg-[#E5A93C]/15 text-[#F2D18E] border-[#E5A93C]/40'
                      : 'bg-[#141419] text-[#9A9AA6] border-white/[0.08] hover:text-[#F2F2F5]'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                  <span>ガイド {showGrid ? 'ON' : 'OFF'}</span>
                </button>

                <div
                  className="inline-flex items-center p-0.5 rounded-md bg-[#141419] border border-white/[0.08]"
                  role="group"
                  aria-label="表示レイアウト"
                >
                  <button
                    type="button"
                    onClick={() => setLayoutMode('grid')}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium transition-colors whitespace-nowrap ${
                      layoutMode === 'grid'
                        ? 'bg-[#26262F] text-[#F2F2F5]'
                        : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                    }`}
                  >
                    2×2
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode('strip')}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium transition-colors whitespace-nowrap ${
                      layoutMode === 'strip'
                        ? 'bg-[#26262F] text-[#F2F2F5]'
                        : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                    }`}
                  >
                    横一列
                  </button>
                </div>
              </div>
            </div>

            {/* 4-view grid or horizontal strip */}
            {isLoadingImage && !hasSource ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {CAMERA_DIRECTIONS.map((dir) => (
                  <div
                    key={dir.id}
                    className="aspect-[4/3] rounded-lg bg-[#121216] border border-white/[0.06] flex items-center justify-center text-xs text-[#7D7D8A]"
                  >
                    <Loader2 className="w-4 h-4 animate-spin mr-2" />
                    準備中...
                  </div>
                ))}
              </div>
            ) : (
              <div
                className={
                  layoutMode === 'grid'
                    ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                    : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3'
                }
              >
                {CAMERA_DIRECTIONS.map((dir) => (
                  <ViewCard
                    key={dir.id}
                    direction={dir}
                    canvasRef={canvasRefs[dir.id]}
                    yawOffsetDeg={yawOffsetDeg}
                    showGrid={showGrid}
                    overlapMetrics={overlapMetrics}
                    isExporting={isExporting}
                    isStripMode={layoutMode === 'strip'}
                    hasSource={hasSource}
                    onExpand={setExpandedDir}
                    onDownload={handleDownloadSingle}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Interactive equirectangular source panorama viewer with live frustums */}
          <div id="source-map" className="scroll-mt-20">
            <PanoramaSourceStrip
              sourceUrl={sourceUrl}
              inputMode={inputMode}
              hfovDeg={hfovDeg}
              yawOffsetDeg={yawOffsetDeg}
              onYawOffsetChange={setYawOffsetDeg}
              showFrustum={showFrustum}
              onToggleFrustum={() => setShowFrustum((v) => !v)}
            />
          </div>

          {/* Concise optical specification reference */}
          <section
            id="optical-specs"
            className="scroll-mt-20 pt-4 border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-3 gap-6 text-[12px] leading-relaxed text-[#9A9AA6]"
          >
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-[#E4E4EC]">
                01. 正確な 3:1 球面座標マッピング
              </h3>
              <p>
                3:1パノラマを経度 -180°〜+180°、緯度 -60°〜+60°（上下各30°クロップ）として厳密に逆写像します。通常の2:1として誤解釈した際に生じる縦伸びや水平の歪みを完全に排除します。
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-[#E4E4EC]">
                02. 水平線固定とオーバーラップ制御
              </h3>
              <p>
                4方向すべてで Pitch・Roll を 0.0° に固定し、天井・床・水平線の高さを厳密に揃えます。デフォルトの HFOV 95° では隣接画像と 5°（角比 約5.3% / 画像端 各8.0%）重なり、
                <span className="font-mono text-[#D6D6DF]">VFOV = 2·atan((3/4)·tan(HFOV/2))</span>
                から自動計算されます。
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-[#E4E4EC]">
                03. シームレス補間とクリーン出力
              </h3>
              <p>
                WebGLカスタムシェーダー（またはCanvas 2Dバイリニア補間）で経度 ±180° 境界をモジュロ循環サンプリングするため、黒線や欠損が生じません。確認用グリッドはプレビュー専用で、保存画像には焼き込まれません。
              </p>
            </div>
          </section>
        </main>
      </div>

      {/* High-resolution lightbox modal */}
      <LightboxModal
        direction={expandedDir}
        engine={engineRef.current}
        hfovDeg={hfovDeg}
        yawOffsetDeg={yawOffsetDeg}
        inputMode={inputMode}
        supersample={supersample && renderBackend === 'webgl'}
        showGrid={showGrid}
        overlapMetrics={overlapMetrics}
        isExporting={isExporting}
        onToggleGrid={() => setShowGrid((v) => !v)}
        onNavigate={setExpandedDir}
        onDownload={handleDownloadSingle}
        onClose={() => setExpandedDir(null)}
      />
    </div>
  );
}
