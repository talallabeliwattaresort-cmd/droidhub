import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Download,
  FileArchive,
  History,
  Lock,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { fetchApplicationDetail } from '../lib/firestoreStore.ts';
import { evaluateAppQuickCompatibility } from '../lib/deviceDetector.ts';
import {
  formatBytes,
  sdkToAndroidLabel,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type ApplicationVersionDoc,
  type DeviceProfile,
} from '../types/droidhub.ts';
import { AppIcon } from './AppIcon.tsx';

interface AppDetailViewProps {
  appId: string;
  initialApp?: ApplicationDoc | null;
  device: DeviceProfile;
  onBack: () => void;
  onInstall: (app: ApplicationDoc, artifacts: ApkArtifactDoc[]) => void;
  onChangeDevice: () => void;
}

export function AppDetailView({
  appId,
  initialApp,
  device,
  onBack,
  onInstall,
  onChangeDevice,
}: AppDetailViewProps) {
  const [app, setApp] = useState<ApplicationDoc | null>(initialApp || null);
  const [versions, setVersions] = useState<ApplicationVersionDoc[]>([]);
  const [artifacts, setArtifacts] = useState<ApkArtifactDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchApplicationDetail(appId, false)
      .then((res) => {
        if (cancelled) return;
        setApp(res.app);
        setVersions(res.versions);
        setArtifacts(res.artifacts);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load application details.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [appId]);

  if (loading && !app) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-10 space-y-6">
        <div className="h-5 w-32 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
        <div className="h-32 w-full bg-slate-100 dark:bg-slate-900 rounded-xl animate-pulse" />
        <div className="h-64 w-full bg-slate-100 dark:bg-slate-900 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !app) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 text-center space-y-4">
        <h2 className="text-xl font-display font-bold text-slate-900 dark:text-slate-100">
          Application Not Found
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {error || 'This application may be unpublished or removed.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Marketplace
        </button>
      </div>
    );
  }

  const compat = evaluateAppQuickCompatibility(app, device, artifacts);
  const latestVersion = versions[0] || null;

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-10">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Marketplace
      </button>

      {/* Primary Contiguous App Header Module */}
      <section className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-5 min-w-0">
            <AppIcon src={app.iconUrl} name={app.name} size="xl" />
            <div className="min-w-0 space-y-2">
              <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-slate-100 tracking-tight text-balance">
                {app.name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
                <span className="font-medium text-emerald-700 dark:text-emerald-400">{app.developer}</span>
                <span aria-hidden="true">·</span>
                <span>{app.categoryName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{app.packageName}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
                <span>Version {app.latestVersionName} ({app.latestVersionCode})</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(app.latestFileSize)}</span>
                <span aria-hidden="true">·</span>
                <span>{sdkToAndroidLabel(app.minSdkVersion)}+</span>
                <span aria-hidden="true">·</span>
                <span>{app.downloadCount.toLocaleString()} downloads</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onInstall(app, artifacts)}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Smart Install
            </button>
            <button
              type="button"
              onClick={onChangeDevice}
              className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Profile: {device.deviceName}
            </button>
          </div>
        </div>

        {/* Compatibility Strip */}
        <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm">
            {compat.status === 'compatible' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : compat.status === 'incompatible' ? (
              <XCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            )}
            <div>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {compat.status === 'compatible'
                  ? 'Compatible with your device profile'
                  : compat.status === 'incompatible'
                    ? 'Incompatible with current device profile'
                    : 'Compatibility check recommended'}
              </span>
              <span className="text-slate-600 dark:text-slate-400"> — {compat.explanation}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Screenshots Gallery (only when real screenshots exist) */}
      {app.screenshots && app.screenshots.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">Screenshots</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {app.screenshots.map((url, idx) => (
              <div
                key={`${url}-${idx}`}
                className="aspect-video rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
              >
                <img
                  src={url}
                  alt={`${app.name} screenshot ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Main Content + Technical Specs Grid */}
      <div className="grid lg:grid-cols-3 gap-8">
        {/* Left 2 Columns: About, Release Notes, Artifacts, Version History */}
        <div className="lg:col-span-2 space-y-8">
          <section className="space-y-3">
            <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
              About this application
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {app.description || app.shortDescription}
            </p>
          </section>

          {latestVersion?.releaseNotes && (
            <section className="space-y-3 pt-6 border-t border-slate-200 dark:border-slate-800">
              <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                What&apos;s new in v{latestVersion.versionName}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                {latestVersion.releaseNotes}
              </p>
            </section>
          )}

          {/* Available APK Artifacts */}
          <section className="space-y-4 pt-6 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                Generated APK & Split Packages
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {artifacts.length} artifact{artifacts.length === 1 ? '' : 's'}
              </span>
            </div>

            {artifacts.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No APK packages available for this listing yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Package</th>
                      <th className="py-3 px-4 font-semibold">Target ABI</th>
                      <th className="py-3 px-4 font-semibold text-right">Size</th>
                      <th className="py-3 px-4 font-semibold">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {artifacts.map((art) => (
                      <tr key={art.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                            <FileArchive className="w-4 h-4 text-slate-400 shrink-0" />
                            <span>{art.fileName}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {art.artifactType === 'universal_apk' ? 'Universal APK (Direct Install)' : `Split APKS (${art.splits.length} splits)`}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">{art.abi}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                          {formatBytes(art.fileSize)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {art.sha256.slice(0, 16)}...
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Version History */}
          {versions.length > 0 && (
            <section className="space-y-4 pt-6 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-500" />
                <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                  Version History
                </h2>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826]">
                {versions.map((ver) => (
                  <div key={ver.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                        v{ver.versionName} (Code {ver.versionCode})
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Min SDK {ver.minSdkVersion} · Target SDK {ver.targetSdkVersion} · Source AAB {formatBytes(ver.originalAabSize)}
                      </div>
                      {ver.releaseNotes && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 line-clamp-2">
                          {ver.releaseNotes}
                        </p>
                      )}
                    </div>
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      SHA-256: {ver.originalAabSha256.slice(0, 12)}...
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Column: Technical Specs, Permissions & Signing */}
        <aside className="space-y-6">
          <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-slate-900 dark:text-slate-100">
              <Cpu className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Package Specifications
            </div>
            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Minimum OS</dt>
                <dd className="font-mono text-right text-slate-900 dark:text-slate-100">
                  {sdkToAndroidLabel(app.minSdkVersion)} (API {app.minSdkVersion})
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Target SDK</dt>
                <dd className="font-mono text-right text-slate-900 dark:text-slate-100">
                  API {app.targetSdkVersion}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Supported ABIs</dt>
                <dd className="font-mono text-right text-slate-900 dark:text-slate-100">
                  {app.supportedAbis.length > 0 ? app.supportedAbis.join(', ') : 'Universal'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Densities</dt>
                <dd className="font-mono text-right text-slate-900 dark:text-slate-100">
                  {app.supportedDensities.join(', ') || 'All'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Languages</dt>
                <dd className="font-mono text-right text-slate-900 dark:text-slate-100">
                  {app.supportedLanguages.slice(0, 8).join(', ')}
                  {app.supportedLanguages.length > 8 ? ` +${app.supportedLanguages.length - 8}` : ''}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Signing & Integrity
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {app.signingSummary || 'Original bundle identity preserved. SHA-256 verified on download.'}
            </p>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-slate-900 dark:text-slate-100">
              <Lock className="w-4 h-4 text-slate-500" />
              Declared Permissions ({app.permissions.length})
            </div>
            {app.permissions.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No special permissions declared.</p>
            ) : (
              <ul className="space-y-1.5 text-xs font-mono text-slate-600 dark:text-slate-300 max-h-56 overflow-y-auto">
                {app.permissions.map((perm) => (
                  <li key={perm} className="truncate" title={perm}>
                    {perm.replace(/^android\.permission\./, '')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
