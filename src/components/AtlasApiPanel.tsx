import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  Send,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CameraShot } from '../types/panorama';
import {
  AtlasApiConfig,
  AtlasLogEntry,
  AtlasManifestOptions,
  buildAtlasManifest,
  buildAtlasTaskPayload,
  DEFAULT_ATLAS_BASE_URL,
  generateAtlasNodeScript,
} from '../utils/atlasApi';

interface AtlasApiPanelProps {
  config: AtlasApiConfig;
  onConfigChange: (next: AtlasApiConfig) => void;
  shots: CameraShot[];
  manifestOptions: AtlasManifestOptions;
  isSubmitting: boolean;
  logs: AtlasLogEntry[];
  lastResponseJson: string | null;
  includeApiFilesInZip: boolean;
  onToggleIncludeApiFilesInZip: (val: boolean) => void;
  onSubmitDirect: () => void;
  onDownloadJson: () => void;
  onDownloadScript: () => void;
}

type PreviewTab = 'payload' | 'cameras' | 'script';

export function AtlasApiPanel({
  config,
  onConfigChange,
  shots,
  manifestOptions,
  isSubmitting,
  logs,
  lastResponseJson,
  includeApiFilesInZip,
  onToggleIncludeApiFilesInZip,
  onSubmitDirect,
  onDownloadJson,
  onDownloadScript,
}: AtlasApiPanelProps) {
  const [showKey, setShowKey] = useState(false);
  const [activeTab, setActiveTab] = useState<PreviewTab>('payload');
  const [copied, setCopied] = useState(false);

  const previewText = useMemo(() => {
    if (activeTab === 'cameras') {
      return JSON.stringify(buildAtlasManifest(shots, manifestOptions), null, 2);
    }
    if (activeTab === 'script') {
      return generateAtlasNodeScript({
        baseUrl: config.baseUrl,
        taskPath: config.taskPath,
        uploadMode: config.uploadMode,
        includeExplicitPose: config.includeExplicitPose,
        canonicalizeToFirstFrame: config.canonicalizeToFirstFrame,
      });
    }
    const stubRefs = shots.map((s) => ({
      filename: s.filename,
      assetId: config.uploadMode === 'assets' ? `<ASSET_ID_${s.index}>` : undefined,
      inlineBase64: config.uploadMode === 'inline' ? '<BASE64_IMAGE_DATA>' : undefined,
      mimeType: manifestOptions.exportFormat === 'png' ? 'image/png' : manifestOptions.exportFormat === 'jpeg' ? 'image/jpeg' : 'image/webp',
    }));
    const isImages2Posed = /images2posedrgbd/i.test(config.taskPath);
    return JSON.stringify(
      buildAtlasTaskPayload(shots, manifestOptions, stubRefs, {
        includeExplicitPose: isImages2Posed ? false : config.includeExplicitPose,
        canonicalizeToFirstFrame: config.canonicalizeToFirstFrame,
      }),
      null,
      2,
    );
  }, [activeTab, config, manifestOptions, shots]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(previewText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  const update = <K extends keyof AtlasApiConfig>(key: K, value: AtlasApiConfig[K]) => {
    onConfigChange({ ...config, [key]: value });
  };

  return (
    <section
      id="atlas-api"
      className="scroll-mt-20 mt-2 bg-[#121216] border border-white/[0.08] rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.07] bg-[#141419]/60">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="text-[14px] font-semibold text-[#F2F2F5]">
            3. Atlas API 連携 &amp; 正確なカメラ配置データ（OpenGL RUB）
          </h2>
          <p className="text-[11px] text-[#8E8E9B]">
            推測ではなく、各カットの位置（position）・回転クォータニオン（XYZW）・焦点距離（fx/fy/cx/cy）を明示指定して送信・書き出しできます。
          </p>
        </div>

        <label className="inline-flex items-center gap-2 text-[12px] text-[#D6D6DF] whitespace-nowrap shrink-0 select-none">
          <input
            type="checkbox"
            checked={includeApiFilesInZip}
            onChange={(e) => onToggleIncludeApiFilesInZip(e.target.checked)}
            className="w-3.5 h-3.5 accent-[#E5A93C]"
          />
          ZIPに配置JSON &amp; 実行スクリプトを同梱
        </label>
      </div>

      {/* Honest API note */}
      <div className="flex items-start gap-2.5 px-4 py-2.5 border-b border-white/[0.06] bg-[#E5A93C]/[0.06] text-[11px] leading-relaxed text-[#EED091]">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#E5A93C]" />
        <span>
          Atlas API v2の実仕様では、<strong>Stage 1（<code className="font-mono">POST /tasks:images2PosedRGBD</code>）は <code className="font-mono">frames[].camera</code> を受け付けず深度とカメラを推定</strong>します。
          生成される <code className="font-mono">upload_to_atlas.mjs</code> は、Stage 1で深度だけ取得した後、返却された <code className="font-mono">depth</code> に <strong><code className="font-mono">cameras.json</code> の正確な位置・姿勢（RUB）を合成した <code className="font-mono">posed_frames_exact_camera.json</code></strong> を自動作成し、<code className="font-mono">WLT_RUN_SPLATS=draft</code> で Stage 2（<code className="font-mono">POST /tasks:posedImages2Splats</code>）へそのまま送信できます。
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[380px_1fr]">
        {/* Left: User-editable API & Camera Pose Form */}
        <div className="p-4 border-b xl:border-b-0 xl:border-r border-white/[0.07] flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="atlas-base-url" className="text-[11px] font-medium text-[#B4B4C0]">
              API Base URL
            </label>
            <input
              id="atlas-base-url"
              type="url"
              value={config.baseUrl}
              onChange={(e) => update('baseUrl', e.target.value)}
              placeholder={DEFAULT_ATLAS_BASE_URL}
              className="h-9 px-3 rounded-md bg-[#0C0C0F] border border-white/[0.12] font-mono text-[11px] text-[#F2F2F5] placeholder:text-[#5F5F6D] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="atlas-api-key" className="text-[11px] font-medium text-[#B4B4C0]">
              Project API Key（<code className="font-mono">WLT-Api-Key</code> ヘッダー）
            </label>
            <div className="relative">
              <input
                id="atlas-api-key"
                type={showKey ? 'text' : 'password'}
                value={config.apiKey}
                onChange={(e) => update('apiKey', e.target.value)}
                placeholder="後から入力（未入力でもJSON/スクリプトは出力可能）"
                autoComplete="off"
                className="w-full h-9 pl-3 pr-9 rounded-md bg-[#0C0C0F] border border-white/[0.12] font-mono text-[11px] text-[#F2F2F5] placeholder:text-[#5F5F6D] focus:outline-none focus:border-[#E5A93C]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'キーを隠す' : 'キーを表示'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8E8E9B] hover:text-[#F2F2F5]"
              >
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <p className="text-[10px] text-[#7D7D8A]">
              必要スコープ: <span className="font-mono">assets.create, assets.read, tasks.create, operations.read</span>（入力値はメモリ上のみ保持）
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="atlas-task-path" className="text-[11px] font-medium text-[#B4B4C0]">
              送信先エンドポイント（差し替え可能）
            </label>
            <input
              id="atlas-task-path"
              type="text"
              value={config.taskPath}
              onChange={(e) => update('taskPath', e.target.value)}
              placeholder="/tasks:images2PosedRGBD"
              className="h-9 px-3 rounded-md bg-[#0C0C0F] border border-white/[0.12] font-mono text-[11px] text-[#F2F2F5] placeholder:text-[#5F5F6D] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="atlas-cam-height" className="text-[11px] font-medium text-[#B4B4C0]">
                カメラ高さ Y (m)
              </label>
              <input
                id="atlas-cam-height"
                type="number"
                step="0.1"
                min="0"
                max="10"
                value={config.cameraHeightM}
                onChange={(e) => update('cameraHeightM', parseFloat(e.target.value) || 0)}
                className="h-8 px-2.5 rounded-md bg-[#0C0C0F] border border-white/[0.12] font-mono text-[12px] text-[#F2F2F5] tabular-nums focus:outline-none focus:border-[#E5A93C]"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="atlas-radius" className="text-[11px] font-medium text-[#B4B4C0]">
                仮想オフセット半径 (m)
              </label>
              <input
                id="atlas-radius"
                type="number"
                step="0.02"
                min="0"
                max="1"
                value={config.syntheticRadiusM}
                onChange={(e) => update('syntheticRadiusM', Math.max(0, parseFloat(e.target.value) || 0))}
                className="h-8 px-2.5 rounded-md bg-[#0C0C0F] border border-white/[0.12] font-mono text-[12px] text-[#F2F2F5] tabular-nums focus:outline-none focus:border-[#E5A93C]"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[#B4B4C0]">アップロード方式</span>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#16161B] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => update('uploadMode', 'assets')}
                className={`py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  config.uploadMode === 'assets'
                    ? 'bg-[#26262F] text-[#F2F2F5]'
                    : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                Assets API（推奨）
              </button>
              <button
                type="button"
                onClick={() => update('uploadMode', 'inline')}
                className={`py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  config.uploadMode === 'inline'
                    ? 'bg-[#26262F] text-[#F2F2F5]'
                    : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                インライン Base64
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2 text-[12px] text-[#D6D6DF]">
            <label className="inline-flex items-center gap-2 select-none">
              <input
                type="checkbox"
                checked={config.includeExplicitPose}
                onChange={(e) => update('includeExplicitPose', e.target.checked)}
                className="w-3.5 h-3.5 accent-[#E5A93C]"
              />
              <span>カメラ位置・姿勢・内部パラメータ（fx/fy/cx/cy）を明示送信</span>
            </label>
            <label className="inline-flex items-center gap-2 select-none">
              <input
                type="checkbox"
                checked={config.canonicalizeToFirstFrame}
                onChange={(e) => update('canonicalizeToFirstFrame', e.target.checked)}
                className="w-3.5 h-3.5 accent-[#E5A93C]"
              />
              <span>1枚目のフレームをワールド原点基準に正規化</span>
            </label>
          </div>

          {/* Primary API Actions */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onSubmitDirect}
              disabled={isSubmitting || shots.length === 0 || !config.apiKey.trim()}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-[#E5A93C] text-[#0A0A0C] text-[12px] font-semibold hover:bg-[#F0B84F] transition-colors disabled:opacity-40 disabled:pointer-events-none"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>送信中...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>{shots.length}枚を配置付きでAtlas APIへ送信</span>
                </>
              )}
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onDownloadJson}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.03] text-[11px] font-medium text-[#D6D6DF] hover:bg-white/[0.08] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                cameras.json
              </button>
              <button
                type="button"
                onClick={onDownloadScript}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.03] text-[11px] font-medium text-[#D6D6DF] hover:bg-white/[0.08] transition-colors whitespace-nowrap"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                upload_to_atlas.mjs
              </button>
            </div>
          </div>

          {logs.length > 0 && (
            <div className="rounded-md bg-[#09090B] border border-white/[0.08] p-2.5 max-h-36 overflow-y-auto font-mono text-[10px] leading-relaxed">
              {logs.map((entry, idx) => (
                <div
                  key={`${entry.time}-${idx}`}
                  className={
                    entry.level === 'error'
                      ? 'text-red-300'
                      : entry.level === 'success'
                        ? 'text-emerald-300'
                        : 'text-[#A6A6B2]'
                  }
                >
                  <span className="text-[#5F5F6D] mr-1.5">{entry.time}</span>
                  {entry.message}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Live Inspectable Payload / Camera Poses / Node.js Script */}
        <div className="flex flex-col min-w-0">
          <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-white/[0.06] bg-[#141419]/40">
            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#16161B] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setActiveTab('payload')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'payload' ? 'bg-[#26262F] text-[#F2F2F5]' : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                API Payload
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('cameras')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'cameras' ? 'bg-[#26262F] text-[#F2F2F5]' : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                cameras.json ({shots.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('script')}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'script' ? 'bg-[#26262F] text-[#F2F2F5]' : 'text-[#8E8E9B] hover:text-[#D6D6DF]'
                }`}
              >
                Node.js スクリプト
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium text-[#C9C9D4] hover:text-[#F2F2F5] hover:bg-white/[0.08] transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'コピー済' : 'コピー'}
            </button>
          </div>

          <pre className="p-4 bg-[#08080A] text-[11px] leading-relaxed font-mono text-[#C9D1DC] overflow-auto max-h-[380px] flex-1">
            <code>{previewText}</code>
          </pre>

          {lastResponseJson && (
            <div className="border-t border-white/[0.08] p-3 bg-[#0C0C0F]">
              <div className="text-[10px] font-mono text-emerald-400 mb-1">
                最新のAPIレスポンス:
              </div>
              <pre className="text-[10px] font-mono text-[#D6D6DF] max-h-28 overflow-auto">
                <code>{lastResponseJson}</code>
              </pre>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
