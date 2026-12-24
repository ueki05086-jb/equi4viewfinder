import JSZip from 'jszip';
import {
  AlertCircle,
  ArrowDown,
  Check,
  CheckCircle2,
  Download,
  Grid3X3,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AtlasApiPanel } from './components/AtlasApiPanel';
import { LightboxModal } from './components/LightboxModal';
import { PanoramaSourceStrip } from './components/PanoramaSourceStrip';
import { ViewCard } from './components/ViewCard';
import {
  buildCameraShots,
  CameraShot,
  DECOMPOSITION_PLANS,
  DecompositionPlanId,
  DEFAULT_CYLINDRICAL_VFOV_2X1,
  DEFAULT_CYLINDRICAL_VFOV_3X1,
  DEFAULT_EXPORT_FORMAT,
  DEFAULT_HFOV_DEG,
  DEFAULT_OUTPUT_ASPECT,
  DEFAULT_PLAN_ID,
  DEFAULT_PROJECTION_MODE,
  DEFAULT_RESOLUTION_ID,
  EXPORT_FORMATS,
  ExportFormat,
  getDecompositionPlan,
  getOutputAspectConfig,
  InputAspectMode,
  MAX_HFOV_DEG,
  MIN_HFOV_DEG,
  OUTPUT_ASPECT_RATIOS,
  OutputAspectRatio,
  PROJECTION_MODES,
  ProjectionMode,
  RenderBackend,
  SourcePanoramaMeta,
  TIER_COLORS,
  TIER_LABELS,
  TierId,
} from './types/panorama';
import {
  AtlasApiConfig,
  AtlasLogEntry,
  AtlasManifestOptions,
  buildAtlasManifest,
  DEFAULT_ATLAS_BASE_URL,
  generateAtlasNodeScript,
  submitToAtlasApi,
} from './utils/atlasApi';
import {
  computePlanMetrics,
  detectSuggestedInputMode,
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
  // Core Atlas multi-pitch decomposition state
  const [planId, setPlanId] = useState<DecompositionPlanId>(DEFAULT_PLAN_ID);
  const [inputMode, setInputMode] = useState<InputAspectMode>('3:1');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>(DEFAULT_PROJECTION_MODE);
  const [outputAspect, setOutputAspect] = useState<OutputAspectRatio>(DEFAULT_OUTPUT_ASPECT);
  const [resolutionId, setResolutionId] = useState<string>(DEFAULT_RESOLUTION_ID);
  const [exportFormat, setExportFormat] = useState<ExportFormat>(DEFAULT_EXPORT_FORMAT);
  const [hfovDeg, setHfovDeg] = useState<number>(DEFAULT_HFOV_DEG);
  const [cylindricalVfovDeg, setCylindricalVfovDeg] = useState<number>(DEFAULT_CYLINDRICAL_VFOV_3X1);
  const [yawOffsetDeg, setYawOffsetDeg] = useState<number>(0);

  // Quality & UI toggles
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [showFrustum, setShowFrustum] = useState<boolean>(true);
  const [supersample, setSupersample] = useState<boolean>(true);
  const [sharpenEnabled, setSharpenEnabled] = useState<boolean>(true);
  const [tierFilter, setTierFilter] = useState<TierId | 'all'>('all');
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());

  // Source image & renderer state
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceMeta, setSourceMeta] = useState<SourcePanoramaMeta | null>(null);
  const [sourceVersion, setSourceVersion] = useState<number>(0);
  const [renderBackend, setRenderBackend] = useState<RenderBackend>('webgl');
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [isLoadingImage, setIsLoadingImage] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Clear UX feedback states
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [justUpdatedToken, setJustUpdatedToken] = useState<number>(0);
  const [hoveredShotId, setHoveredShotId] = useState<string | null>(null);

  // Drag & drop UI state
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragCounterRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);

  // Export & modal state
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportSuccessFlash, setExportSuccessFlash] = useState<boolean>(false);
  const [expandedShot, setExpandedShot] = useState<CameraShot | null>(null);

  // Atlas API & explicit camera pose export state (kept strictly in memory)
  const [atlasConfig, setAtlasConfig] = useState<AtlasApiConfig>({
    baseUrl: DEFAULT_ATLAS_BASE_URL,
    apiKey: '',
    taskPath: '/tasks:images2PosedRGBD',
    uploadMode: 'assets',
    includeExplicitPose: false,
    canonicalizeToFirstFrame: false,
    syntheticRadiusM: 0,
    cameraHeightM: 1.5,
  });
  const [includeApiFilesInZip, setIncludeApiFilesInZip] = useState<boolean>(true);
  const [isSubmittingAtlas, setIsSubmittingAtlas] = useState<boolean>(false);
  const [atlasLogs, setAtlasLogs] = useState<AtlasLogEntry[]>([]);
  const [atlasLastResponseJson, setAtlasLastResponseJson] = useState<string | null>(null);

  // Refs
  const engineRef = useRef<ProjectionEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasMapRef = useRef<Record<string, HTMLCanvasElement | null>>({});

  const plan = useMemo(() => getDecompositionPlan(planId), [planId]);
  const aspectConfig = useMemo(() => getOutputAspectConfig(outputAspect), [outputAspect]);
  const activePreset = useMemo(
    () => aspectConfig.presets.find((p) => p.id === resolutionId) ?? aspectConfig.presets[1],
    [aspectConfig, resolutionId],
  );
  const activeProjInfo = useMemo(
    () => PROJECTION_MODES.find((m) => m.id === projectionMode) ?? PROJECTION_MODES[0],
    [projectionMode],
  );
  const activeFormatInfo = useMemo(
    () => EXPORT_FORMATS.find((f) => f.id === exportFormat) ?? EXPORT_FORMATS[0],
    [exportFormat],
  );

  const metrics = useMemo(
    () =>
      computePlanMetrics({
        plan,
        projectionMode,
        inputMode,
        hfovDeg,
        heightOverWidth: aspectConfig.heightOverWidth,
        cylindricalVfovDeg,
      }),
    [aspectConfig.heightOverWidth, cylindricalVfovDeg, hfovDeg, inputMode, plan, projectionMode],
  );

  const shots = useMemo(
    () => buildCameraShots(planId, metrics.safePitchDeg, exportFormat),
    [exportFormat, metrics.safePitchDeg, planId],
  );

  const includedShots = useMemo(
    () => shots.filter((s) => !excludedIds.has(s.id)),
    [excludedIds, shots],
  );

  const manifestOptions = useMemo<AtlasManifestOptions>(
    () => ({
      sourceName: sourceMeta?.name ?? 'panorama',
      inputMode,
      projectionMode,
      width: activePreset.width,
      height: activePreset.height,
      hfovDeg,
      yawOffsetDeg,
      exportFormat,
      syntheticRadiusM: atlasConfig.syntheticRadiusM,
      cameraHeightM: atlasConfig.cameraHeightM,
    }),
    [
      activePreset.height,
      activePreset.width,
      atlasConfig.cameraHeightM,
      atlasConfig.syntheticRadiusM,
      exportFormat,
      hfovDeg,
      inputMode,
      projectionMode,
      sourceMeta?.name,
      yawOffsetDeg,
    ],
  );

  const groupedTiers = useMemo(() => {
    const order: TierId[] = ['level', 'lower', 'upper'];
    return order
      .map((tier) => ({
        tier,
        info: TIER_LABELS[tier],
        items: shots.filter((s) => s.tier === tier),
      }))
      .filter((g) => g.items.length > 0);
  }, [shots]);

  const suggestedMode = useMemo(() => {
    if (!sourceMeta) return null;
    const detected = detectSuggestedInputMode(sourceMeta.width, sourceMeta.height);
    return detected && detected !== inputMode ? detected : null;
  }, [sourceMeta, inputMode]);

  const sharpenAmount = renderBackend === 'webgl' && sharpenEnabled ? 0.32 : 0;

  const handleCanvasMount = useCallback((shotId: string, el: HTMLCanvasElement | null) => {
    canvasMapRef.current[shotId] = el;
  }, []);

  const handleToggleInclude = useCallback((shotId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(shotId)) next.delete(shotId);
      else next.add(shotId);
      return next;
    });
  }, []);

  const showTransientNotice = useCallback((message: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setUploadNotice(message);
    noticeTimerRef.current = window.setTimeout(() => {
      setUploadNotice(null);
      noticeTimerRef.current = null;
    }, 5000);
  }, []);

  const handlePlanChange = useCallback((nextPlanId: DecompositionPlanId) => {
    const nextPlan = getDecompositionPlan(nextPlanId);
    setPlanId(nextPlanId);
    setProjectionMode(nextPlan.defaultProjectionMode);
    setHfovDeg(nextPlan.defaultHfovDeg);
    setExcludedIds(new Set());
    setTierFilter('all');
    setExpandedShot(null);
    setHoveredShotId(null);
  }, []);

  const handleInputModeChange = useCallback((nextMode: InputAspectMode) => {
    setInputMode(nextMode);
    if (nextMode === '3:1') {
      setCylindricalVfovDeg((v) => Math.min(120, v));
    } else {
      setCylindricalVfovDeg((v) => (v <= 120 ? DEFAULT_CYLINDRICAL_VFOV_2X1 : v));
    }
  }, []);

  const handleOutputAspectChange = useCallback((nextAspect: OutputAspectRatio) => {
    setOutputAspect(nextAspect);
    const nextConfig = getOutputAspectConfig(nextAspect);
    setResolutionId(nextConfig.defaultResolutionId);
  }, []);

  const clearPreviousObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const loadCalibrationSample = useCallback(
    (notify = false) => {
      if (!engineRef.current) return;
      setErrorMessage(null);
      setIsLoadingImage(true);
      clearPreviousObjectUrl();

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
            loadedAt: Date.now(),
          });
          setInputMode('3:1');
          setSourceVersion((v) => v + 1);
          if (notify) {
            setJustUpdatedToken((t) => t + 1);
            showTransientNotice('校正用サンプル画像に切り替え、全カットを更新しました。');
          }
        } catch {
          setErrorMessage('サンプル校正パノラマの生成に失敗しました。');
        } finally {
          setIsLoadingImage(false);
        }
      }, 10);
    },
    [clearPreviousObjectUrl, showTransientNotice],
  );

  useEffect(() => {
    const engine = new ProjectionEngine();
    engine.onContextLostChange = (lost) => {
      setContextLost(lost);
      setRenderBackend(engine.backend);
      setSourceVersion((v) => v + 1);
    };
    engineRef.current = engine;
    setRenderBackend(engine.backend);
    loadCalibrationSample(false);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      clearPreviousObjectUrl();
      engine.dispose();
      engineRef.current = null;
    };
  }, [clearPreviousObjectUrl, loadCalibrationSample]);

  // Coalesced real-time preview rendering of all active shots
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !engine.hasSource() || sourceVersion === 0) return;

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      // Adaptive preview size for ultra-smooth 16/24-shot rendering
      const previewW = shots.length >= 16 ? 384 : 520;
      const previewH = Math.round(previewW * aspectConfig.heightOverWidth);
      const useSupersample = engine.backend === 'webgl' && supersample;

      for (const shot of shots) {
        const canvas = canvasMapRef.current[shot.id];
        if (!canvas) continue;
        engine.renderToCanvas(canvas, {
          projectionMode,
          yawDeg: shot.baseYaw + yawOffsetDeg,
          pitchDeg: shot.pitchDeg,
          hfovDeg,
          cylindricalVfovDeg,
          inputMode,
          width: previewW,
          height: previewH,
          supersample: useSupersample,
          sharpen: sharpenAmount,
        });
      }
    });
  }, [
    aspectConfig.heightOverWidth,
    cylindricalVfovDeg,
    hfovDeg,
    inputMode,
    justUpdatedToken,
    projectionMode,
    sharpenAmount,
    shots,
    sourceVersion,
    supersample,
    yawOffsetDeg,
  ]);

  const handleFileSelected = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      if (!ACCEPTED_MIME_TYPES.includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        setErrorMessage('PNG / JPG / WebP 形式の画像ファイルを選択してください。');
        return;
      }

      setErrorMessage(null);
      setUploadNotice(null);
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
          loadedAt: Date.now(),
        });
        setExcludedIds(new Set());
        setSourceVersion((v) => v + 1);
        setJustUpdatedToken((t) => t + 1);
        setIsLoadingImage(false);
        showTransientNotice(
          `「${file.name}」(${img.naturalWidth}×${img.naturalHeight}) を読み込み、${shots.length}枚のカットを生成しました。`,
        );
      };

      img.onerror = () => {
        URL.revokeObjectURL(nextUrl);
        setErrorMessage('画像の読み込みに失敗しました。破損していないPNG/JPG/WebP画像をお試しください。');
        setIsLoadingImage(false);
      };

      img.src = nextUrl;
    },
    [clearPreviousObjectUrl, shots.length, showTransientNotice],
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

  const handleDownloadSingle = useCallback(
    async (shot: CameraShot) => {
      const engine = engineRef.current;
      if (!engine || !engine.hasSource() || isExporting) return;

      setIsExporting(true);
      setExportStatus(`${shot.filename} を生成中...`);
      setErrorMessage(null);

      try {
        const blob = await engine.renderToBlob(
          {
            projectionMode,
            yawDeg: shot.baseYaw + yawOffsetDeg,
            pitchDeg: shot.pitchDeg,
            hfovDeg,
            cylindricalVfovDeg,
            inputMode,
            width: activePreset.width,
            height: activePreset.height,
            supersample: engine.backend === 'webgl' && supersample,
            sharpen: sharpenAmount,
          },
          exportFormat,
        );
        triggerBlobDownload(blob, shot.filename);
        setExportSuccessFlash(true);
        window.setTimeout(() => setExportSuccessFlash(false), 1800);
      } catch {
        setErrorMessage(`${shot.filename} の書き出しに失敗しました。`);
      } finally {
        setIsExporting(false);
        setExportStatus(null);
      }
    },
    [
      activePreset.height,
      activePreset.width,
      cylindricalVfovDeg,
      exportFormat,
      hfovDeg,
      inputMode,
      isExporting,
      projectionMode,
      sharpenAmount,
      supersample,
      yawOffsetDeg,
    ],
  );

  const handleDownloadZip = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !engine.hasSource() || isExporting || includedShots.length === 0) return;

    setIsExporting(true);
    setErrorMessage(null);

    try {
      const zip = new JSZip();
      for (let i = 0; i < includedShots.length; i++) {
        const shot = includedShots[i];
        setExportStatus(`${i + 1} / ${includedShots.length} 変換中...`);
        await new Promise((r) => window.setTimeout(r, 8));
        const blob = await engine.renderToBlob(
          {
            projectionMode,
            yawDeg: shot.baseYaw + yawOffsetDeg,
            pitchDeg: shot.pitchDeg,
            hfovDeg,
            cylindricalVfovDeg,
            inputMode,
            width: activePreset.width,
            height: activePreset.height,
            supersample: engine.backend === 'webgl' && supersample,
            sharpen: sharpenAmount,
          },
          exportFormat,
        );
        zip.file(shot.filename, blob);
      }

      if (includeApiFilesInZip) {
        const manifest = buildAtlasManifest(includedShots, manifestOptions);
        zip.file('cameras.json', JSON.stringify(manifest, null, 2));
        zip.file(
          'upload_to_atlas.mjs',
          generateAtlasNodeScript({
            baseUrl: atlasConfig.baseUrl,
            taskPath: atlasConfig.taskPath,
            uploadMode: atlasConfig.uploadMode,
            includeExplicitPose: atlasConfig.includeExplicitPose,
            canonicalizeToFirstFrame: atlasConfig.canonicalizeToFirstFrame,
          }),
        );
      }

      setExportStatus('ZIPアーカイブを作成中...');
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const baseName = (sourceMeta?.name ?? 'panorama')
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w\-一-龥ぁ-んァ-ヶ]/g, '_')
        .slice(0, 36);
      const ratioSlug = outputAspect.replace(':', 'x');
      const zipName = `${baseName}_${includedShots.length}shots_${planId}_${ratioSlug}_${activePreset.width}x${activePreset.height}.${exportFormat}.zip`;

      triggerBlobDownload(zipBlob, zipName);
      setExportSuccessFlash(true);
      window.setTimeout(() => setExportSuccessFlash(false), 2200);
    } catch {
      setErrorMessage('ZIPファイルの作成に失敗しました。解像度を下げて再試行してください。');
    } finally {
      setIsExporting(false);
      setExportStatus(null);
    }
  }, [
    activePreset.height,
    activePreset.width,
    atlasConfig.baseUrl,
    atlasConfig.canonicalizeToFirstFrame,
    atlasConfig.includeExplicitPose,
    atlasConfig.taskPath,
    atlasConfig.uploadMode,
    cylindricalVfovDeg,
    exportFormat,
    hfovDeg,
    includeApiFilesInZip,
    includedShots,
    inputMode,
    isExporting,
    manifestOptions,
    outputAspect,
    planId,
    projectionMode,
    sharpenAmount,
    sourceMeta?.name,
    supersample,
    yawOffsetDeg,
  ]);

  const handleDownloadJson = useCallback(() => {
    const manifest = buildAtlasManifest(includedShots, manifestOptions);
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, 'cameras.json');
  }, [includedShots, manifestOptions]);

  const handleDownloadScript = useCallback(() => {
    const script = generateAtlasNodeScript({
      baseUrl: atlasConfig.baseUrl,
      taskPath: atlasConfig.taskPath,
      uploadMode: atlasConfig.uploadMode,
      includeExplicitPose: atlasConfig.includeExplicitPose,
      canonicalizeToFirstFrame: atlasConfig.canonicalizeToFirstFrame,
    });
    const blob = new Blob([script], { type: 'text/javascript' });
    triggerBlobDownload(blob, 'upload_to_atlas.mjs');
  }, [
    atlasConfig.baseUrl,
    atlasConfig.canonicalizeToFirstFrame,
    atlasConfig.includeExplicitPose,
    atlasConfig.taskPath,
    atlasConfig.uploadMode,
  ]);

  const handleSubmitAtlasDirect = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !engine.hasSource() || isSubmittingAtlas || isExporting || includedShots.length === 0) {
      return;
    }

    setIsSubmittingAtlas(true);
    setAtlasLogs([]);
    setAtlasLastResponseJson(null);
    setErrorMessage(null);

    const pushLog = (entry: AtlasLogEntry) => {
      setAtlasLogs((prev) => [...prev, entry]);
    };

    try {
      pushLog({
        time: new Date().toLocaleTimeString('ja-JP', { hour12: false }),
        level: 'info',
        message: `${includedShots.length}枚の画像をレンダリング中 (${activePreset.width}×${activePreset.height} ${exportFormat.toUpperCase()})...`,
      });

      const blobs: Blob[] = [];
      for (let i = 0; i < includedShots.length; i++) {
        const shot = includedShots[i];
        await new Promise((r) => window.setTimeout(r, 4));
        const blob = await engine.renderToBlob(
          {
            projectionMode,
            yawDeg: shot.baseYaw + yawOffsetDeg,
            pitchDeg: shot.pitchDeg,
            hfovDeg,
            cylindricalVfovDeg,
            inputMode,
            width: activePreset.width,
            height: activePreset.height,
            supersample: engine.backend === 'webgl' && supersample,
            sharpen: sharpenAmount,
          },
          exportFormat,
        );
        blobs.push(blob);
      }

      const { response } = await submitToAtlasApi({
        config: atlasConfig,
        shots: includedShots,
        blobs,
        manifestOptions,
        onLog: pushLog,
      });

      setAtlasLastResponseJson(JSON.stringify(response, null, 2));
      showTransientNotice('Atlas APIへの送信が完了しました。レスポンスを確認してください。');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Atlas APIへの送信に失敗しました。';
      setErrorMessage(msg);
    } finally {
      setIsSubmittingAtlas(false);
    }
  }, [
    activePreset.height,
    activePreset.width,
    atlasConfig,
    cylindricalVfovDeg,
    exportFormat,
    hfovDeg,
    includedShots,
    inputMode,
    isExporting,
    isSubmittingAtlas,
    manifestOptions,
    projectionMode,
    sharpenAmount,
    showTransientNotice,
    supersample,
    yawOffsetDeg,
  ]);

  const hasSource = sourceMeta !== null && sourceUrl !== null;
  const maxCylVfov = inputMode === '3:1' ? 120 : 170;

  return (
    <div className="min-h-screen flex flex-col bg-[#0A0A0C] text-[#F2F2F5]">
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
        <a
          href="#top"
          className="text-[15px] font-semibold tracking-tight text-[#F2F2F5] whitespace-nowrap shrink-0"
        >
          Equi4 Viewfinder
        </a>

        <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-[#9A9AA6]">
          <a href="#source-map" className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0">
            入力パノラマ
          </a>
          <a href="#preview-stage" className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0">
            分解カット（{includedShots.length}/{shots.length}）
          </a>
          <a href="#atlas-api" className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0">
            API連携
          </a>
          <a href="#optical-specs" className="hover:text-[#F2F2F5] transition-colors whitespace-nowrap shrink-0">
            分解設計
          </a>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={!hasSource || isExporting || includedShots.length === 0}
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
                <span>{includedShots.length}枚をZIP保存</span>
              </>
            )}
          </button>
        </div>
      </header>

      <div id="top" className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left Control Rail */}
        <aside className="w-full lg:w-[304px] xl:w-[316px] shrink-0 bg-[#0F0F13] border-b lg:border-b-0 lg:border-r border-white/[0.08] p-4 sm:p-5 flex flex-col gap-5">
          {/* Decomposition Plan */}
          <section className="flex flex-col gap-2">
            <h2 className="text-[12px] font-semibold text-[#D6D6DF]">Atlas 分解プラン</h2>
            <div className="flex flex-col gap-1.5">
              {DECOMPOSITION_PLANS.map((item) => {
                const active = item.id === planId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handlePlanChange(item.id)}
                    className={`flex flex-col items-start px-3 py-2 rounded-md border text-left transition-colors ${
                      active
                        ? 'bg-[#E5A93C]/12 border-[#E5A93C]/45 text-[#F2F2F5]'
                        : 'bg-[#16161B] border-white/[0.06] text-[#C9C9D4] hover:border-white/[0.16]'
                    }`}
                  >
                    <span className="text-[12px] font-semibold leading-tight">{item.label}</span>
                    <span className="text-[10px] text-[#8E8E9B] mt-0.5 leading-snug">
                      {item.summary}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Projection mode */}
          <section className="flex flex-col gap-2">
            <h2 className="text-[12px] font-semibold text-[#D6D6DF]">投影方式</h2>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#16161B] border border-white/[0.06]">
              {PROJECTION_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setProjectionMode(m.id)}
                  className={`py-1.5 px-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    projectionMode === m.id
                      ? 'bg-[#26262F] text-[#F2F2F5] shadow-sm'
                      : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-[#8E8E9B]">
              {activeProjInfo.description}
            </p>
          </section>

          <hr className="border-white/[0.07]" />

          {/* HFOV + Coverage Readouts */}
          <section className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="hfov-slider" className="text-[12px] font-semibold text-[#D6D6DF]">
                  水平画角（HFOV）
                </label>
                <span className="font-mono text-[14px] font-semibold text-[#E5A93C] tabular-nums">
                  {hfovDeg.toFixed(0)}°
                </span>
              </div>
              <input
                id="hfov-slider"
                type="range"
                className="optical-slider"
                min={MIN_HFOV_DEG}
                max={MAX_HFOV_DEG}
                step={1}
                value={hfovDeg}
                onChange={(e) => setHfovDeg(parseFloat(e.target.value))}
              />
              <div className="flex items-center justify-between text-[10px] font-mono text-[#7D7D8A] tabular-nums -mt-1">
                <span>70°（低歪み）</span>
                <span>92°（推奨）</span>
                <span>130°</span>
              </div>
            </div>

            {projectionMode === 'cylindrical' && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="vfov-slider" className="text-[12px] font-semibold text-[#D6D6DF]">
                    円筒 垂直画角
                  </label>
                  <span className="font-mono text-[13px] font-semibold text-[#F2F2F5] tabular-nums">
                    {cylindricalVfovDeg.toFixed(0)}°
                  </span>
                </div>
                <input
                  id="vfov-slider"
                  type="range"
                  className="optical-slider"
                  min={60}
                  max={maxCylVfov}
                  step={1}
                  value={cylindricalVfovDeg}
                  onChange={(e) => setCylindricalVfovDeg(parseFloat(e.target.value))}
                />
              </div>
            )}

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 pt-2 border-t border-white/[0.06] text-[12px]">
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">水平重複（中段）</dt>
                <dd className="font-mono font-medium text-[#F2D18E] tabular-nums">
                  {metrics.horizOverlapPct.toFixed(0)}%（{metrics.horizOverlapDeg.toFixed(0)}°）
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">垂直重複（段間）</dt>
                <dd className="font-mono font-medium text-[#7CA6D6] tabular-nums">
                  {plan.lowerCount > 0 || plan.upperCount > 0
                    ? `${metrics.verticalOverlapPct.toFixed(0)}%`
                    : '—'}
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">全体上下カバー</dt>
                <dd className="font-mono font-medium text-emerald-300 tabular-nums">
                  {metrics.totalVerticalCoverPct.toFixed(0)}%（±{metrics.totalMaxLatDeg.toFixed(0)}°）
                </dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-[11px] text-[#8E8E9B]">上下段 Pitch</dt>
                <dd className="font-mono font-medium text-[#C9C9D4] tabular-nums">
                  {plan.lowerCount > 0 || plan.upperCount > 0
                    ? `±${metrics.safePitchDeg.toFixed(1)}°（自動）`
                    : '0.0° 固定'}
                </dd>
              </div>
            </dl>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Input / Output Aspect / Format / Resolution */}
          <section className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#9A9AA6]">入力形式</span>
                <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-[#16161B] border border-white/[0.06]">
                  {(['3:1', '2:1'] as InputAspectMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleInputModeChange(mode)}
                      className={`py-1 rounded font-mono text-[11px] font-medium transition-colors ${
                        inputMode === mode ? 'bg-[#26262F] text-[#F2F2F5]' : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#9A9AA6]">出力比率</span>
                <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-[#16161B] border border-white/[0.06]">
                  {OUTPUT_ASPECT_RATIOS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleOutputAspectChange(opt.id)}
                      className={`py-1 rounded font-mono text-[11px] font-medium transition-colors ${
                        outputAspect === opt.id ? 'bg-[#26262F] text-[#F2F2F5]' : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#9A9AA6]">出力形式（4MB以下推奨）</span>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#16161B] border border-white/[0.06]">
                {EXPORT_FORMATS.map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setExportFormat(fmt.id)}
                    className={`py-1 rounded font-mono text-[11px] font-medium transition-colors ${
                      exportFormat === fmt.id ? 'bg-[#26262F] text-[#F2F2F5]' : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-[#7D7D8A]">{activeFormatInfo.note}</p>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#9A9AA6]">解像度</span>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#16161B] border border-white/[0.06]">
                {aspectConfig.presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setResolutionId(preset.id)}
                    className={`py-1.5 px-1 rounded-md font-mono text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                      resolutionId === preset.id
                        ? 'bg-[#26262F] text-[#F2F2F5] shadow-sm'
                        : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                    }`}
                  >
                    {preset.id.replace('x', '×')}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Yaw offset */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="yaw-slider" className="text-[12px] font-semibold text-[#D6D6DF]">
                基準方位オフセット
              </label>
              <span className="font-mono text-[12px] font-medium text-[#F2F2F5] tabular-nums">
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
                  className="flex-1 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] font-mono text-[11px] text-[#C9C9D4] tabular-nums transition-colors"
                >
                  {step === 0 ? '0°' : step > 0 ? `+${step}°` : `${step}°`}
                </button>
              ))}
            </div>
          </section>

          <hr className="border-white/[0.07]" />

          {/* Quality toggles */}
          <section className="flex flex-col gap-2.5">
            {renderBackend === 'webgl' && (
              <>
                <label className="flex items-center justify-between gap-3 select-none">
                  <span className="text-[12px] font-medium text-[#E4E4EC]">
                    シャープネス補正（軽微）
                  </span>
                  <input
                    type="checkbox"
                    checked={sharpenEnabled}
                    onChange={(e) => setSharpenEnabled(e.target.checked)}
                    className="sr-only peer"
                  />
                  <span
                    aria-hidden="true"
                    className="relative w-9 h-5 rounded-full bg-white/[0.14] peer-checked:bg-[#E5A93C] transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-full after:bg-white peer-checked:after:bg-[#0A0A0C] peer-checked:after:translate-x-4 after:transition-transform"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 select-none">
                  <span className="text-[12px] font-medium text-[#E4E4EC]">
                    4× スーパーサンプリング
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
              </>
            )}

            <label className="flex items-center justify-between gap-3 select-none">
              <span className="text-[12px] font-medium text-[#E4E4EC]">
                アライメントガイド（未焼込）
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
          </section>

          <p className="mt-auto pt-1 text-[10px] leading-relaxed text-[#7D7D8A] font-mono tabular-nums">
            Roll 0.0° 固定 · 35mm換算 約{metrics.equivFocalMm.toFixed(0)}mm · {renderBackend === 'webgl' ? 'WebGL GLSL' : 'Canvas 2D'}
          </p>
        </aside>

        {/* Right Main Stage */}
        <main className="flex-1 min-w-0 p-4 sm:p-5 flex flex-col gap-5">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-[13px] text-red-200 animate-toast-enter"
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

          {uploadNotice && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[13px] text-emerald-200 animate-toast-enter"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span className="flex-1">{uploadNotice}</span>
              <button
                type="button"
                onClick={() => setUploadNotice(null)}
                aria-label="通知を閉じる"
                className="text-emerald-300/80 hover:text-white p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {contextLost && (
            <div className="flex items-center gap-2.5 px-4 py-2 rounded-lg bg-[#E5A93C]/10 border border-[#E5A93C]/30 text-[12px] text-[#F2D18E]">
              WebGLコンテキストが一時中断されたため、Canvas 2Dバイリニア補間へ自動フォールバックしました。
            </div>
          )}

          {/* STEP 1: Input Panorama & Tiered Frustum Map */}
          <PanoramaSourceStrip
            sourceUrl={sourceUrl}
            sourceMeta={sourceMeta}
            shots={shots}
            excludedIds={excludedIds}
            projectionMode={projectionMode}
            inputMode={inputMode}
            heightOverWidth={aspectConfig.heightOverWidth}
            hfovDeg={hfovDeg}
            cylindricalVfovDeg={cylindricalVfovDeg}
            yawOffsetDeg={yawOffsetDeg}
            onYawOffsetChange={setYawOffsetDeg}
            showFrustum={showFrustum}
            onToggleFrustum={() => setShowFrustum((v) => !v)}
            tierFilter={tierFilter}
            onTierFilterChange={setTierFilter}
            hoveredShotId={hoveredShotId}
            onRequestUpload={() => fileInputRef.current?.click()}
            onLoadSample={() => loadCalibrationSample(true)}
            suggestedMode={suggestedMode}
            onApplySuggestedMode={handleInputModeChange}
            isLoadingImage={isLoadingImage}
          />

          {/* STEP 2: Grouped Multi-Pitch Output Stage */}
          <section id="preview-stage" className="scroll-mt-20 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#E5A93C]/15 text-[#E5A93C] shrink-0">
                  <ArrowDown className="w-3 h-3" />
                </span>
                <h1 className="text-[14px] font-semibold text-[#F2F2F5] whitespace-nowrap">
                  2. 分解されたカット（出力対象 {includedShots.length} / {shots.length} 枚）
                </h1>
                <span className="text-[12px] text-[#8E8E9B] font-mono tabular-nums flex items-center flex-wrap gap-x-2">
                  <span>{activeProjInfo.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {outputAspect} {activeFormatInfo.label}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F2D18E]">
                    水平重複 {metrics.horizOverlapPct.toFixed(0)}%
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-300">
                    上下カバー {metrics.totalVerticalCoverPct.toFixed(0)}%
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {excludedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setExcludedIds(new Set())}
                    className="h-8 px-2.5 rounded-md text-[12px] font-medium text-[#E5A93C] border border-[#E5A93C]/35 bg-[#E5A93C]/10 hover:bg-[#E5A93C]/20 transition-colors whitespace-nowrap"
                  >
                    除外を解除 ({excludedIds.size})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium border transition-colors whitespace-nowrap ${
                    showGrid
                      ? 'bg-[#E5A93C]/15 text-[#F2D18E] border-[#E5A93C]/35'
                      : 'bg-[#141419] text-[#9A9AA6] border-white/[0.08] hover:text-[#F2F2F5]'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                  <span>ガイド {showGrid ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            </div>

            {isLoadingImage && !hasSource ? (
              <div className="aspect-[4/1] rounded-lg bg-[#121216] border border-white/[0.06] flex items-center justify-center text-xs text-[#7D7D8A]">
                <Loader2 className="w-4 h-4 animate-spin mr-2" />
                準備中...
              </div>
            ) : (
              <div key={`tiers-${justUpdatedToken}-${planId}`} className="flex flex-col gap-6">
                {groupedTiers.map(({ tier, info, items }) => {
                  const pitchLabel =
                    tier === 'level'
                      ? '0.0°'
                      : tier === 'lower'
                        ? `-${metrics.safePitchDeg.toFixed(1)}°`
                        : `+${metrics.safePitchDeg.toFixed(1)}°`;
                  return (
                    <div key={tier} className="flex flex-col gap-2.5">
                      <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-white/[0.06]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="inline-block w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: TIER_COLORS[tier] }}
                          />
                          <h2 className="text-[13px] font-semibold text-[#E4E4EC] whitespace-nowrap">
                            {info.title}
                          </h2>
                          <span className="font-mono text-[11px] text-[#9A9AA6] tabular-nums whitespace-nowrap">
                            Pitch {pitchLabel} · {items.length}枚
                          </span>
                          <span className="hidden sm:inline text-[11px] text-[#7D7D8A] truncate">
                            {info.subtitle}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-4 gap-3">
                        {items.map((shot) => (
                          <ViewCard
                            key={shot.id}
                            shot={shot}
                            onCanvasMount={handleCanvasMount}
                            outputAspect={outputAspect}
                            yawOffsetDeg={yawOffsetDeg}
                            showGrid={showGrid}
                            metrics={metrics}
                            isExporting={isExporting}
                            hasSource={hasSource}
                            isIncluded={!excludedIds.has(shot.id)}
                            isHighlighted={hoveredShotId === shot.id}
                            isDimmed={hoveredShotId !== null && hoveredShotId !== shot.id}
                            justUpdated={justUpdatedToken > 0}
                            onToggleInclude={handleToggleInclude}
                            onHoverChange={setHoveredShotId}
                            onExpand={setExpandedShot}
                            onDownload={handleDownloadSingle}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] text-[#7D7D8A]">
              鏡の映り込みや白飛びした窓が写っているカットは、カード左上のチェックを外すとZIP出力から除外できます。
            </p>
          </section>

          {/* STEP 3: Atlas API Integration & Explicit Camera Pose Export */}
          <AtlasApiPanel
            config={atlasConfig}
            onConfigChange={setAtlasConfig}
            shots={includedShots}
            manifestOptions={manifestOptions}
            isSubmitting={isSubmittingAtlas}
            logs={atlasLogs}
            lastResponseJson={atlasLastResponseJson}
            includeApiFilesInZip={includeApiFilesInZip}
            onToggleIncludeApiFilesInZip={setIncludeApiFilesInZip}
            onSubmitDirect={handleSubmitAtlasDirect}
            onDownloadJson={handleDownloadJson}
            onDownloadScript={handleDownloadScript}
          />

          {/* Concise design notes */}
          <section
            id="optical-specs"
            className="scroll-mt-20 mt-4 pt-5 border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-3 gap-6 text-[12px] leading-relaxed text-[#9A9AA6]"
          >
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-[#E4E4EC]">
                01. 歪みのない多段・千鳥配置
              </h3>
              <p>
                Atlasは標準的なピンホール透視投影を前提としているため、単一の円筒歪み画像ではなく、歪みゼロの「透視投影」で水平環＋上下段（千鳥45°オフセット）へ分解することでマッチング精度を最大化します。
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-[#E4E4EC]">
                02. 境界の黒帯ゼロ自動 Pitch
              </h3>
              <p>
                入力形式（3:1 ±60° / 2:1 ±90°）と出力比率・HFOVから、上下段の最適Pitch角（例: 3:1・4:3・HFOV92°なら約±22°）を自動計算し、引き伸ばしや欠損なしで床・天井の端まで収めます。
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-[#E4E4EC]">
                03. 4MB以下・シャープさ重視
              </h3>
              <p>
                WebP（90%）/ JPG（92%）出力により1枚あたりの容量を抑えつつ、軽微なアンシャープマスク補正で特徴点のエッジをくっきり保ちます。
              </p>
            </div>
          </section>
        </main>
      </div>

      <LightboxModal
        shot={expandedShot}
        shots={shots}
        engine={engineRef.current}
        projectionMode={projectionMode}
        outputAspect={outputAspect}
        exportFormat={exportFormat}
        hfovDeg={hfovDeg}
        cylindricalVfovDeg={cylindricalVfovDeg}
        yawOffsetDeg={yawOffsetDeg}
        inputMode={inputMode}
        supersample={supersample && renderBackend === 'webgl'}
        sharpen={sharpenAmount}
        showGrid={showGrid}
        metrics={metrics}
        isIncluded={expandedShot ? !excludedIds.has(expandedShot.id) : true}
        isExporting={isExporting}
        onToggleInclude={handleToggleInclude}
        onToggleGrid={() => setShowGrid((v) => !v)}
        onNavigate={setExpandedShot}
        onDownload={handleDownloadSingle}
        onClose={() => setExpandedShot(null)}
      />
    </div>
  );
}
