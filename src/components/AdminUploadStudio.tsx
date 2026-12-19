import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  FileArchive,
  FlaskConical,
  Loader2,
  PackageCheck,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  analyzeAabBytesClient,
  cacheArtifactBytesLocal,
  createSampleAabFileClient,
  generateArtifactsFromAabClient,
} from '../lib/aabClientProcessor.ts';
import {
  ensureNestedDriveFolderPathClient,
  makeDriveFilePublicReadOnlyClient,
  makeDriveFilePublicReadOnlyDetailedClient,
  uploadFileToDriveClient,
} from '../lib/driveClient.ts';
import { auth } from '../lib/firebase.ts';
import { recordFailedAabUpload, saveProcessedReleaseToFirestore } from '../lib/firestoreStore.ts';
import {
  formatBytes,
  sdkToAndroidLabel,
  type AabAnalysisResult,
  type ApplicationDoc,
  type CategoryDoc,
  type GeneratedArtifactSummary,
  type PlatformSettingsDoc,
} from '../types/droidhub.ts';
import { AppIcon, PRESET_APP_ICONS } from './AppIcon.tsx';

interface AdminUploadStudioProps {
  apps: ApplicationDoc[];
  categories: CategoryDoc[];
  driveSettings: PlatformSettingsDoc | null;
  driveAccessToken: string;
  onRequireDriveSetup: () => void;
  onReleaseSaved: () => Promise<void>;
}

interface ProcessedPayload {
  analysis: AabAnalysisResult;
  originalAab: {
    driveFileId: string;
    drivePath: string;
    fileName: string;
    fileSize: number;
    sha256: string;
    sha256Verified: boolean;
  };
  artifacts: GeneratedArtifactSummary[];
  artifactBlobs: Map<string, Uint8Array>;
}

const SAMPLE_PRESETS = [
  {
    id: 'sentinel',
    name: 'Sentinel Shield',
    developer: 'Sentinel Labs',
    categoryId: 'tools',
    iconUrl: PRESET_APP_ICONS[0].url,
    shortDescription: 'Encrypted WireGuard DNS tunnel and real-time tracker shield for Android.',
    description:
      'Sentinel Shield protects Android network traffic using kernel-efficient WireGuard tunneling, local DNS filtering, and per-app split routing with zero telemetry logging.',
    releaseNotes: 'Added Android 15 foreground service optimizations and reduced ARM64 memory overhead by 18%.',
  },
  {
    id: 'lumen',
    name: 'Lumen Pro RAW',
    developer: 'Lumen Optics',
    categoryId: 'photography',
    iconUrl: PRESET_APP_ICONS[1].url,
    shortDescription: '16-bit DNG manual camera with focus peaking, zebra exposure, and LUT previews.',
    description:
      'Lumen Pro RAW unlocks manual shutter speed, ISO, focus peaking, and 16-bit RAW DNG capture across supported Camera2 API Android flagship sensors.',
    releaseNotes: 'Introduced custom 3D LUT monitoring and improved multi-frame noise reduction on arm64-v8a.',
  },
  {
    id: 'drift',
    name: 'Drift Workspace',
    developer: 'Drift Collective',
    categoryId: 'productivity',
    iconUrl: PRESET_APP_ICONS[2].url,
    shortDescription: 'Offline-first markdown notes, encrypted local vaults, and rapid daily planning.',
    description:
      'Drift Workspace keeps your markdown notes, technical specs, and checklists fast and offline-ready with biometric vault locking and clean typography.',
    releaseNotes: 'Added biometric unlock support and improved split-screen tablet navigation.',
  },
  {
    id: 'vanguard',
    name: 'Vanguard Citadel',
    developer: 'Ironspire Interactive',
    categoryId: 'games',
    iconUrl: PRESET_APP_ICONS[3].url,
    shortDescription: 'Tactical Vulkan-powered tower defense and citadel strategy campaign.',
    description:
      'Command modular obsidian bastions across 40 handcrafted alpine strongholds. Built natively for Vulkan graphics with 120Hz frame pacing on modern Android hardware.',
    releaseNotes: 'Chapter IV Obsidian Ridge campaign, Vulkan shader cache improvements, and x86_64 tablet support.',
  },
];

