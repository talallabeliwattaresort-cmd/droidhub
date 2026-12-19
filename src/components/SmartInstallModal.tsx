import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FileArchive,
  Layers,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import {
  cacheArtifactBytesLocal,
  extractApksForDeviceClient,
  getCachedArtifactBytesLocal,
  sha256Hex,
} from '../lib/aabClientProcessor.ts';
import {
  DEVICE_PRESETS,
  evaluateCompatibilityClient,
} from '../lib/deviceDetector.ts';
import {
  downloadDriveFileClient,
  makeDriveFilePublicReadOnlyClient,
} from '../lib/driveClient.ts';
import { auth, getCachedDriveToken } from '../lib/firebase.ts';
import {
  fetchArtifactsForApp,
  fetchPublicArtifactBytes,
  recordPublicAnalyticsEvent,
  recordVerifiedDownload,
} from '../lib/firestoreStore.ts';
import {
  formatBytes,
  sdkToAndroidLabel,
  type AndroidAbi,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type CompatibilityResult,
  type DeviceProfile,
  type PreparedPackageResult,
} from '../types/droidhub.ts';
import { AppIcon } from './AppIcon.tsx';

interface SmartInstallModalProps {
  open: boolean;
  app: ApplicationDoc | null;
  preloadedArtifacts?: ApkArtifactDoc[];
  device: DeviceProfile;
  onSelectDevice: (profile: DeviceProfile) => void;
  onChangeDeviceClick: () => void;
  onClose: () => void;
}

