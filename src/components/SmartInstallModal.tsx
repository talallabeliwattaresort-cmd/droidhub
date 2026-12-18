import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import { cacheArtifactBytesLocal, getCachedArtifactBytesLocal, sha256Hex } from '../lib/aabClientProcessor.ts';
import { evaluateCompatibilityClient } from '../lib/deviceDetector.ts';
import { downloadDriveFileClient } from '../lib/driveClient.ts';
import { getCachedDriveToken } from '../lib/firebase.ts';
import { fetchArtifactsForApp, recordVerifiedDownload } from '../lib/firestoreStore.ts';
import {
  formatBytes,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type CompatibilityResult,
  type DeviceProfile,
} from '../types/droidhub.ts';
import { AppIcon } from './AppIcon.tsx';

interface SmartInstallModalProps {
  open: boolean;
  app: ApplicationDoc | null;
  preloadedArtifacts?: ApkArtifactDoc[];
  device: DeviceProfile;
  onChangeDeviceClick: () => void;
  onClose: () => void;
}


export function SmartInstallModal({
  open,
  app,
  preloadedArtifacts,
  device,
  onChangeDeviceClick,
  onClose,
}: SmartInstallModalProps) {
  const [artifacts, setArtifacts] = useState<ApkArtifactDoc[]>([]);
  const [evaluation, setEvaluation] = useState<CompatibilityResult | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [downloadState, setDownloadState] = useState<'idle' | 'downloading' | 'verifying' | 'completed' | 'error'>('idle');
  const [progressPct, setProgressPct] = useState(0);
  const [verifiedHash, setVerifiedHash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !app) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setDownloadState('idle');
    setProgressPct(0);
    setVerifiedHash(null);

    const run = async () => {
      try {
        const list =
          preloadedArtifacts && preloadedArtifacts.length > 0
            ? preloadedArtifacts
            : await fetchArtifactsForApp(app.id);
        if (cancelled) return;
        setArtifacts(list);

        const data = evaluateCompatibilityClient(
          {
            name: app.name,
            minSdkVersion: app.minSdkVersion,
            targetSdkVersion: app.targetSdkVersion,
            supportedAbis: app.supportedAbis,
            supportedDensities: app.supportedDensities,
            requiredFeatures: app.requiredFeatures,
          },
          list,
          device,
        );
        if (cancelled) return;
        setEvaluation(data);
        setSelectedArtifactId(data.recommendedArtifact?.id || list[0]?.id || '');
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to evaluate compatibility.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [open, app, device, preloadedArtifacts]);

  if (!open || !app) return null;

  const activeArtifact =
    artifacts.find((a) => a.id === selectedArtifactId) || evaluation?.recommendedArtifact || null;

  const handleStartDownload = async () => {
    if (!activeArtifact) return;
    setErrorMsg(null);
    setDownloadState('downloading');
    setProgressPct(5);
    setVerifiedHash(null);

    try {
      let packageBytes: Uint8Array | null = null;

      // Tier 1: Local IndexedDB verified artifact cache
      const localCached = await getCachedArtifactBytesLocal(activeArtifact.sha256);
      if (localCached) {
        setProgressPct(90);
        packageBytes = localCached;
      }

      // Tier 2: Direct Google Drive API v3 binary download when authorized Drive token is active in memory
      if (!packageBytes) {
        const driveToken = getCachedDriveToken();
        if (driveToken && activeArtifact.driveFileId) {
          try {
            const driveBytes = await downloadDriveFileClient(
              driveToken,
              activeArtifact.driveFileId,
              (pct) => setProgressPct(pct),
            );
            packageBytes = driveBytes;
            await cacheArtifactBytesLocal(activeArtifact.sha256, driveBytes);
          } catch {
            // Fall through to backend stream if Drive token expired or inaccessible
          }
        }
      }

      // Tier 3: Node/Express backend signed download session (available when deployed with server.ts)
      if (!packageBytes) {
        const sessionRes = await fetch('/api/downloads/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            appId: app.id,
            appName: app.name,
            versionName: activeArtifact.versionName,
            fileName: activeArtifact.fileName,
            sha256: activeArtifact.sha256,
            fileSize: activeArtifact.fileSize,
            localCacheKey: activeArtifact.localCacheKey,
            driveFileId: activeArtifact.driveFileId,
            artifactType: activeArtifact.artifactType,
            abi: activeArtifact.abi,
          }),
        });

        if (sessionRes.status === 405 || sessionRes.status === 404) {
          throw new Error(
            'This package is stored privately in Google Drive. Sign in through the Admin Console with authorized Google Drive access to stream it directly, or deploy DroidHub with its Node backend server for public proxied downloads.',
          );
        }

        const sessionData = (await sessionRes.json().catch(() => ({}))) as {
          downloadUrl?: string;
          sha256?: string;
          fileName?: string;
          error?: string;
        };
        if (!sessionRes.ok || !sessionData.downloadUrl) {
          throw new Error(sessionData.error || 'Could not authorize download session.');
        }

        const streamRes = await fetch(sessionData.downloadUrl);
        if (!streamRes.ok) {
          const errJson = (await streamRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Download failed with status ${streamRes.status}`);
        }

        const contentLength = Number(streamRes.headers.get('Content-Length') || activeArtifact.fileSize || 0);
        const reader = streamRes.body?.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;

        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.length;
              if (contentLength > 0) {
                setProgressPct(Math.min(95, Math.round((received / contentLength) * 95)));
              }
            }
          }
          const totalBytes = chunks.reduce((sum, c) => sum + c.length, 0);
          const merged = new Uint8Array(totalBytes);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          packageBytes = merged;
        } else {
          packageBytes = new Uint8Array(await streamRes.arrayBuffer());
        }
      }

      setDownloadState('verifying');
      const computedSha = await sha256Hex(packageBytes);
      if (computedSha.toLowerCase() !== activeArtifact.sha256.toLowerCase()) {
        throw new Error('SHA-256 checksum mismatch! Download discarded to protect device integrity.');
      }
      setVerifiedHash(computedSha);
      setProgressPct(100);

      // Trigger real browser file save
      const blob = new Blob([packageBytes.slice().buffer], {
        type:
          activeArtifact.artifactType === 'universal_apk'
            ? 'application/vnd.android.package-archive'
            : 'application/zip',
      });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = activeArtifact.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);

      setDownloadState('completed');
      void recordVerifiedDownload({ app, artifact: activeArtifact, device, status: 'completed' }).catch(() => {});
    } catch (err) {
      setDownloadState('error');
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
      void recordVerifiedDownload({ app, artifact: activeArtifact, device, status: 'failed' }).catch(() => {});
    }
  };

  const isSplitPackage = activeArtifact && activeArtifact.artifactType !== 'universal_apk';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smart-install-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3.5 min-w-0">
            <AppIcon src={app.iconUrl} name={app.name} size="md" />
            <div className="min-w-0">
              <h2 id="smart-install-title" className="text-lg font-display font-bold text-slate-900 dark:text-slate-100 truncate">
                Install {app.name}
              </h2>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                {app.packageName} · v{app.latestVersionName} ({app.latestVersionCode})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Close install dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Device Context Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <Smartphone className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{device.deviceName}</div>
                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {device.isAndroid ? `Android ${device.androidVersion} (API ${device.apiLevel || '?'})` : 'Non-Android Browser'} · ABI: {device.abi} · {device.screenDensity}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onChangeDeviceClick}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
            >
              Change Device Profile
            </button>
          </div>

          {loading && (
            <div className="space-y-3 py-4">
              <div className="h-4 w-2/3 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-16 w-full bg-slate-100 dark:bg-slate-900 rounded-lg animate-pulse" />
            </div>
          )}

          {errorMsg && (
            <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5">
              <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!loading && evaluation && (
            <>
              {/* Compatibility Verdict */}
              <div
                className={`p-4 rounded-lg border ${
                  evaluation.status === 'compatible'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/80'
                    : evaluation.status === 'incompatible'
                      ? 'bg-red-50/70 dark:bg-red-950/25 border-red-200 dark:border-red-900/80'
                      : 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/80'
                }`}
              >
                <div className="flex items-start gap-3">
                  {evaluation.status === 'compatible' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : evaluation.status === 'incompatible' ? (
                    <XCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1.5">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {evaluation.status === 'compatible'
                        ? 'Verified Compatible'
                        : evaluation.status === 'incompatible'
                          ? 'Incompatible with Current Device Profile'
                          : evaluation.status === 'needs_confirmation'
                            ? 'Confirm Target Android Device'
                            : 'Compatible via Fallback Package'}
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {evaluation.explanation}
                    </p>
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-400 pt-1">
                      Requires: {evaluation.requiredAndroidLabel} · {evaluation.abiCompatibility}
                    </div>
                  </div>
                </div>
              </div>

              {/* Package Selector */}
              {artifacts.length > 0 && evaluation.compatible && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Selected Package Artifact
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {artifacts.length} variant{artifacts.length === 1 ? '' : 's'} built from AAB
                    </span>
                  </div>
                  <div className="space-y-2">
                    {artifacts.map((art) => {
                      const isSelected = activeArtifact?.id === art.id;
                      const isRecommended = evaluation.recommendedArtifact?.id === art.id;
                      return (
                        <button
                          key={art.id}
                          type="button"
                          onClick={() => setSelectedArtifactId(art.id)}
                          className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                            isSelected
                              ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileArchive className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                {art.fileName}
                              </span>
                            </div>
                            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                              {formatBytes(art.fileSize)}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                            <span>{art.artifactType === 'universal_apk' ? 'Direct Single APK' : 'Split APK Set (.apks)'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">ABI: {art.abi}</span>
                            {isRecommended && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">Recommended</span>
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Integrity & Splits Details */}
              {activeArtifact && evaluation.compatible && (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    SHA-256 Checksum & Package Components
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 break-all">
                    {activeArtifact.sha256}
                  </div>
                  {activeArtifact.splits.length > 0 && (
                    <div className="text-slate-600 dark:text-slate-400">
                      Included components: <span className="font-mono">{activeArtifact.splits.join(', ')}</span>
                    </div>
                  )}
                  <div className="text-slate-500 dark:text-slate-400">{activeArtifact.signatureStatus}</div>
                </div>
              )}

              {/* Download Progress Bar */}
              {(downloadState === 'downloading' || downloadState === 'verifying' || downloadState === 'completed') && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {downloadState === 'downloading'
                        ? 'Streaming package securely...'
                        : downloadState === 'verifying'
                          ? 'Verifying SHA-256 integrity...'
                          : 'Download complete & SHA-256 verified'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">{progressPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  {verifiedHash && (
                    <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 break-all">
                      Verified SHA-256: {verifiedHash}
                    </div>
                  )}
                </div>
              )}

              {/* Honest Android Installation Guide */}
              {activeArtifact && evaluation.compatible && (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isSplitPackage
                      ? 'How to install a Split APK Set (.apks) on Android'
                      : 'How to install this APK on Android'}
                  </h4>
                  {isSplitPackage ? (
                    <ol className="list-decimal list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
                      <li>Web browsers cannot directly install multi-APK split bundles in one tap.</li>
                      <li>
                        Open the downloaded <code className="font-mono">.apks</code> archive using an Android Split APK Installer (such as SAI) or install via ADB:{' '}
                        <code className="font-mono">bundletool install-apks --apks={activeArtifact.fileName}</code>.
                      </li>
                      <li>Never remove the base-master or ABI configuration splits from the archive before installing.</li>
                    </ol>
                  ) : (
                    <ol className="list-decimal list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
                      <li>Open the downloaded <code className="font-mono">.apk</code> file from your Android Downloads notification or Files app.</li>
                      <li>If prompted, grant your browser permission under Settings → Install unknown apps.</li>
                      <li>Review the requested permissions and tap Install in Android&apos;s official Package Installer.</li>
                    </ol>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer CTA */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors"
          >
            Close
          </button>
          <button
            type="button"
            disabled={loading || !evaluation?.compatible || !activeArtifact || downloadState === 'downloading' || downloadState === 'verifying'}
            onClick={() => void handleStartDownload()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            {downloadState === 'downloading'
              ? 'Downloading...'
              : downloadState === 'completed'
                ? 'Download Again'
                : activeArtifact
                  ? `Download ${activeArtifact.artifactType === 'universal_apk' ? 'APK' : 'APKS'} (${formatBytes(activeArtifact.fileSize)})`
                  : 'Unavailable'}
          </button>
        </div>
      </div>
    </div>
  );
}