export function AdminUploadStudio({
  apps,
  categories,
  driveSettings,
  driveAccessToken,
  onRequireDriveSetup,
  onReleaseSaved,
}: AdminUploadStudioProps) {
  const [targetAppId, setTargetAppId] = useState<string>('new');
  const [appName, setAppName] = useState('');
  const [developer, setDeveloper] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id || 'tools');
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [iconUrl, setIconUrl] = useState(PRESET_APP_ICONS[0].url);
  const [screenshotsText, setScreenshotsText] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [processingStep, setProcessingStep] = useState<string | null>(null);
  const [processed, setProcessed] = useState<ProcessedPayload | null>(null);
  const [saving, setSaving] = useState(false);
  const [generatingSample, setGeneratingSample] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const selectedExistingApp = apps.find((a) => a.id === targetAppId) || null;

  const handleSelectExistingApp = (id: string) => {
    setTargetAppId(id);
    const found = apps.find((a) => a.id === id);
    if (found) {
      setAppName(found.name);
      setDeveloper(found.developer);
      setCategoryId(found.categoryId);
      setShortDescription(found.shortDescription);
      setDescription(found.description);
      setIconUrl(found.iconUrl);
      setScreenshotsText(found.screenshots.join('\n'));
    }
  };

  const handleFilePicked = (file: File | null) => {
    setValidationError(null);
    setSuccessNotice(null);
    setProcessed(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.aab')) {
      setSelectedFile(null);
      setValidationError(
        `Rejected "${file.name}": DroidHub strictly accepts Android App Bundle (.aab) files. APK, XAPK, and APKS files are not permitted as original admin uploads.`,
      );
      return;
    }
    setSelectedFile(file);
  };

  const handleGenerateSampleAab = async (presetId: string) => {
    const preset = SAMPLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setGeneratingSample(presetId);
    setValidationError(null);
    setProcessed(null);
    setSuccessNotice(null);

    try {
      const file = await createSampleAabFileClient(presetId);

      setTargetAppId('new');
      setAppName(preset.name);
      setDeveloper(preset.developer);
      setCategoryId(preset.categoryId);
      setShortDescription(preset.shortDescription);
      setDescription(preset.description);
      setIconUrl(preset.iconUrl);
      setReleaseNotes(preset.releaseNotes);
      setSelectedFile(file);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Failed to build sample .aab bundle.');
    } finally {
      setGeneratingSample(null);
    }
  };

  const handleRunPipeline = async () => {
    if (!driveSettings) {
      onRequireDriveSetup();
      return;
    }
    if (!selectedFile) {
      setValidationError('Please select a valid .aab file to upload.');
      return;
    }
    if (!driveAccessToken) {
      setValidationError('Google Drive session expired. Please sign in again.');
      return;
    }

    setValidationError(null);
    setSuccessNotice(null);
    setProcessed(null);
    setProcessingStep('Step 1/4: Validating .aab structure, computing SHA-256, and inspecting manifest...');

    try {
      const bytes = new Uint8Array(await selectedFile.arrayBuffer());
      const { analysis, zip } = await analyzeAabBytesClient(bytes, selectedFile.name);
      const resolvedAppName = appName.trim() || analysis.applicationLabel || selectedFile.name.replace(/\.aab$/i, '');

      setProcessingStep(`Step 2/4: Uploading original ${selectedFile.name} to Google Drive (Original_AAB)...`);
      const origVersionFolderId = await ensureNestedDriveFolderPathClient(
        driveAccessToken,
        driveSettings.originalAabFolderId,
        [resolvedAppName, analysis.versionName],
      );
      const uploadedOrig = await uploadFileToDriveClient(driveAccessToken, {
        parentFolderId: origVersionFolderId,
        fileName: selectedFile.name,
        mimeType: 'application/octet-stream',
        bytes,
        expectedSha256: analysis.sha256,
      });

      setProcessingStep('Step 3/4: Pre-generating Master Split Set (all ABIs, densities, languages), per-ABI sets & Universal APK...');
      const builtArtifacts = await generateArtifactsFromAabClient(zip, analysis, resolvedAppName);

      setProcessingStep(
        `Step 4/4: Uploading ${builtArtifacts.length} pre-generated APK artifact(s) to Google Drive (Generated_APK)...`,
      );
      const genVersionFolderId = await ensureNestedDriveFolderPathClient(
        driveAccessToken,
        driveSettings.generatedApkFolderId,
        [resolvedAppName, analysis.versionName],
      );
      // Ensure Generated_APK root and version folder are public read-only (Original_AAB stays 100% private)
      await makeDriveFilePublicReadOnlyClient(driveAccessToken, driveSettings.generatedApkFolderId);
      await makeDriveFilePublicReadOnlyClient(driveAccessToken, genVersionFolderId);

      const uploadedArtifacts: GeneratedArtifactSummary[] = [];
      const artifactBlobs = new Map<string, Uint8Array>();

      for (let i = 0; i < builtArtifacts.length; i++) {
        const art = builtArtifacts[i];
        setProcessingStep(
          `Step 4/4: Uploading artifact ${i + 1}/${builtArtifacts.length} (${art.fileName}) to Google Drive...`,
        );
        const up = await uploadFileToDriveClient(driveAccessToken, {
          parentFolderId: genVersionFolderId,
          fileName: art.fileName,
          mimeType:
            art.artifactType === 'universal_apk'
              ? 'application/vnd.android.package-archive'
              : 'application/zip',
          bytes: art.bytes,
          expectedSha256: art.sha256,
        });
        if (!up.sha256Verified) {
          throw new Error(`SHA-256 checksum mismatch after uploading ${art.fileName} to Google Drive.`);
        }
        // Enable public read-only link access ONLY on Generated_APK files (Original_AAB stays strictly private)
        const pubRes = await makeDriveFilePublicReadOnlyDetailedClient(driveAccessToken, up.id);
        if (!pubRes.ok && pubRes.error) {
          console.warn(`Unable to mark ${art.fileName} public in Drive:`, pubRes.error);
        }
        await cacheArtifactBytesLocal(art.sha256, art.bytes).catch(() => {});
        artifactBlobs.set(art.sha256, art.bytes);
        uploadedArtifacts.push({
          artifactType: art.artifactType,
          abi: art.abi,
          densities: art.densities,
          languages: art.languages,
          fileName: art.fileName,
          fileSize: art.fileSize,
          sha256: art.sha256,
          localCacheKey: art.localCacheKey,
          splits: art.splits,
          signatureStatus: art.signatureStatus,
          signingCertSha256: art.signingCertSha256,
          driveFileId: up.id,
          drivePath: `${driveSettings.rootFolderName}/Generated_APK/${resolvedAppName}/${analysis.versionName}/${art.fileName}`,
        });
      }

      // Best-effort: warm server.ts disk cache via binary multipart upload (supports up to 150 MB)
      // so public visitors get instantaneous server-side bundletool extract-apks without base64 bloat.
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          const toWarm = builtArtifacts.filter(
            (a) =>
              (a.artifactType === 'master_apks' || a.artifactType === 'universal_apk') &&
              a.bytes.byteLength > 0 &&
              a.bytes.byteLength <= 145 * 1024 * 1024,
          );
          for (const art of toWarm) {
            const fd = new FormData();
            fd.append('localCacheKey', art.localCacheKey);
            fd.append('sha256', art.sha256);
            fd.append('artifact', new Blob([art.bytes.slice().buffer], { type: 'application/octet-stream' }), art.fileName);
            await fetch('/api/admin/aab/cache-artifact-binary', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${idToken}`,
              },
              body: fd,
            });
          }
        }
      } catch {
        // Public Google Drive link + Firestore artifact_chunks mirror serve as automatic fallback
      }

      const data: ProcessedPayload = {
        analysis,
        originalAab: {
          driveFileId: uploadedOrig.id,
          drivePath: `${driveSettings.rootFolderName}/Original_AAB/${resolvedAppName}/${analysis.versionName}/${selectedFile.name}`,
          fileName: selectedFile.name,
          fileSize: analysis.fileSize,
          sha256: analysis.sha256,
          sha256Verified: uploadedOrig.sha256Verified,
        },
        artifacts: uploadedArtifacts,
        artifactBlobs,
      };

      setProcessed(data);
      if (!appName.trim()) {
        setAppName(data.analysis.applicationLabel);
      }
      if (!developer.trim()) {
        setDeveloper(data.analysis.packageName.split('.').slice(0, 2).join('.'));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AAB upload pipeline failed.';
      setValidationError(msg);
      void recordFailedAabUpload({
        appName: appName.trim() || selectedFile.name,
        fileName: selectedFile.name,
        fileSize: selectedFile.size,
        errorMessage: msg,
      }).catch(() => {});
    } finally {
      setProcessingStep(null);
    }
  };

  const handleSaveToFirestore = async (publishImmediately: boolean) => {
    if (!processed) return;
    setSaving(true);
    setValidationError(null);

    try {
      const categoryObj = categories.find((c) => c.id === categoryId) || categories[0];
      const screenshots = screenshotsText
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s.startsWith('https://') || s.startsWith('/'))
        .slice(0, 8);

      await saveProcessedReleaseToFirestore({
        existingApp: selectedExistingApp,
        appName: appName.trim() || processed.analysis.applicationLabel,
        developer: developer.trim() || 'Independent Publisher',
        categoryId: categoryObj?.id || 'tools',
        categoryName: categoryObj?.name || 'Tools',
        shortDescription: shortDescription.trim() || `${processed.analysis.applicationLabel} for Android.`,
        description: description.trim() || shortDescription.trim() || `${processed.analysis.applicationLabel} Android application.`,
        iconUrl: iconUrl.trim(),
        screenshots,
        releaseNotes: releaseNotes.trim(),
        publishImmediately,
        analysis: processed.analysis,
        originalAab: processed.originalAab,
        artifacts: processed.artifacts,
        artifactBlobs: processed.artifactBlobs,
      });

      await onReleaseSaved();
      setSuccessNotice(
        publishImmediately
          ? `"${appName || processed.analysis.applicationLabel}" v${processed.analysis.versionName} is now published live on the DroidHub marketplace.`
          : `"${appName || processed.analysis.applicationLabel}" v${processed.analysis.versionName} saved as an unpublished draft in Firestore.`,
      );
      setProcessed(null);
      setSelectedFile(null);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Failed to save release metadata to Firestore.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {!driveSettings && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
              <div className="font-semibold">Google Drive Root Folder Not Initialized</div>
              <p>Select or create your DroidHub Google Drive root folder before uploading AAB files.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRequireDriveSetup}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors whitespace-nowrap"
          >
            Configure Google Drive
          </button>
        </div>
      )}

      {successNotice && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>{successNotice}</span>
        </div>
      )}

      {validationError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Quick Test Bundle Generator for Immediate Pipeline Verification */}
      <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 text-sm font-display font-bold text-slate-900 dark:text-slate-100">
            <FlaskConical className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Quick Test: Generate Genuine Sample .aab Bundle
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Builds a real ZIP/AAB binary with BundleConfig.pb, manifest, DEX, and native .so ABIs
          </span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {SAMPLE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={generatingSample !== null || processingStep !== null}
              onClick={() => void handleGenerateSampleAab(p.id)}
              className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 text-left transition-colors disabled:opacity-60"
            >
              <AppIcon src={p.iconUrl} name={p.name} size="sm" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {generatingSample === p.id ? 'Building .aab...' : p.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{p.developer}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Main Upload Form & Dropzone */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
          <h3 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
            1. Application Metadata & Bundle Selection
          </h3>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Target Application</span>
            <select
              value={targetAppId}
              onChange={(e) => handleSelectExistingApp(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="new">+ Create New Application</option>
              {apps.map((a) => (
                <option key={a.id} value={a.id}>
                  Update existing: {a.name} ({a.packageName})
                </option>
              ))}
            </select>
          </label>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Application Name</span>
              <input
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                placeholder="e.g., Sentinel Shield"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Developer / Publisher</span>
              <input
                type="text"
                value={developer}
                onChange={(e) => setDeveloper(e.target.value)}
                placeholder="e.g., Sentinel Labs"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Category</span>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Application Icon URL</span>
              <input
                type="text"
                value={iconUrl}
                onChange={(e) => setIconUrl(e.target.value)}
                placeholder="https://... or pick preset below"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-xs text-slate-500 dark:text-slate-400">Preset icons:</span>
            {PRESET_APP_ICONS.map((preset) => (
              <button
                key={preset.url}
                type="button"
                onClick={() => setIconUrl(preset.url)}
                className={`p-0.5 rounded-lg border transition-colors ${
                  iconUrl === preset.url
                    ? 'border-emerald-600 ring-2 ring-emerald-500/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
                title={preset.label}
              >
                <AppIcon src={preset.url} name={preset.label} size="sm" />
              </button>
            ))}
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Short Description</span>
            <input
              type="text"
              maxLength={220}
              value={shortDescription}
              onChange={(e) => setShortDescription(e.target.value)}
              placeholder="Concise one-sentence summary shown on marketplace cards"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Full Description</span>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detailed overview of features, requirements, and capabilities..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </label>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Release Notes</span>
              <textarea
                rows={2}
                value={releaseNotes}
                onChange={(e) => setReleaseNotes(e.target.value)}
                placeholder="What changed in this release..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Screenshot URLs (one per line)</span>
              <textarea
                rows={2}
                value={screenshotsText}
                onChange={(e) => setScreenshotsText(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
          </div>
        </div>

        {/* Right Column: Strict .aab Dropzone + Pipeline Action */}
        <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h3 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
              2. Upload Android App Bundle (.aab only)
            </h3>

            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFilePicked(e.dataTransfer.files?.[0] || null);
              }}
              className="block rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 p-8 text-center cursor-pointer transition-colors bg-slate-50/70 dark:bg-[#0D131F]"
            >
              <Upload className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto mb-3" />
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {selectedFile ? selectedFile.name : 'Drop your .aab bundle here or click to browse'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {selectedFile
                  ? `${formatBytes(selectedFile.size)} · Ready for SHA-256 & Drive upload`
                  : 'Strictly .aab bundles only. APK, XAPK, and APKS uploads are rejected.'}
              </p>
              <input
                type="file"
                accept=".aab"
                onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>

            <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
              <li>1. Validates genuine AAB ZIP magic bytes &amp; BundleConfig.pb without executing code.</li>
              <li>2. Computes SHA-256 and uploads original AAB to Google Drive (Original_AAB).</li>
              <li>3. Extracts package name, SDK levels, ABIs, densities, languages, permissions &amp; signing.</li>
              <li>4. Generates Universal APK and ABI-targeted split .apks packages in Generated_APK.</li>
            </ol>
          </div>

          <button
            type="button"
            disabled={!selectedFile || processingStep !== null || !driveSettings}
            onClick={() => void handleRunPipeline()}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {processingStep ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span className="truncate">{processingStep}</span>
              </>
            ) : (
              <>
                <CloudUpload className="w-4 h-4" />
                Upload .aab &amp; Generate APK Packages
              </>
            )}
          </button>
        </div>
      </div>

      {/* Step 3: Processing Results Review & Publish Gate */}
      {processed && (
        <div className="rounded-xl bg-white dark:bg-[#121826] border border-emerald-500/60 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <PackageCheck className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h3 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
                  3. Review Extracted Bundle Metadata &amp; Generated Artifacts
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Original .aab and {processed.artifacts.length} APK artifacts uploaded to Google Drive with SHA-256 verification.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveToFirestore(false)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'Save as Draft'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveToFirestore(true)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                {saving ? 'Publishing...' : 'Publish to Marketplace'}
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Package &amp; Version</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 truncate">
                {processed.analysis.packageName}
              </div>
              <div className="font-mono text-slate-600 dark:text-slate-300 mt-0.5">
                v{processed.analysis.versionName} (code {processed.analysis.versionCode})
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Android SDK Targets</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
                Min API {processed.analysis.minSdkVersion} ({sdkToAndroidLabel(processed.analysis.minSdkVersion)})
              </div>
              <div className="font-mono text-slate-600 dark:text-slate-300 mt-0.5">
                Target API {processed.analysis.targetSdkVersion}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">ABIs &amp; Resources</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {processed.analysis.supportedAbis.join(', ') || 'Universal (No native libs)'}
              </div>
              <div className="font-mono text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                {processed.analysis.screenDensities.join(', ')} · {processed.analysis.languages.length} langs
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Original AAB in Drive</div>
              <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 mt-1 truncate">
                ID: {processed.originalAab.driveFileId}
              </div>
              <div className="font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                SHA-256: {processed.originalAab.sha256.slice(0, 16)}...
              </div>
            </div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Signing Analysis: {processed.analysis.signingInfo.schemeSummary}
            </div>
            {processed.analysis.signingInfo.certificateSha256 && (
              <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                Developer Certificate SHA-256: {processed.analysis.signingInfo.certificateSha256}
              </div>
            )}
            <p className="text-slate-600 dark:text-slate-400">{processed.analysis.signingInfo.keyGuidance}</p>
          </div>

          {selectedExistingApp?.signingCertSha256 &&
            processed.analysis.signingInfo.certificateSha256 &&
            selectedExistingApp.signingCertSha256.toLowerCase() !==
              processed.analysis.signingInfo.certificateSha256.toLowerCase() && (
              <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold">Signing Certificate Mismatch Detected</div>
                  <p>
                    Existing listing &quot;{selectedExistingApp.name}&quot; uses certificate{' '}
                    <code className="font-mono">{selectedExistingApp.signingCertSha256.slice(0, 16)}...</code>, but this bundle is signed with{' '}
                    <code className="font-mono">{processed.analysis.signingInfo.certificateSha256.slice(0, 16)}...</code>. Android will reject updating existing installations unless both versions share the exact same developer signing key.
                  </p>
                </div>
              </div>
            )}

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Generated Artifact</th>
                  <th className="py-2.5 px-4 font-semibold">ABI</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Size</th>
                  <th className="py-2.5 px-4 font-semibold">Google Drive Path</th>
                  <th className="py-2.5 px-4 font-semibold">Drive File ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {processed.artifacts.map((art) => (
                  <tr key={art.sha256}>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <FileArchive className="w-4 h-4 text-slate-400 shrink-0" />
                      {art.fileName}
                    </td>
                    <td className="py-2.5 px-4 font-mono">{art.abi}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatBytes(art.fileSize)}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {art.drivePath}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                      {art.driveFileId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