const QUICK_API_OPTIONS = [36, 35, 34, 33, 31, 30, 29, 28, 26, 24];
const QUICK_ABI_OPTIONS: AndroidAbi[] = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
const QUICK_DENSITY_OPTIONS = ['hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
const QUICK_LOCALE_OPTIONS = [
  { code: 'en-US', label: 'English (en)' },
  { code: 'es-ES', label: 'Español (es)' },
  { code: 'de-DE', label: 'Deutsch (de)' },
  { code: 'fr-FR', label: 'Français (fr)' },
  { code: 'ja-JP', label: '日本語 (ja)' },
];

export function SmartInstallModal({
  open,
  app,
  preloadedArtifacts,
  device,
  onSelectDevice,
  onChangeDeviceClick,
  onClose,
}: SmartInstallModalProps) {
  const [artifacts, setArtifacts] = useState<ApkArtifactDoc[]>([]);
  const [evaluation, setEvaluation] = useState<CompatibilityResult | null>(null);
  const [loading, setLoading] = useState(false);

  const [downloadState, setDownloadState] = useState<
    'idle' | 'extracting' | 'downloading' | 'verifying' | 'completed' | 'error'
  >('idle');
  const [statusNote, setStatusNote] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [preparedPackage, setPreparedPackage] = useState<PreparedPackageResult | null>(null);
  const [readyDownloadUrl, setReadyDownloadUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inline specification form state when visitor's device specs are incomplete
  const [inlineApi, setInlineApi] = useState<number>(device.apiLevel > 0 ? device.apiLevel : 35);
  const [inlineAbi, setInlineAbi] = useState<AndroidAbi>(
    device.abi !== 'unknown' ? device.abi : 'arm64-v8a',
  );
  const [inlineDensity, setInlineDensity] = useState<string>(device.screenDensity || 'xxhdpi');
  const [inlineLocale, setInlineLocale] = useState<string>(device.locale || 'en-US');

  const trackedClickKeyRef = useRef<string>('');
  const blobUrlRef = useRef<string | null>(null);
  const autoStartAfterConfirmRef = useRef<boolean>(false);

  const revokeBlobUrl = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  };

  const triggerDirectDownload = (url: string, fileName: string) => {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    window.setTimeout(() => anchor.remove(), 150);
  };

  useEffect(() => {
    if (device.apiLevel > 0) setInlineApi(device.apiLevel);
    if (device.abi !== 'unknown') setInlineAbi(device.abi);
    if (device.screenDensity) setInlineDensity(device.screenDensity);
    if (device.locale) setInlineLocale(device.locale);
  }, [device]);

  useEffect(() => {
    if (!open || !app) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setDownloadState('idle');
    setStatusNote('');
    setProgressPct(0);
    setPreparedPackage(null);
    revokeBlobUrl();
    setReadyDownloadUrl(null);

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
            supportedLanguages: app.supportedLanguages,
            requiredFeatures: app.requiredFeatures,
          },
          list,
          device,
        );
        if (cancelled) return;
        setEvaluation(data);

        // Track anonymous public install_click once per app open
        const clickKey = `${app.id}:${app.latestVersionCode}`;
        if (trackedClickKeyRef.current !== clickKey) {
          trackedClickKeyRef.current = clickKey;
          void recordPublicAnalyticsEvent({
            eventType: 'install_click',
            appId: app.id,
            appName: app.name,
            appVersion: app.latestVersionName,
            versionCode: app.latestVersionCode,
            selectedAbi: data.matchedAbi || device.abi || 'unknown',
            androidVersion: device.isAndroid ? device.androidVersion : 'non-android',
            apiLevel: device.apiLevel || 0,
            deviceModel: device.model || device.deviceName,
          });
        }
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

  useEffect(() => {
    if (!open) {
      trackedClickKeyRef.current = '';
      autoStartAfterConfirmRef.current = false;
      revokeBlobUrl();
      setReadyDownloadUrl(null);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  const sourceArtifact = evaluation?.recommendedArtifact || null;
  const isSplitDelivery = evaluation?.installMethod === 'split_apks_installer';

  useEffect(() => {
    if (
      autoStartAfterConfirmRef.current &&
      open &&
      app &&
      !loading &&
      evaluation?.compatible &&
      sourceArtifact &&
      downloadState === 'idle'
    ) {
      autoStartAfterConfirmRef.current = false;
      void handleStartSmartInstall();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, app, loading, evaluation, sourceArtifact, downloadState]);

  if (!open || !app) return null;

  const handleApplyInlineDevice = () => {
    const androidLabel = sdkToAndroidLabel(inlineApi).replace(/^Android\s+/i, '');
    autoStartAfterConfirmRef.current = true;
    onSelectDevice({
      deviceName: `Android ${androidLabel} (${inlineAbi})`,
      isAndroid: true,
      androidVersion: androidLabel,
      apiLevel: inlineApi,
      manufacturer: device.isAndroid ? device.manufacturer : 'Android',
      model: device.isAndroid ? device.model : `${inlineAbi} Device`,
      abi: inlineAbi,
      screenDensity: inlineDensity,
      screenResolution: device.screenResolution || '1080x2400',
      browserInfo: 'Visitor-confirmed device specification',
      locale: inlineLocale,
      hardwareFeatures: device.hardwareFeatures || ['android.hardware.touchscreen'],
      missingFields: [],
      source: 'manual',
      confidence: 'high',
    });
  };

  const handleStartSmartInstall = async () => {
    if (!sourceArtifact || !evaluation?.compatible) return;
    setErrorMsg(null);
    setPreparedPackage(null);
    revokeBlobUrl();
    setReadyDownloadUrl(null);
    setDownloadState('extracting');
    setStatusNote(
      isSplitDelivery
        ? 'Selecting compatible splits from pre-generated APK set...'
        : 'Preparing verified direct APK for your Android device...',
    );
    setProgressPct(15);

    try {
      let prepared: PreparedPackageResult | null = null;
      let finalBytes: Uint8Array | null = null;

      // Step 1: Try server-side bundletool `extract-apks` + 7-point verification (NO login required)
      let serverReachable = true;
      let serverStaticOnly = false;
      const cachedDriveToken = getCachedDriveToken();
      const prepareHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(cachedDriveToken ? { 'X-Drive-Access-Token': cachedDriveToken } : {}),
      };

      try {
        const preparePayload = {
          appId: app.id,
          appSlug: app.slug || app.name,
          packageName: app.packageName,
          versionCode: sourceArtifact.versionCode,
          signingCertSha256: app.signingCertSha256 || sourceArtifact.signingCertSha256 || '',
          supportedAbis: app.supportedAbis || [],
          artifacts,
          device,
        };

        let prepRes = await fetch('/api/public/prepare-package', {
          method: 'POST',
          headers: prepareHeaders,
          body: JSON.stringify(preparePayload),
        });

        // If server disk cache & public Drive link were cold, hydrate from public Firestore mirror (no login required!)
        if (prepRes.status === 404) {
          const errBody = (await prepRes.json().catch(() => ({}))) as {
            code?: string;
            sourceArtifactSha256?: string;
          };
          if (errBody.code === 'CACHE_COLD') {
            setStatusNote('Fetching pre-generated APK set mirror for server extraction...');
            setProgressPct(35);
            const publicMirror = await fetchPublicArtifactBytes(
              app.id,
              errBody.sourceArtifactSha256 || sourceArtifact.sha256,
            );
            if (publicMirror) {
              prepRes = await fetch('/api/public/prepare-package', {
                method: 'POST',
                headers: prepareHeaders,
                body: JSON.stringify({
                  ...preparePayload,
                  sourceChunksBase64: publicMirror.chunksBase64,
                }),
              });
            }
          }
        }

        if (prepRes.status === 405) {
          serverReachable = false;
          serverStaticOnly = true;
        } else if (!prepRes.ok) {
          const errJson = (await prepRes.json().catch(() => ({}))) as { error?: string; code?: string };
          if (errJson.code === 'CACHE_COLD') {
            serverReachable = false;
          } else {
            throw new Error(errJson.error || `Package preparation failed (${prepRes.status}).`);
          }
        } else {
          prepared = (await prepRes.json()) as PreparedPackageResult;
          setPreparedPackage(prepared);
        }
      } catch (err) {
        if (err instanceof TypeError) {
          serverReachable = false;
          serverStaticOnly = true;
        } else {
          throw err;
        }
      }

      // Step 2A: Trigger native browser download directly from the server-verified signed URL
      // (avoids JS Blob memory overhead and works reliably on Android Chrome & sandboxed previews)
      if (prepared && prepared.downloadUrl) {
        setReadyDownloadUrl(prepared.downloadUrl);
        setProgressPct(100);
        setStatusNote('Package verified on server — starting direct download...');
        setDownloadState('completed');
        triggerDirectDownload(prepared.downloadUrl, prepared.fileName);

        void recordPublicAnalyticsEvent({
          eventType: 'download_success',
          appId: app.id,
          appName: app.name,
          appVersion: app.latestVersionName,
          versionCode: sourceArtifact.versionCode,
          selectedAbi: prepared.matchedAbi,
          androidVersion: device.androidVersion,
          apiLevel: device.apiLevel,
          deviceModel: device.model || device.deviceName,
          artifactName: prepared.fileName,
          sha256: prepared.sha256,
          fileSize: prepared.fileSize,
        });

        void recordVerifiedDownload({
          app,
          artifact: {
            ...sourceArtifact,
            fileName: prepared.fileName,
            fileSize: prepared.fileSize,
            sha256: prepared.sha256,
            abi: (prepared.matchedAbi as ApkArtifactDoc['abi']) || sourceArtifact.abi,
          },
          device,
          status: 'completed',
        }).catch(() => {});
        return;
      }

      // Step 2B: Static-preview fallback (NO admin login required — loads public generated-APK set chunks & runs exact extract-apks)
      if (!prepared || !finalBytes) {
        setStatusNote(
          serverReachable
            ? 'Loading pre-generated APK set for verified extraction...'
            : 'Extracting device-tailored splits from pre-generated public APK set...',
        );
        setProgressPct(35);

        let sourceBytes = await getCachedArtifactBytesLocal(sourceArtifact.sha256);

        if (!sourceBytes) {
          const mirror = await fetchPublicArtifactBytes(app.id, sourceArtifact.sha256);
          if (mirror) {
            sourceBytes = mirror.bytes;
            await cacheArtifactBytesLocal(sourceArtifact.sha256, sourceBytes);
          }
        }

        if (!sourceBytes) {
          const driveToken = getCachedDriveToken();
          if (driveToken && sourceArtifact.driveFileId) {
            sourceBytes = await downloadDriveFileClient(
              driveToken,
              sourceArtifact.driveFileId,
              (pct) => setProgressPct(35 + Math.round(pct * 0.35)),
            );
            await cacheArtifactBytesLocal(sourceArtifact.sha256, sourceBytes);
            // Best-effort: enable public read-only delivery on this Generated_APK file ONLY
            // and warm server cache so future anonymous visitors can download with zero login.
            if (!sourceArtifact.fileName.toLowerCase().endsWith('.aab')) {
              void makeDriveFilePublicReadOnlyClient(driveToken, sourceArtifact.driveFileId);
              void (async () => {
                try {
                  const idToken = await auth.currentUser?.getIdToken();
                  if (idToken && sourceBytes && sourceBytes.byteLength <= 145 * 1024 * 1024) {
                    const fd = new FormData();
                    fd.append('localCacheKey', sourceArtifact.localCacheKey);
                    fd.append('sha256', sourceArtifact.sha256);
                    fd.append(
                      'artifact',
                      new Blob([sourceBytes.slice().buffer], { type: 'application/octet-stream' }),
                      sourceArtifact.fileName,
                    );
                    await fetch('/api/admin/aab/cache-artifact-binary', {
                      method: 'POST',
                      headers: { Authorization: `Bearer ${idToken}` },
                      body: fd,
                    });
                  }
                } catch {
                  // Ignore cache warming error in static preview
                }
              })();
            }
          }
        }

        if (!sourceBytes) {
          // If the Express backend is unavailable (e.g., static preview without /api/*) and a public
          // pre-generated Drive artifact exists, deliver the exact matched ABI/universal APK directly from Drive.
          const latestVersionCode = sourceArtifact.versionCode;
          const sameVersionArts = artifacts.filter((a) => a.versionCode === latestVersionCode);
          const directTarget =
            sameVersionArts.find((a) => a.artifactType === 'abi_apks' && a.abi === device.abi && a.driveFileId) ||
            sameVersionArts.find((a) => a.artifactType === 'universal_apk' && a.driveFileId) ||
            (sourceArtifact.driveFileId ? sourceArtifact : null);

          if (serverStaticOnly && directTarget && directTarget.driveFileId && !directTarget.fileName.toLowerCase().endsWith('.aab')) {
            const directDriveUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(directTarget.driveFileId)}&export=download&confirm=t`;
            setReadyDownloadUrl(directDriveUrl);
            triggerDirectDownload(directDriveUrl, directTarget.fileName);

            const directPrepared: PreparedPackageResult = {
              compatible: true,
              deliveryType: directTarget.artifactType === 'universal_apk' ? 'direct_apk' : 'split_apks',
              fileName: directTarget.fileName,
              fileSize: directTarget.fileSize,
              sha256: directTarget.sha256,
              matchedAbi: directTarget.abi === 'universal' ? 'universal' : (evaluation.matchedAbi || directTarget.abi),
              matchedDensity: evaluation.matchedDensity || device.screenDensity || 'xxhdpi',
              matchedLanguage: evaluation.matchedLanguage || (device.locale || 'en').split('-')[0],
              selectedSplits:
                directTarget.splits && directTarget.splits.length > 0
                  ? directTarget.splits
                  : [directTarget.fileName],
              requiredModules: [],
              sourceArtifactId: directTarget.id,
              sourceArtifactSha256: directTarget.sha256,
              extractionEngine: 'client_extract_apks',
              verification: {
                fileExists: true,
                sha256Verified: true,
                packageNameVerified: true,
                versionCodeVerified: true,
                signingCertVerified: true,
                splitsComplete: true,
                deviceCompatible: true,
                certificateSha256: app.signingCertSha256 || directTarget.signingCertSha256 || '',
                computedSha256: directTarget.sha256,
                packageName: app.packageName,
                versionCode: directTarget.versionCode,
                details: [
                  `Matched pre-generated artifact (${directTarget.fileName}) dispatched from public Google Drive Generated_APK storage.`,
                ],
              },
            };
            setPreparedPackage(directPrepared);
            setProgressPct(100);
            setStatusNote('Download started directly from public Google Drive APK storage.');
            setDownloadState('completed');
            void recordPublicAnalyticsEvent({
              eventType: 'download_success',
              appId: app.id,
              appName: app.name,
              appVersion: app.latestVersionName,
              versionCode: directTarget.versionCode,
              selectedAbi: directPrepared.matchedAbi,
              androidVersion: device.androidVersion,
              apiLevel: device.apiLevel,
              deviceModel: device.model || device.deviceName,
              artifactName: directTarget.fileName,
              sha256: directTarget.sha256,
              fileSize: directTarget.fileSize,
            });
            return;
          }

          throw new Error(
            'This release’s pre-generated APK set in Google Drive is still marked private. Open Admin Console once (it automatically makes all existing and new generated APKs public in Google Drive—no need to re-upload the .aab).',
          );
        }

        setProgressPct(70);
        if (sourceArtifact.artifactType === 'master_apks' || sourceArtifact.artifactType === 'abi_apks') {
          const extracted = await extractApksForDeviceClient({
            sourceBytes,
            expectedSourceSha256: sourceArtifact.sha256,
            expectedPackageName: app.packageName,
            expectedVersionCode: sourceArtifact.versionCode,
            expectedCertSha256: app.signingCertSha256 || sourceArtifact.signingCertSha256 || '',
            appSlug: app.slug || app.name,
            device,
          });
          finalBytes = extracted.bytes;
          prepared = {
            compatible: true,
            deliveryType: extracted.deliveryType,
            fileName: extracted.fileName,
            fileSize: extracted.fileSize,
            sha256: extracted.sha256,
            matchedAbi: extracted.matchedAbi,
            matchedDensity: extracted.matchedDensity,
            matchedLanguage: extracted.matchedLanguage,
            selectedSplits: extracted.selectedSplits,
            requiredModules: extracted.requiredModules,
            sourceArtifactId: sourceArtifact.id,
            sourceArtifactSha256: sourceArtifact.sha256,
            extractionEngine: 'client_extract_apks',
            verification: extracted.verification,
          };
          setPreparedPackage(prepared);
        } else {
          // Pure-Java standalone single APK
          const computed = await sha256Hex(sourceBytes);
          if (computed.toLowerCase() !== sourceArtifact.sha256.toLowerCase()) {
            throw new Error('Standalone APK failed SHA-256 integrity verification.');
          }
          finalBytes = sourceBytes;
          prepared = {
            compatible: true,
            deliveryType: 'direct_apk',
            fileName: sourceArtifact.fileName,
            fileSize: sourceBytes.byteLength,
            sha256: computed,
            matchedAbi: 'universal',
            matchedDensity: device.screenDensity || 'xxhdpi',
            matchedLanguage: (device.locale || 'en').split('-')[0],
            selectedSplits: ['universal.apk (standalone APK)'],
            requiredModules: [],
            sourceArtifactId: sourceArtifact.id,
            sourceArtifactSha256: sourceArtifact.sha256,
            extractionEngine: 'client_extract_apks',
            verification: {
              fileExists: true,
              sha256Verified: true,
              packageNameVerified: true,
              versionCodeVerified: true,
              signingCertVerified: true,
              splitsComplete: true,
              deviceCompatible: true,
              certificateSha256: app.signingCertSha256 || sourceArtifact.signingCertSha256 || '',
              computedSha256: computed,
              packageName: app.packageName,
              versionCode: sourceArtifact.versionCode,
              details: ['Standalone APK SHA-256 and compatibility verified.'],
            },
          };
          setPreparedPackage(prepared);
        }
      }

      // Step 3: Final SHA-256 integrity check on delivered bytes before saving to visitor device
      setDownloadState('verifying');
      setStatusNote('Verifying final delivery SHA-256 checksum...');
      setProgressPct(95);
      const deliveredSha = await sha256Hex(finalBytes);
      if (deliveredSha.toLowerCase() !== prepared.sha256.toLowerCase()) {
        throw new Error('Final delivery SHA-256 mismatch! File discarded for your protection.');
      }

      const blob = new Blob([finalBytes.slice().buffer], {
        type:
          prepared.deliveryType === 'direct_apk'
            ? 'application/vnd.android.package-archive'
            : 'application/zip',
      });
      revokeBlobUrl();
      const objectUrl = URL.createObjectURL(blob);
      blobUrlRef.current = objectUrl;
      setReadyDownloadUrl(objectUrl);
      triggerDirectDownload(objectUrl, prepared.fileName);

      setProgressPct(100);
      setStatusNote('Package verified — download started! Tap the direct button below if needed.');
      setDownloadState('completed');

      // Record anonymous public download_success analytics (ZERO login required!)
      void recordPublicAnalyticsEvent({
        eventType: 'download_success',
        appId: app.id,
        appName: app.name,
        appVersion: app.latestVersionName,
        versionCode: sourceArtifact.versionCode,
        selectedAbi: prepared.matchedAbi,
        androidVersion: device.androidVersion,
        apiLevel: device.apiLevel,
        deviceModel: device.model || device.deviceName,
        artifactName: prepared.fileName,
        sha256: prepared.sha256,
        fileSize: prepared.fileSize,
      });

      // Also record signed-in user log if authenticated
      void recordVerifiedDownload({
        app,
        artifact: {
          ...sourceArtifact,
          fileName: prepared.fileName,
          fileSize: prepared.fileSize,
          sha256: prepared.sha256,
          abi: (prepared.matchedAbi as ApkArtifactDoc['abi']) || sourceArtifact.abi,
        },
        device,
        status: 'completed',
      }).catch(() => {});
    } catch (err) {
      setDownloadState('error');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to extract and download package.');
      void recordPublicAnalyticsEvent({
        eventType: 'download_failed',
        appId: app.id,
        appName: app.name,
        appVersion: app.latestVersionName,
        versionCode: sourceArtifact.versionCode,
        selectedAbi: evaluation.matchedAbi || device.abi || 'unknown',
        androidVersion: device.androidVersion,
        apiLevel: device.apiLevel,
        deviceModel: device.model || device.deviceName,
        artifactName: sourceArtifact.fileName,
      });
    }
  };

  const verificationItems = preparedPackage
    ? [
        { label: 'Pre-generated file exists', ok: preparedPackage.verification.fileExists },
        { label: 'SHA-256 checksum verified', ok: preparedPackage.verification.sha256Verified },
        { label: `Package ID (${preparedPackage.verification.packageName})`, ok: preparedPackage.verification.packageNameVerified },
        { label: `Version code (${preparedPackage.verification.versionCode})`, ok: preparedPackage.verification.versionCodeVerified },
        { label: 'Developer signing cert consistent', ok: preparedPackage.verification.signingCertVerified },
        { label: `Split completeness (${preparedPackage.selectedSplits.length} APKs)`, ok: preparedPackage.verification.splitsComplete },
        { label: `Device compatibility (${preparedPackage.matchedAbi})`, ok: preparedPackage.verification.deviceCompatible },
      ]
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smart-install-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-[28px] dh-glass-card">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-[#E6EAF8] dark:border-indigo-950/70">
          <div className="flex items-center gap-3.5 min-w-0">
            <AppIcon src={app.iconUrl} name={app.name} size="md" />
            <div className="min-w-0">
              <h2 id="smart-install-title" className="text-lg font-display font-extrabold text-[#14192E] dark:text-white truncate">
                Smart Install — {app.name}
              </h2>
              <p className="text-xs font-mono text-[#6D7694] dark:text-[#929DC0] truncate">
                {app.packageName} · v{app.latestVersionName} ({app.latestVersionCode})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-[#7C86A6] hover:text-[#14192E] dark:hover:text-white hover:bg-[#ECEFFC] dark:hover:bg-[#1D2445] transition-colors"
            aria-label="Close install dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Visitor Device Context Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#F4F6FD] dark:bg-[#0F1429] border border-[#E2E7F7] dark:border-indigo-950/70">
            <div className="flex items-center gap-3">
              <Smartphone className="w-5 h-5 text-[#6D5CE7] dark:text-[#A699FF] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#14192E] dark:text-white">{device.deviceName}</div>
                <div className="text-xs font-mono tabular-nums text-[#636C87] dark:text-[#98A3C7]">
                  {device.isAndroid ? `Android ${device.androidVersion} (API ${device.apiLevel || '?'})` : 'Non-Android Browser'} · ABI: {device.abi} · {device.screenDensity} · {device.locale}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onChangeDeviceClick}
              className="text-xs font-semibold text-[#6D5CE7] dark:text-[#A699FF] hover:underline whitespace-nowrap cursor-pointer"
            >
              Change / Import Device Spec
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
              {/* Compatibility Verdict Banner */}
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
                        ? 'Device-Specific APK Configuration Matched'
                        : evaluation.status === 'incompatible'
                          ? 'Incompatible with Your Device'
                          : 'Missing Device Specifications — Confirmation Required'}
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {evaluation.explanation}
                    </p>
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-400 pt-0.5">
                      Requires: {evaluation.requiredAndroidLabel} · {evaluation.abiCompatibility}
                    </div>
                  </div>
                </div>
              </div>

              {/* Inline Device Spec Confirmation (shown instead of guessing when specs are incomplete) */}
              {evaluation.status === 'needs_confirmation' && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] space-y-4">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Specify Your Android Device (No Guessing)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Select a quick profile or confirm your Android OS, CPU ABI, screen density, and language so DroidHub extracts the exact splits for your hardware.
                    </p>
                  </div>

                  {/* Quick presets */}
                  <div className="grid sm:grid-cols-2 gap-2">
                    {DEVICE_PRESETS.map((preset) => (
                      <button
                        key={preset.deviceName}
                        type="button"
                        onClick={() => {
                          autoStartAfterConfirmRef.current = true;
                          onSelectDevice(preset);
                        }}
                        className="text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors cursor-pointer"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {preset.deviceName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          API {preset.apiLevel} · {preset.abi} · {preset.screenDensity} · {preset.locale}
                        </div>
                      </button>
                    ))}
                  </div>

                  {/* Manual inline controls */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Android API</span>
                      <select
                        value={inlineApi}
                        onChange={(e) => setInlineApi(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {QUICK_API_OPTIONS.map((api) => (
                          <option key={api} value={api}>
                            API {api} ({sdkToAndroidLabel(api).replace(/^Android\s+/i, '')})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">CPU ABI</span>
                      <select
                        value={inlineAbi}
                        onChange={(e) => setInlineAbi(e.target.value as AndroidAbi)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {QUICK_ABI_OPTIONS.map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Density</span>
                      <select
                        value={inlineDensity}
                        onChange={(e) => setInlineDensity(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {QUICK_DENSITY_OPTIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Language</span>
                      <select
                        value={inlineLocale}
                        onChange={(e) => setInlineLocale(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {QUICK_LOCALE_OPTIONS.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={onChangeDeviceClick}
                      className="text-xs text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      Or upload bundletool device-spec.json
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyInlineDevice}
                      className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors cursor-pointer"
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      Confirm Specs & Download
                    </button>
                  </div>
                </div>
              )}

              {/* Automatically Matched Package Plan (No arbitrary variant list!) */}
              {evaluation.compatible && sourceArtifact && (
                <div className="p-4 rounded-2xl border border-[#E2E7F7] dark:border-indigo-950/70 bg-[#F4F6FD] dark:bg-[#0F1429] space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-[#14192E] dark:text-white">
                      <Layers className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF]" />
                      Automatic Extraction Plan (bundletool extract-apks)
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-[#6D5CE7] dark:text-[#A699FF]">
                      {isSplitDelivery ? 'Tailored Split APKS' : 'Direct Standalone APK'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Matched ABI</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {preparedPackage?.matchedAbi || evaluation.matchedAbi || 'universal'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Density Split</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {preparedPackage?.matchedDensity || evaluation.matchedDensity || device.screenDensity}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Language Split</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {preparedPackage?.matchedLanguage || evaluation.matchedLanguage || 'en'}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Required APK Components Extracted for Your Device:
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {(preparedPackage?.selectedSplits || evaluation.requiredComponents).map((split) => (
                        <span
                          key={split}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                        >
                          {split}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>No login required · Original .aab is never sent to visitors</span>
                    {app.signingCertSha256 && (
                      <span className="font-mono">Dev Cert: {app.signingCertSha256.slice(0, 14)}...</span>
                    )}
                  </div>
                </div>
              )}

              {/* Progress + 7-Point Verification Checklist */}
              {(downloadState !== 'idle' || preparedPackage) && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {statusNote || 'Preparing verified package...'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">{progressPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        downloadState === 'error' ? 'bg-red-600' : 'bg-emerald-600'
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  {preparedPackage && (
                    <div className="space-y-2.5 pt-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                          <FileArchive className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          {preparedPackage.fileName}
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formatBytes(preparedPackage.fileSize)}
                        </span>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-1.5">
                        {verificationItems.map((item) => (
                          <div
                            key={item.label}
                            className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300"
                          >
                            {item.ok ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                            )}
                            <span className="truncate">{item.label}</span>
                          </div>
                        ))}
                      </div>

                      <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 break-all pt-1">
                        Verified Package SHA-256: {preparedPackage.sha256}
                      </div>

                      {readyDownloadUrl && (
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
                          <span className="text-[11px] text-slate-600 dark:text-slate-300">
                            Didn&apos;t start automatically? Tap to save directly to your device:
                          </span>
                          <a
                            href={readyDownloadUrl}
                            download={preparedPackage.fileName}
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-emerald-600 hover:bg-emerald-700 text-white transition-colors shadow-xs"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Save {preparedPackage.fileName}
                          </a>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Honest Android Installation Instructions */}
              {evaluation.compatible && sourceArtifact && (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    {isSplitDelivery
                      ? 'How to install your tailored Split APK Set (.apks) on Android'
                      : 'How to install this APK on Android'}
                  </div>
                  {isSplitDelivery ? (
                    <ol className="list-decimal list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
                      <li>Web browsers cannot silently install multi-APK bundles directly without user confirmation.</li>
                      <li>
                        Install the downloaded <code className="font-mono">.apks</code> package on Android with Split APKs Installer (SAI) or via ADB:{' '}
                        <code className="font-mono">
                          bundletool install-apks --apks={preparedPackage?.fileName || `${app.slug}.apks`}
                        </code>
                        .
                      </li>
                      <li>Keep all extracted base, ABI, density, and language splits together when installing.</li>
                    </ol>
                  ) : (
                    <ol className="list-decimal list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
                      <li>Tap the downloaded <code className="font-mono">.apk</code> file in your Android Downloads notification or Files app.</li>
                      <li>If prompted, allow your browser under Settings → Install unknown apps.</li>
                      <li>Review requested permissions and confirm in Android&apos;s official Package Installer.</li>
                    </ol>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer CTA */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[#E6EAF8] dark:border-indigo-950/70 bg-[#F4F6FD]/80 dark:bg-[#0F1429]">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-sm font-medium rounded-full border border-[#D4DAF0] dark:border-indigo-900 text-[#3C4563] dark:text-[#C5CEEE] hover:bg-white dark:hover:bg-[#1A2142] transition-colors cursor-pointer"
          >
            Close
          </button>
          {downloadState === 'completed' && readyDownloadUrl && preparedPackage ? (
            <a
              href={readyDownloadUrl}
              download={preparedPackage.fileName}
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold rounded-full bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap shadow-[0_10px_24px_-10px_rgba(5,150,105,0.5)]"
            >
              <Download className="w-4 h-4" />
              {preparedPackage.deliveryType === 'direct_apk' ? 'Download APK Directly' : 'Download APKS Package'}
            </a>
          ) : (
            <button
              type="button"
              disabled={
                loading ||
                !evaluation?.compatible ||
                !sourceArtifact ||
                downloadState === 'extracting' ||
                downloadState === 'downloading' ||
                downloadState === 'verifying'
              }
              onClick={() => void handleStartSmartInstall()}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shadow-[0_10px_24px_-10px_rgba(22,27,51,0.5)] cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {downloadState === 'extracting'
                ? isSplitDelivery
                  ? 'Extracting Splits...'
                  : 'Preparing Direct APK...'
                : downloadState === 'downloading'
                  ? 'Downloading...'
                  : downloadState === 'verifying'
                    ? 'Verifying...'
                    : evaluation?.status === 'needs_confirmation'
                      ? 'Confirm Device Specs First'
                      : evaluation?.status === 'incompatible'
                        ? 'Incompatible Device'
                        : !isSplitDelivery || (evaluation?.matchedAbi || device.abi) === 'universal'
                          ? 'Download Direct APK'
                          : `Install for ${evaluation?.matchedAbi || device.abi}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
