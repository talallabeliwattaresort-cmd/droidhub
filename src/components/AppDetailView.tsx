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
import { fetchApplicationDetail, recordPublicAnalyticsEvent } from '../lib/firestoreStore.ts';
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
        if (res.app && res.app.published) {
          void recordPublicAnalyticsEvent({
            eventType: 'app_view',
            appId: res.app.id,
            appName: res.app.name,
            appVersion: res.app.latestVersionName,
            versionCode: res.app.latestVersionCode,
            selectedAbi: device.abi || 'unknown',
            androidVersion: device.isAndroid ? device.androidVersion : 'non-android',
            apiLevel: device.apiLevel || 0,
            deviceModel: device.model || device.deviceName,
          });
        }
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
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors"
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
      <section className="rounded-[28px] dh-glass-card p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-5 min-w-0">
            <AppIcon src={app.iconUrl} name={app.name} size="xl" />
            <div className="min-w-0 space-y-2">
              <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-[#14192E] dark:text-white tracking-tight text-balance">
                {app.name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-[#5C6580] dark:text-[#A3ADD0]">
                <span className="font-semibold text-[#6D5CE7] dark:text-[#A699FF]">{app.developer}</span>
                <span aria-hidden="true">·</span>
                <span>{app.categoryName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-xs text-[#6E7796] dark:text-[#8E99BF]">{app.packageName}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#6E7796] dark:text-[#8E99BF] pt-1">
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
              className="inline-flex items-center justify-center gap-2 px-7 py-3 text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors shadow-[0_10px_24px_-10px_rgba(22,27,51,0.5)] whitespace-nowrap cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Smart Install
            </button>
            <button
              type="button"
              onClick={onChangeDevice}
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#5C6580] dark:text-[#A3ADD0] hover:text-[#6D5CE7] dark:hover:text-[#A699FF] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Profile: {device.deviceName}
            </button>
          </div>
        </div>

        {/* Compatibility Strip */}
        <div className="mt-6 pt-5 border-t border-[#E6EAF8] dark:border-indigo-950/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm">
            {compat.status === 'compatible' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            ) : compat.status === 'incompatible' ? (
              <XCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            )}
            <div>
              <span className="font-semibold text-[#14192E] dark:text-white">
                {compat.status === 'compatible'
                  ? 'Compatible with your device profile'
                  : compat.status === 'incompatible'
                    ? 'Incompatible with current device profile'
                    : 'Compatibility check recommended'}
              </span>
              <span className="text-[#5C6580] dark:text-[#A3ADD0]"> — {compat.explanation}</span>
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

          {/* Pre-Generated APK Configuration Matrix (Read-Only Transparency; Smart Install extracts device-specific splits) */}
          <section className="space-y-4 pt-6 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                  Pre-Generated APK Configurations
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Pre-built from the original Android App Bundle. Clicking Smart Install automatically extracts only the exact splits required by your device.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {artifacts.length} pre-generated archive{artifacts.length === 1 ? '' : 's'}
              </span>
            </div>

            {artifacts.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No APK packages available for this listing yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl dh-glass-card">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E6EAF8] dark:border-indigo-950/70 bg-[#F4F6FD] dark:bg-[#0E1328] text-[#5C6580] dark:text-[#9AA4C4]">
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
                            {art.artifactType === 'master_apks'
                              ? `Master Split Archive (${art.splits.length} pre-generated splits for extract-apks)`
                              : art.artifactType === 'universal_apk'
                                ? 'Universal Standalone APK'
                                : `Pre-generated ${art.abi} Split Set (${art.splits.length} splits)`}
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
              <div className="divide-y divide-[#E6EAF8] dark:divide-indigo-950/70 rounded-2xl dh-glass-card">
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
        <aside className="space-y-5">
          <div className="rounded-2xl dh-glass-card p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#14192E] dark:text-white">
              <Cpu className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF]" />
              Package Specifications
            </div>
            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-[#636C87] dark:text-[#98A3C7]">Minimum OS</dt>
                <dd className="font-mono text-right text-[#14192E] dark:text-white">
                  {sdkToAndroidLabel(app.minSdkVersion)} (API {app.minSdkVersion})
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#636C87] dark:text-[#98A3C7]">Target SDK</dt>
                <dd className="font-mono text-right text-[#14192E] dark:text-white">
                  API {app.targetSdkVersion}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#636C87] dark:text-[#98A3C7]">Supported ABIs</dt>
                <dd className="font-mono text-right text-[#14192E] dark:text-white">
                  {app.supportedAbis.length > 0 ? app.supportedAbis.join(', ') : 'Universal'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#636C87] dark:text-[#98A3C7]">Densities</dt>
                <dd className="font-mono text-right text-[#14192E] dark:text-white">
                  {app.supportedDensities.join(', ') || 'All'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#636C87] dark:text-[#98A3C7]">Languages</dt>
                <dd className="font-mono text-right text-[#14192E] dark:text-white">
                  {app.supportedLanguages.slice(0, 8).join(', ')}
                  {app.supportedLanguages.length > 8 ? ` +${app.supportedLanguages.length - 8}` : ''}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl dh-glass-card p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#14192E] dark:text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              Developer Signing & Integrity
            </div>
            <p className="text-xs text-[#5C6580] dark:text-[#A3ADD0] leading-relaxed">
              {app.signingSummary || 'Original developer signing identity preserved. Never re-signed with a shared admin key.'}
            </p>
            {app.signingCertSha256 && (
              <div className="p-2.5 rounded-xl bg-[#F4F6FD] dark:bg-[#0E1328] border border-[#E2E7F7] dark:border-indigo-950/70">
                <div className="text-[10px] uppercase tracking-wider text-[#6D7694] dark:text-[#8E99BF]">
                  Certificate SHA-256 Fingerprint
                </div>
                <div className="text-[11px] font-mono text-[#14192E] dark:text-indigo-100 break-all mt-0.5">
                  {app.signingCertSha256}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl dh-glass-card p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-display font-bold text-[#14192E] dark:text-white">
              <Lock className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF]" />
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
