import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Cloud,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FolderPlus,
  HardDrive,
  History,
  LayoutDashboard,
  LogOut,
  Moon,
  Package,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteDriveFileClient,
  getDriveStorageQuotaClient,
  initializeDroidHubRootStructureClient,
  listDriveFoldersClient,
  makeAllGeneratedApksPublicClient,
  verifyDriveFilesClient,
  type DriveFolderItem,
  type DriveQuotaInfo,
} from '../lib/driveClient.ts';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  isBootstrappedAdminUser,
} from '../lib/firebase.ts';
import {
  createAuditLog,
  createCategory,
  deleteApplicationRecord,
  deleteDriveFileRegistryDoc,
  ensureDefaultCategories,
  fetchAabUploadsAdmin,
  fetchAllApplicationsAdmin,
  fetchApplicationDetail,
  fetchArtifactsForApp,
  fetchAuditLogsAdmin,
  fetchCategories,
  fetchDownloadLogsAdmin,
  fetchDriveFilesAdmin,
  fetchDriveSettings,
  fetchPublicAnalyticsAdmin,
  replaceLatestArtifactsWithBundletoolRebuild,
  saveDriveSettings,
  updateApplicationMetadata,
  updateDriveFileSyncStatus,
} from '../lib/firestoreStore.ts';
import {
  formatBytes,
  type AabAnalysisResult,
  type AabUploadJobDoc,
  type ApplicationDoc,
  type AuditLogDoc,
  type CategoryDoc,
  type DownloadLogDoc,
  type GeneratedArtifactSummary,
  type GoogleDriveFileDoc,
  type PlatformSettingsDoc,
  type PublicAnalyticsEventDoc,
} from '../types/droidhub.ts';
import { AdminUploadStudio } from './AdminUploadStudio.tsx';
import { AppIcon } from './AppIcon.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';

type AdminSection =
  | 'dashboard'
  | 'applications'
  | 'uploads'
  | 'versions'
  | 'queue'
  | 'drive'
  | 'downloads'
  | 'analytics'
  | 'settings';


interface AdminDashboardProps {
  user: User | null;
  authReady: boolean;
  driveAccessToken: string | null;
  darkMode: boolean;
  onToggleTheme: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onBackToMarketplace: () => void;
  onCatalogUpdated: () => Promise<void>;
}

const NAV_ITEMS: { id: AdminSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'applications', label: 'Applications', icon: Package },
  { id: 'uploads', label: 'AAB Uploads', icon: Upload },
  { id: 'versions', label: 'Versions', icon: History },
  { id: 'queue', label: 'Processing Queue', icon: Activity },
  { id: 'drive', label: 'Google Drive', icon: HardDrive },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AdminDashboard({
  user,
  authReady,
  driveAccessToken,
  darkMode,
  onToggleTheme,
  onSignIn,
  onSignOut,
  onBackToMarketplace,
  onCatalogUpdated,
}: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('dashboard');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [apps, setApps] = useState<ApplicationDoc[]>([]);
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [driveSettings, setDriveSettings] = useState<PlatformSettingsDoc | null>(null);
  const [uploads, setUploads] = useState<AabUploadJobDoc[]>([]);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveFileDoc[]>([]);
  const [downloadLogs, setDownloadLogs] = useState<DownloadLogDoc[]>([]);
  const [publicAnalytics, setPublicAnalytics] = useState<PublicAnalyticsEventDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);

  const [driveQuota, setDriveQuota] = useState<DriveQuotaInfo | null>(null);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [selectedExistingFolderId, setSelectedExistingFolderId] = useState('');
  const [customRootName, setCustomRootName] = useState('DroidHub');
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveBanner, setDriveBanner] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);

  // Edit Application Metadata state
  const [editingApp, setEditingApp] = useState<ApplicationDoc | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // New Category form state
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');

  // Mandatory Confirmation Dialog for destructive actions
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    destructive: boolean;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [rebuildingAppId, setRebuildingAppId] = useState<string | null>(null);
  const autoPublicSyncDoneRef = useRef<string>('');

  const isAdmin = isBootstrappedAdminUser(user);
  const needsAuth = !user || !isAdmin || !driveAccessToken;

  const loadAdminWorkspace = useCallback(async () => {
    if (!user || !isAdmin || !driveAccessToken) return;
    setLoadingData(true);
    setDriveError(null);
    try {
      await ensureDefaultCategories();
      const [allApps, cats, settings, uploadJobs, trackedDrive, dlLogs, pubEvents, audits] = await Promise.all([
        fetchAllApplicationsAdmin(),
        fetchCategories(),
        fetchDriveSettings(),
        fetchAabUploadsAdmin(),
        fetchDriveFilesAdmin(),
        fetchDownloadLogsAdmin(),
        fetchPublicAnalyticsAdmin().catch(() => []),
        fetchAuditLogsAdmin(),
      ]);
      setApps(allApps);
      setCategories(cats);
      setDriveSettings(settings);
      setUploads(uploadJobs);
      setDriveFiles(trackedDrive);
      setDownloadLogs(dlLogs);
      setPublicAnalytics(pubEvents);
      setAuditLogs(audits);

      // Fetch real Google Drive quota and folders directly via Google Drive API v3
      const [quotaInfo, foldersList] = await Promise.all([
        getDriveStorageQuotaClient(driveAccessToken),
        listDriveFoldersClient(driveAccessToken),
      ]);
      setDriveQuota(quotaInfo);
      setDriveFolders(foldersList);

      // Automatically ensure Generated_APK folder and ALL existing generated APK files
      // in Google Drive are public read-only once per session (Original_AAB stays 100% private).
      const syncKey = `${settings?.generatedApkFolderId || 'none'}:${allApps.length}:${trackedDrive.length}`;
      if (autoPublicSyncDoneRef.current !== syncKey && (settings?.generatedApkFolderId || allApps.length > 0)) {
        autoPublicSyncDoneRef.current = syncKey;
        const extraIds = new Set<string>();
        for (const df of trackedDrive) {
          if (
            df.fileRole === 'generated_apk' &&
            df.driveFileId &&
            !df.fileName.toLowerCase().endsWith('.aab') &&
            !df.drivePath.includes('Original_AAB')
          ) {
            extraIds.add(df.driveFileId);
          }
        }
        for (const appItem of allApps) {
          const arts = await fetchArtifactsForApp(appItem.id).catch(() => []);
          for (const art of arts) {
            if (art.driveFileId && !art.fileName.toLowerCase().endsWith('.aab')) {
              extraIds.add(art.driveFileId);
            }
          }
        }

        if (settings?.generatedApkFolderId || extraIds.size > 0) {
          const syncResult = await makeAllGeneratedApksPublicClient(driveAccessToken, {
            generatedApkFolderId: settings?.generatedApkFolderId,
            extraFileIds: Array.from(extraIds),
          });
          if (syncResult.succeeded > 0 || syncResult.folderShared) {
            setDriveBanner(
              `Google Drive public APK delivery is active (${syncResult.succeeded} generated APK file(s)/folder(s) verified public read-only; all original .aab bundles remain private).`,
            );
          } else if (syncResult.lastError) {
            setDriveError(
              `Could not automatically make Generated_APK files public in Google Drive: ${syncResult.lastError}`,
            );
          }
        }
      }
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to load admin workspace.');
    } finally {
      setLoadingData(false);
    }
  }, [user, isAdmin, driveAccessToken]);

  useEffect(() => {
    if (!needsAuth) {
      void loadAdminWorkspace();
    }
  }, [needsAuth, loadAdminWorkspace]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await onSignIn();
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Allow pop-ups and approve Google Drive permissions.',
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleInitializeDriveRoot = async (useExisting: boolean) => {
    if (!driveAccessToken) {
      setDriveError('Google Drive session expired. Please sign in again.');
      return;
    }
    setDriveBusy(true);
    setDriveError(null);
    setDriveBanner(null);
    try {
      const data = await initializeDroidHubRootStructureClient(
        driveAccessToken,
        useExisting && selectedExistingFolderId ? selectedExistingFolderId : undefined,
        customRootName.trim() || 'DroidHub',
      );

      await saveDriveSettings({
        rootFolderId: data.rootFolderId,
        rootFolderName: data.rootFolderName || 'DroidHub',
        originalAabFolderId: data.originalAabFolderId,
        generatedApkFolderId: data.generatedApkFolderId,
        connectedEmail: driveQuota?.userEmail || user?.email || '',
      });

      await createAuditLog(
        'DRIVE_ROOT_CONFIGURED',
        'settings',
        'driveConfig',
        `Configured Google Drive root "${data.rootFolderName}" with Original_AAB and Generated_APK folders.`,
      );

      setDriveBanner(
        `Google Drive storage initialized: "${data.rootFolderName}/Original_AAB" and "${data.rootFolderName}/Generated_APK" are ready.`,
      );
      await loadAdminWorkspace();
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Google Drive initialization failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleVerifyAllDriveFiles = async () => {
    if (driveFiles.length === 0 || !driveAccessToken) return;
    setDriveBusy(true);
    setDriveError(null);
    setDriveBanner(null);
    try {
      const statuses = await verifyDriveFilesClient(
        driveAccessToken,
        driveFiles.map((f) => f.driveFileId),
      );

      let missingCount = 0;
      for (const fileRec of driveFiles) {
        const result = statuses[fileRec.driveFileId];
        if (result) {
          if (result.status !== 'synced') missingCount += 1;
          await updateDriveFileSyncStatus(fileRec.id, result.status);
        }
      }
      setDriveBanner(
        missingCount === 0
          ? `Verified all ${driveFiles.length} tracked Google Drive files: 100% present and synced.`
          : `Integrity audit complete: ${missingCount} file(s) missing or trashed in Google Drive.`,
      );
      await loadAdminWorkspace();
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to verify Drive files.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleEnablePublicApkDelivery = async () => {
    if (!driveAccessToken) {
      setDriveError('Google Drive session expired. Please sign in again.');
      return;
    }
    setDriveBusy(true);
    setDriveError(null);
    setDriveBanner(null);
    try {
      // Collect every tracked pre-generated APK Drive file ID (STRICTLY excluding Original_AAB!)
      const extraIds = new Set<string>();
      for (const df of driveFiles) {
        if (
          df.fileRole === 'generated_apk' &&
          df.driveFileId &&
          !df.fileName.toLowerCase().endsWith('.aab') &&
          !df.drivePath.includes('Original_AAB')
        ) {
          extraIds.add(df.driveFileId);
        }
      }
      for (const appItem of apps) {
        const appArtifacts = await fetchArtifactsForApp(appItem.id).catch(() => []);
        for (const art of appArtifacts) {
          if (art.driveFileId && !art.fileName.toLowerCase().endsWith('.aab')) {
            extraIds.add(art.driveFileId);
          }
        }
      }

      const result = await makeAllGeneratedApksPublicClient(driveAccessToken, {
        generatedApkFolderId: driveSettings?.generatedApkFolderId,
        extraFileIds: Array.from(extraIds),
      });

      if (result.totalTargets === 0 && !result.folderShared) {
        setDriveBanner('No pre-generated APK files found in Google Drive yet.');
        return;
      }

      if (result.succeeded === 0 && !result.folderShared && result.lastError) {
        setDriveError(`Failed to set public permissions in Google Drive: ${result.lastError}`);
        return;
      }

      await createAuditLog(
        'PUBLIC_APK_DELIVERY_ENABLED',
        'google_drive_file',
        driveSettings?.generatedApkFolderId || 'generated_apk_batch',
        `Set Generated_APK folder and ${result.succeeded}/${result.totalTargets} generated APK entries to public read-only in Google Drive. Original .aab files remain private.`,
      );

      setDriveBanner(
        `Public APK delivery enabled for Generated_APK folder and ${result.succeeded} of ${result.totalTargets} generated APK file(s)/folder(s) in Google Drive. All original .aab files remain strictly private.${result.failed > 0 && result.lastError ? ` (${result.failed} skipped: ${result.lastError})` : ''}`,
      );
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to enable public APK delivery.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleTogglePublish = async (app: ApplicationDoc) => {
    await updateApplicationMetadata(app.id, { published: !app.published });
    await createAuditLog(
      app.published ? 'APPLICATION_UNPUBLISHED' : 'APPLICATION_PUBLISHED',
      'application',
      app.id,
      `${app.published ? 'Unpublished' : 'Published'} ${app.name} (${app.packageName}).`,
    );
    await Promise.all([loadAdminWorkspace(), onCatalogUpdated()]);
  };

  const handleSaveEditApp = async () => {
    if (!editingApp) return;
    setEditSaving(true);
    try {
      const cat = categories.find((c) => c.id === editingApp.categoryId);
      await updateApplicationMetadata(editingApp.id, {
        name: editingApp.name,
        developer: editingApp.developer,
        categoryId: editingApp.categoryId,
        categoryName: cat?.name || editingApp.categoryName,
        shortDescription: editingApp.shortDescription,
        description: editingApp.description,
        iconUrl: editingApp.iconUrl,
        screenshots: editingApp.screenshots,
      });
      await createAuditLog('APPLICATION_UPDATED', 'application', editingApp.id, `Updated metadata for ${editingApp.name}.`);
      setEditingApp(null);
      await Promise.all([loadAdminWorkspace(), onCatalogUpdated()]);
    } finally {
      setEditSaving(false);
    }
  };

  const handleRebuildAppWithBundletool = async (appItem: ApplicationDoc) => {
    if (!driveAccessToken || !driveSettings?.generatedApkFolderId) {
      setDriveError('Connect Google Drive storage before rebuilding APKs.');
      return;
    }
    setRebuildingAppId(appItem.id);
    setDriveError(null);
    setDriveBanner(`Recompiling "${appItem.name}" from Google Drive Original_AAB using official Google bundletool + aapt2...`);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Admin authentication session expired. Please sign in again.');
      }

      // Find the original .aab Drive file ID for this app's latest version
      const detail = await fetchApplicationDetail(appItem.id, true);
      const latestVer =
        detail.versions.find((v) => v.id === appItem.latestVersionId) ||
        detail.versions[0] ||
        null;
      const driveAabRecord = driveFiles.find(
        (f) => f.appId === appItem.id && f.fileRole === 'original_aab' && f.driveFileId,
      );
      const originalAabDriveFileId =
        latestVer?.originalAabDriveFileId || driveAabRecord?.driveFileId || '';
      const originalFileName =
        driveAabRecord?.fileName || `${appItem.slug || appItem.name}-${appItem.latestVersionName}.aab`;

      if (!originalAabDriveFileId) {
        throw new Error(
          `No Original_AAB file ID found in Firestore for "${appItem.name}". Re-upload its .aab file in AAB Uploads.`,
        );
      }

      const res = await fetch('/api/admin/aab/rebuild-from-drive', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Drive-Access-Token': driveAccessToken,
        },
        body: JSON.stringify({
          originalAabDriveFileId,
          originalFileName,
          generatedApkFolderId: driveSettings.generatedApkFolderId,
          appName: appItem.name,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        analysis?: AabAnalysisResult;
        artifacts?: GeneratedArtifactSummary[];
        bundletoolVersion?: string;
      };
      if (!res.ok || !payload.analysis || !Array.isArray(payload.artifacts)) {
        throw new Error(payload.error || `Google bundletool rebuild failed (HTTP ${res.status}).`);
      }

      await replaceLatestArtifactsWithBundletoolRebuild({
        app: appItem,
        analysis: payload.analysis,
        artifacts: payload.artifacts,
      });

      await Promise.all([loadAdminWorkspace(), onCatalogUpdated()]);
      setDriveBanner(
        `Rebuilt "${appItem.name}" v${payload.analysis.versionName} with Google bundletool ${payload.bundletoolVersion || '1.18.3'} + aapt2 (binary AXML, uncompressed resources.arsc & APK Sig v1/v2/v3 verified). Ready to install on Android!`,
      );
    } catch (err) {
      setDriveBanner(null);
      setDriveError(err instanceof Error ? err.message : 'Failed to rebuild APKs with Google bundletool.');
    } finally {
      setRebuildingAppId(null);
    }
  };

  const legacyAppsNeedingRebuild = apps.filter(
    (a) => !(a.signingSummary || '').toLowerCase().includes('bundletool'),
  );

  const handleRebuildAllLegacyApps = async () => {
    for (const appItem of legacyAppsNeedingRebuild) {
      await handleRebuildAppWithBundletool(appItem);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Action failed.');
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  // Loading auth state
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F3F5FC] dark:bg-[#0A0D1A]">
        <div className="text-sm text-[#636C87] dark:text-[#98A3C7]">Checking administrator session...</div>
      </div>
    );
  }

  // Mandatory Styled Signed-Out / Re-Auth Connect Screen (Zero Fake Data)
  if (needsAuth) {
    return (
      <div className="min-h-screen bg-[#F3F5FC] dark:bg-[#0A0D1A] flex flex-col">
        <header className="h-16 px-6 dh-glass-nav flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#5C6580] dark:text-[#A3ADD0] hover:text-[#14192E] dark:hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to DroidHub Store
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-full bg-white/80 dark:bg-[#181F3D] border border-white/90 dark:border-indigo-900/50 text-[#5C6580] dark:text-[#B9C2E3] cursor-pointer"
            aria-label="Toggle theme"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-[28px] dh-glass-card p-8 space-y-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#6D5CE7] dark:text-[#A699FF]">
                <ShieldCheck className="w-4 h-4" />
                Protected Administrator Console
              </div>
              <h1 className="text-2xl font-display font-extrabold text-[#14192E] dark:text-white">
                Connect Google Account &amp; Google Drive
              </h1>
              <p className="text-sm text-[#5C6580] dark:text-[#A3ADD0] leading-relaxed">
                Sign in with your authorized administrator Google account to manage Firestore marketplace listings, upload Android App Bundles (.aab), generate compatible APK sets, and store private packages in your Google Drive.
              </p>
            </div>

            {user && !isAdmin && (
              <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1">
                <div className="font-semibold">Access Restricted</div>
                <p>
                  Signed in as <span className="font-mono">{user.email}</span>, which does not have administrator privileges. Sign in with the authorized administrator account ({BOOTSTRAPPED_ADMIN_EMAIL}).
                </p>
              </div>
            )}

            {user && isAdmin && !driveAccessToken && (
              <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
                Your administrator identity is active, but Google Drive access tokens are kept strictly in memory for security. Reconnect with Google to authorize live Google Drive storage access for this session.
              </div>
            )}

            {authError && (
              <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {authError}
              </div>
            )}

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#0D131F] border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200">What connecting unlocks:</div>
              <div>· Select or create your private DroidHub storage folder in Google Drive</div>
              <div>· Upload original .aab bundles and generated .apk / .apks packages</div>
              <div>· Inspect Drive storage quota and verify file integrity via SHA-256</div>
              <div>· Publish, unpublish, and manage applications stored in Firestore</div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3 pt-1">
              <GoogleSignInButton
                onClick={() => void handleGoogleSignIn()}
                disabled={signingIn}
                label={signingIn ? 'Connecting Google Drive...' : 'Sign in with Google'}
                className="w-full sm:w-auto"
              />
              {user && (
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Sign out
                </button>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  const publishedCount = apps.filter((a) => a.published).length;
  const publicViewsCount = publicAnalytics.filter((e) => e.eventType === 'app_view').length;
  const publicInstallClicksCount = publicAnalytics.filter((e) => e.eventType === 'install_click').length;
  const publicDownloadSuccessEvents = publicAnalytics.filter((e) => e.eventType === 'download_success');
  const publicDownloadFailedEvents = publicAnalytics.filter((e) => e.eventType === 'download_failed');
  const publicDownloadEvents = publicAnalytics.filter(
    (e) => e.eventType === 'download_success' || e.eventType === 'download_failed',
  );
  const totalDownloads = Math.max(
    apps.reduce((sum, a) => sum + (a.downloadCount || 0), 0),
    publicDownloadSuccessEvents.length,
  );
  const driveUsagePct =
    driveQuota && driveQuota.limitBytes > 0
      ? Math.min(100, Math.round((driveQuota.usageBytes / driveQuota.limitBytes) * 100))
      : 0;

  return (
    <div className="min-h-screen flex bg-[#F3F5FC] dark:bg-[#0A0D1A] text-[#14192E] dark:text-[#F1F4FF]">
      {/* Sidebar Navigation */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-white/85 dark:border-indigo-950/70 bg-white/80 dark:bg-[#0E1326]/90 backdrop-blur-xl">
        <div className="h-16 px-5 flex items-center justify-between border-b border-[#E6EAF8] dark:border-indigo-950/70">
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="text-base font-display font-extrabold tracking-[0.04em] text-[#14192E] dark:text-white cursor-pointer"
          >
            DROIDHUB
          </button>
          <span className="text-[11px] font-mono text-[#6D5CE7] dark:text-[#A699FF] font-semibold">Admin</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#ECE8FF] dark:bg-[#231F52] text-[#5B4AD8] dark:text-[#BDB2FF] font-semibold'
                    : 'text-[#5C6580] dark:text-[#98A3C7] hover:bg-[#F1F3FC] dark:hover:bg-[#171E3B] hover:text-[#14192E] dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E6EAF8] dark:border-indigo-950/70 space-y-3">
          <div className="text-xs min-w-0">
            <div className="font-bold text-[#14192E] dark:text-white truncate">
              {user.displayName || 'Administrator'}
            </div>
            <div className="font-mono text-[11px] text-[#6D7694] dark:text-[#8E99BF] truncate">
              {user.email}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToMarketplace}
              className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-full border border-[#D4DAF0] dark:border-indigo-900 text-[#1D2445] dark:text-[#E1E6FF] hover:bg-white dark:hover:bg-[#19203E] cursor-pointer"
            >
              Storefront
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-1.5 rounded-full border border-[#D4DAF0] dark:border-indigo-900 text-[#5C6580] dark:text-[#B9C2E3] cursor-pointer"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="p-1.5 rounded-full border border-[#D4DAF0] dark:border-indigo-900 text-[#5C6580] dark:text-[#B9C2E3] hover:text-rose-500 cursor-pointer"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Admin Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Breadcrumb Bar */}
        <header className="h-16 px-6 dh-glass-nav flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-[#7C86A6] hidden sm:inline">Admin</span>
            <span className="text-[#7C86A6] hidden sm:inline">/</span>
            <span className="font-display font-extrabold text-[#14192E] dark:text-white truncate">
              {NAV_ITEMS.find((n) => n.id === section)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadAdminWorkspace()}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-full border border-[#D4DAF0] dark:border-indigo-900 bg-white/80 dark:bg-[#141A33] text-[#3C4563] dark:text-[#C5CEEE] hover:bg-white dark:hover:bg-[#1C2344] whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setSection('uploads')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors whitespace-nowrap shadow-[0_8px_20px_-8px_rgba(22,27,51,0.45)] cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload .aab
            </button>
          </div>
        </header>

        {/* Mobile Admin Nav Tabs */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto px-4 py-2.5 border-b border-[#E6EAF8] dark:border-indigo-950/70 bg-white/75 dark:bg-[#0E1326]">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap shrink-0 ${
                section === item.id
                  ? 'bg-[#161B33] dark:bg-[#6D5CE7] text-white'
                  : 'text-[#5C6580] dark:text-[#A3ADD0] hover:bg-[#ECEFFC] dark:hover:bg-[#1A2142]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {driveError && (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{driveError}</span>
            </div>
          )}
          {driveBanner && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{driveBanner}</span>
            </div>
          )}
          {legacyAppsNeedingRebuild.length > 0 && driveSettings && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 max-w-3xl">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {legacyAppsNeedingRebuild.length} existing app(s) need Google bundletool binary compilation
                  </div>
                  <p className="mt-0.5 opacity-90">
                    Apps uploaded before DroidHub&apos;s Google bundletool + aapt2 compiler was enabled cannot be parsed by Android PackageInstaller. Click once to automatically recompile them from their original <code className="font-mono">.aab</code> in Google Drive.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(rebuildingAppId)}
                onClick={() => void handleRebuildAllLegacyApps()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rebuildingAppId ? 'animate-spin' : ''}`} />
                {rebuildingAppId ? 'Rebuilding with bundletool...' : 'Rebuild with Google bundletool'}
              </button>
            </div>
          )}

          {/* 1. DASHBOARD OVERVIEW */}
          {section === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Applications</div>
                  <div className="text-2xl font-display font-bold tabular-nums mt-1">{apps.length}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {publishedCount} published · {apps.length - publishedCount} draft
                  </div>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Tracked Drive Files</div>
                  <div className="text-2xl font-display font-bold tabular-nums mt-1">{driveFiles.length}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {driveFiles.filter((f) => f.syncStatus === 'synced').length} synced
                  </div>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Public Downloads</div>
                  <div className="text-2xl font-display font-bold tabular-nums mt-1">
                    {totalDownloads.toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {publicViewsCount} views · {publicInstallClicksCount} install clicks
                  </div>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Google Drive Storage</div>
                  <div className="text-2xl font-display font-bold tabular-nums mt-1">
                    {driveQuota ? formatBytes(driveQuota.usageBytes) : '—'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {driveQuota && driveQuota.limitBytes > 0
                      ? `of ${formatBytes(driveQuota.limitBytes)} (${driveUsagePct}%)`
                      : 'Drive quota connected'}
                  </div>
                </div>
              </div>

              {/* Storage Setup Callout if Drive root not initialized */}
              {!driveSettings ? (
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-display font-bold">Initialize Google Drive Storage Hierarchy</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
                      Create or select your root <code className="font-mono">DroidHub/</code> folder so DroidHub can automatically organize <code className="font-mono">Original_AAB/</code> and <code className="font-mono">Generated_APK/</code> artifacts.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('drive')}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Configure Google Drive
                  </button>
                </div>
              ) : (
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex items-center gap-3">
                    <Cloud className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        Active Drive Root: {driveSettings.rootFolderName}
                      </div>
                      <div className="font-mono text-slate-500 dark:text-slate-400">
                        Original_AAB: {driveSettings.originalAabFolderId} · Generated_APK: {driveSettings.generatedApkFolderId}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('uploads')}
                    className="px-3.5 py-2 font-semibold rounded-lg bg-slate-900 dark:bg-emerald-600 text-white hover:bg-slate-800 dark:hover:bg-emerald-700"
                  >
                    Upload New .aab Release
                  </button>
                </div>
              )}

              {/* Recent AAB Uploads */}
              <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-display font-bold">Recent AAB Upload Activity</h2>
                  <button
                    type="button"
                    onClick={() => setSection('queue')}
                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    View Full Queue
                  </button>
                </div>
                {uploads.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No .aab files uploaded yet. Open AAB Uploads to upload your first Android App Bundle.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-2.5 px-4 font-semibold">Application</th>
                          <th className="py-2.5 px-4 font-semibold">Bundle File</th>
                          <th className="py-2.5 px-4 font-semibold">Version</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Artifacts</th>
                          <th className="py-2.5 px-4 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {uploads.slice(0, 6).map((u) => (
                          <tr key={u.id}>
                            <td className="py-2.5 px-4 font-medium">{u.appName}</td>
                            <td className="py-2.5 px-4 font-mono text-[11px]">{u.fileName}</td>
                            <td className="py-2.5 px-4 font-mono tabular-nums">
                              {u.versionName ? `v${u.versionName} (${u.versionCode})` : '—'}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right">{u.artifactsGenerated}</td>
                            <td className="py-2.5 px-4 font-medium capitalize">
                              <span
                                className={
                                  u.status === 'completed'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : u.status === 'failed'
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                }
                              >
                                {u.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. APPLICATIONS MANAGEMENT */}
          {section === 'applications' && (
            <div className="space-y-4">
              {apps.length > 0 && (
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Zero-Login Public Delivery:</span>{' '}
                    Ensure all pre-generated APK sets in Google Drive are readable by DroidHub&apos;s extraction server (Original <code className="font-mono">.aab</code> bundles stay 100% private).
                  </div>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleEnablePublicApkDelivery()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    {driveBusy ? 'Enabling...' : 'Enable Public APK Delivery'}
                  </button>
                </div>
              )}
              <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
                {apps.length === 0 ? (
                  <div className="p-10 text-center space-y-3">
                    <Package className="w-8 h-8 text-slate-400 mx-auto" />
                    <div className="text-sm font-semibold">No applications in Firestore yet</div>
                    <p className="text-xs text-slate-500">Upload an Android App Bundle (.aab) to register your first application.</p>
                    <button
                      type="button"
                      onClick={() => setSection('uploads')}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      Go to AAB Uploads
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Application</th>
                          <th className="py-3 px-4 font-semibold">Category</th>
                          <th className="py-3 px-4 font-semibold">Latest Version</th>
                          <th className="py-3 px-4 font-semibold">ABIs</th>
                          <th className="py-3 px-4 font-semibold text-right">Downloads</th>
                          <th className="py-3 px-4 font-semibold">Visibility</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {apps.map((a) => (
                          <tr key={a.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3">
                                <AppIcon src={a.iconUrl} name={a.name} size="sm" />
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {a.name}
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-500 truncate">{a.packageName}</div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4">{a.categoryName}</td>
                            <td className="py-3 px-4 font-mono tabular-nums">
                              v{a.latestVersionName} ({a.latestVersionCode})
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px]">
                              {a.supportedAbis.join(', ') || 'Universal'}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-right">
                              {a.downloadCount.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 font-medium">
                              <span
                                className={
                                  a.published
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {a.published ? 'Published' : 'Draft'}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={Boolean(rebuildingAppId)}
                                  onClick={() => void handleRebuildAppWithBundletool(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                                  title="Recompile APKs from Original_AAB in Google Drive using official Google bundletool + aapt2"
                                >
                                  <RefreshCw className={`w-3.5 h-3.5 ${rebuildingAppId === a.id ? 'animate-spin' : ''}`} />
                                  {rebuildingAppId === a.id ? 'Rebuilding...' : 'Rebuild APKs'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleTogglePublish(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
                                  title={a.published ? 'Unpublish' : 'Publish'}
                                >
                                  {a.published ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                  {a.published ? 'Unpublish' : 'Publish'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingApp({ ...a })}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  title="Edit metadata"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({
                                      open: true,
                                      title: `Delete "${a.name}"?`,
                                      description: `This will permanently remove "${a.name}" (${a.packageName}), its version history, and artifact metadata from Firestore. Files in Google Drive can be removed separately in the Google Drive tab.`,
                                      confirmLabel: 'Delete Application',
                                      destructive: true,
                                      action: async () => {
                                        await deleteApplicationRecord(a.id, a.name);
                                        await Promise.all([loadAdminWorkspace(), onCatalogUpdated()]);
                                      },
                                    })
                                  }
                                  className="p-1.5 rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                                  title="Delete application"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Edit Metadata Modal */}
              {editingApp && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
                  <div className="w-full max-w-xl rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                    <h3 className="text-base font-display font-bold">Edit Application Metadata</h3>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">Name</span>
                        <input
                          type="text"
                          value={editingApp.name}
                          onChange={(e) => setEditingApp({ ...editingApp, name: e.target.value })}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">Developer</span>
                        <input
                          type="text"
                          value={editingApp.developer}
                          onChange={(e) => setEditingApp({ ...editingApp, developer: e.target.value })}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </label>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">Category</span>
                        <select
                          value={editingApp.categoryId}
                          onChange={(e) => setEditingApp({ ...editingApp, categoryId: e.target.value })}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">Icon URL</span>
                        <input
                          type="text"
                          value={editingApp.iconUrl}
                          onChange={(e) => setEditingApp({ ...editingApp, iconUrl: e.target.value })}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">Short Description</span>
                      <input
                        type="text"
                        value={editingApp.shortDescription}
                        onChange={(e) => setEditingApp({ ...editingApp, shortDescription: e.target.value })}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">Full Description</span>
                      <textarea
                        rows={4}
                        value={editingApp.description}
                        onChange={(e) => setEditingApp({ ...editingApp, description: e.target.value })}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </label>
                    <div className="flex justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setEditingApp(null)}
                        className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={editSaving}
                        onClick={() => void handleSaveEditApp()}
                        className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        {editSaving ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. AAB UPLOAD STUDIO */}
          {section === 'uploads' && (
            <AdminUploadStudio
              apps={apps}
              categories={categories}
              driveSettings={driveSettings}
              driveAccessToken={driveAccessToken}
              onRequireDriveSetup={() => setSection('drive')}
              onReleaseSaved={async () => {
                await Promise.all([loadAdminWorkspace(), onCatalogUpdated()]);
              }}
            />
          )}

          {/* 4. VERSIONS */}
          {section === 'versions' && (
            <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-display font-bold">Published &amp; Indexed Application Versions</h2>
              </div>
              {apps.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No versions indexed yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Application</th>
                        <th className="py-3 px-4 font-semibold">Package Name</th>
                        <th className="py-3 px-4 font-semibold">Version</th>
                        <th className="py-3 px-4 font-semibold">Min / Target SDK</th>
                        <th className="py-3 px-4 font-semibold">Signing Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {apps.map((a) => (
                        <tr key={a.id}>
                          <td className="py-3 px-4 font-semibold">{a.name}</td>
                          <td className="py-3 px-4 font-mono text-[11px]">{a.packageName}</td>
                          <td className="py-3 px-4 font-mono tabular-nums">
                            v{a.latestVersionName} ({a.latestVersionCode})
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums">
                            API {a.minSdkVersion} / API {a.targetSdkVersion}
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{a.signingSummary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 5. PROCESSING QUEUE */}
          {section === 'queue' && (
            <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-display font-bold">AAB Processing &amp; Upload Queue</h2>
              </div>
              {uploads.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No AAB processing jobs recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Bundle File</th>
                        <th className="py-3 px-4 font-semibold">App / Package</th>
                        <th className="py-3 px-4 font-semibold text-right">Size</th>
                        <th className="py-3 px-4 font-semibold">SHA-256</th>
                        <th className="py-3 px-4 font-semibold text-right">APK Sets</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {uploads.map((job) => (
                        <tr key={job.id}>
                          <td className="py-3 px-4 font-mono text-[11px]">{job.fileName}</td>
                          <td className="py-3 px-4">
                            <div className="font-semibold">{job.appName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{job.packageName || job.errorMessage}</div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right">{formatBytes(job.fileSize)}</td>
                          <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                            {job.sha256 ? `${job.sha256.slice(0, 14)}...` : '—'}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right">{job.artifactsGenerated}</td>
                          <td className="py-3 px-4 font-semibold capitalize">
                            <span
                              className={
                                job.status === 'completed'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : job.status === 'failed'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-amber-600 dark:text-amber-400'
                              }
                            >
                              {job.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 6. GOOGLE DRIVE INTEGRATION CONSOLE */}
          {section === 'drive' && (
            <div className="space-y-6">
              {/* Storage Quota & Root Config */}
              <div className="grid lg:grid-cols-2 gap-6">
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-display font-bold">Google Drive Storage Usage</h2>
                    <span className="text-xs font-mono text-slate-500">{driveQuota?.userEmail || user.email}</span>
                  </div>
                  {driveQuota ? (
                    <div className="space-y-3">
                      <div className="flex justify-between text-xs font-mono tabular-nums">
                        <span>Used: {formatBytes(driveQuota.usageBytes)}</span>
                        <span>
                          Limit: {driveQuota.limitBytes > 0 ? formatBytes(driveQuota.limitBytes) : 'Unlimited'}
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-emerald-600" style={{ width: `${driveUsagePct}%` }} />
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        In Drive: {formatBytes(driveQuota.usageInDriveBytes)} · In Trash:{' '}
                        {formatBytes(driveQuota.usageInTrashBytes)}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">Loading live Google Drive quota...</p>
                  )}
                </div>

                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                  <h2 className="text-base font-display font-bold">Root DroidHub Storage Folder</h2>
                  {driveSettings && (
                    <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 text-xs space-y-1">
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                        Connected Root: {driveSettings.rootFolderName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        Root ID: {driveSettings.rootFolderId}
                      </div>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Create / Reuse Named Folder
                      </label>
                      <input
                        type="text"
                        value={customRootName}
                        onChange={(e) => setCustomRootName(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={() => void handleInitializeDriveRoot(false)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        Initialize Folder
                      </button>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Or Select Existing Drive Folder
                      </label>
                      <select
                        value={selectedExistingFolderId}
                        onChange={(e) => setSelectedExistingFolderId(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="">Choose a Drive folder...</option>
                        {driveFolders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={driveBusy || !selectedExistingFolderId}
                        onClick={() => void handleInitializeDriveRoot(true)}
                        className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Use Selected Folder
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Tracked Drive Files Table + Integrity Verification */}
              <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-display font-bold">Tracked Google Drive Files</h2>
                    <p className="text-xs text-slate-500">
                      Original .aab files under Original_AAB remain private; Generated_APK files power zero-login device extraction.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={driveBusy || (driveFiles.length === 0 && apps.length === 0)}
                      onClick={() => void handleEnablePublicApkDelivery()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Cloud className="w-4 h-4" />
                      {driveBusy ? 'Syncing...' : 'Enable Public APK Delivery'}
                    </button>
                    <button
                      type="button"
                      disabled={driveBusy || driveFiles.length === 0}
                      onClick={() => void handleVerifyAllDriveFiles()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      Verify Drive Integrity
                    </button>
                  </div>
                </div>

                {driveFiles.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No files uploaded to Google Drive by DroidHub yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-2.5 px-4 font-semibold">Drive Path</th>
                          <th className="py-2.5 px-4 font-semibold">Role</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Size</th>
                          <th className="py-2.5 px-4 font-semibold">Drive File ID</th>
                          <th className="py-2.5 px-4 font-semibold">Sync Status</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {driveFiles.map((df) => (
                          <tr key={df.id}>
                            <td className="py-2.5 px-4 font-mono text-[11px]">{df.drivePath}</td>
                            <td className="py-2.5 px-4">
                              {df.fileRole === 'original_aab' ? 'Original AAB' : 'Generated APK'}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                              {formatBytes(df.fileSize)}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">{df.driveFileId}</td>
                            <td className="py-2.5 px-4 font-semibold capitalize">
                              <span
                                className={
                                  df.syncStatus === 'synced'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }
                              >
                                {df.syncStatus}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    open: true,
                                    title: `Delete "${df.fileName}" from Google Drive?`,
                                    description: `This will permanently delete "${df.drivePath}" (Drive ID: ${df.driveFileId}) from your Google Drive account and remove its tracking record. This action cannot be undone.`,
                                    confirmLabel: 'Delete from Drive',
                                    destructive: true,
                                    action: async () => {
                                      if (!driveAccessToken) {
                                        throw new Error('Google Drive session expired. Please sign in again.');
                                      }
                                      await deleteDriveFileClient(driveAccessToken, df.driveFileId);
                                      await deleteDriveFileRegistryDoc(df.id);
                                      await createAuditLog(
                                        'DRIVE_FILE_DELETED',
                                        'google_drive_file',
                                        df.driveFileId,
                                        `Deleted ${df.drivePath} from Google Drive.`,
                                      );
                                      await loadAdminWorkspace();
                                    },
                                  })
                                }
                                className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                                title="Delete file from Google Drive"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7. DOWNLOAD LOGS (Public Anonymous + Authenticated) */}
          {section === 'downloads' && (
            <div className="space-y-6">
              <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-display font-bold">Public Device-Specific Download Events</h2>
                    <p className="text-xs text-slate-500">
                      Captured automatically for all visitors without requiring sign-in.
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500">
                    {publicDownloadSuccessEvents.length} success · {publicDownloadFailedEvents.length} failed
                  </span>
                </div>
                {publicDownloadEvents.length === 0 && downloadLogs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No public or authenticated download events recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Application</th>
                          <th className="py-3 px-4 font-semibold">Extracted Package</th>
                          <th className="py-3 px-4 font-semibold">Matched ABI</th>
                          <th className="py-3 px-4 font-semibold">Device / OS</th>
                          <th className="py-3 px-4 font-semibold text-right">Size</th>
                          <th className="py-3 px-4 font-semibold">Outcome</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {publicDownloadEvents.map((ev) => (
                          <tr key={ev.id}>
                            <td className="py-3 px-4 font-semibold">
                              {ev.appName} <span className="font-mono text-slate-500">v{ev.appVersion}</span>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px]">{ev.artifactName || '—'}</td>
                            <td className="py-3 px-4 font-mono">{ev.selectedAbi}</td>
                            <td className="py-3 px-4">
                              {ev.deviceModel} (Android {ev.androidVersion} · API {ev.apiLevel || '?'})
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-right">
                              {formatBytes(ev.fileSize)}
                            </td>
                            <td className="py-3 px-4 font-semibold">
                              <span
                                className={
                                  ev.eventType === 'download_success'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }
                              >
                                {ev.eventType === 'download_success' ? 'Success' : 'Failed'}
                              </span>
                            </td>
                          </tr>
                        ))}
                        {publicDownloadEvents.length === 0 &&
                          downloadLogs.map((dl) => (
                            <tr key={dl.id}>
                              <td className="py-3 px-4 font-semibold">
                                {dl.appName} <span className="font-mono text-slate-500">v{dl.versionName}</span>
                              </td>
                              <td className="py-3 px-4 font-mono text-[11px]">{dl.artifactName}</td>
                              <td className="py-3 px-4 font-mono">{dl.abi}</td>
                              <td className="py-3 px-4">
                                {dl.deviceModel} (Android {dl.androidVersion})
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right">
                                {formatBytes(dl.fileSize)}
                              </td>
                              <td className="py-3 px-4 capitalize font-medium">{dl.status}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 8. ANALYTICS */}
          {section === 'analytics' && (() => {
            const abiCounts = new Map<string, number>();
            const osCounts = new Map<string, number>();
            for (const ev of publicDownloadSuccessEvents) {
              const abiKey = ev.selectedAbi || 'unknown';
              abiCounts.set(abiKey, (abiCounts.get(abiKey) || 0) + 1);
              const osKey = ev.androidVersion ? `Android ${ev.androidVersion}` : 'Unknown OS';
              osCounts.set(osKey, (osCounts.get(osKey) || 0) + 1);
            }
            const abiEntries = Array.from(abiCounts.entries()).sort((a, b) => b[1] - a[1]);
            const osEntries = Array.from(osCounts.entries()).sort((a, b) => b[1] - a[1]);
            const maxAbi = Math.max(1, ...abiEntries.map((x) => x[1]));
            const maxOs = Math.max(1, ...osEntries.map((x) => x[1]));

            return (
              <div className="space-y-6">
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                    <div className="text-xs text-slate-500 dark:text-slate-400">App Page Views</div>
                    <div className="text-2xl font-display font-bold tabular-nums mt-1">{publicViewsCount}</div>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Install Clicks</div>
                    <div className="text-2xl font-display font-bold tabular-nums mt-1">{publicInstallClicksCount}</div>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Successful Downloads</div>
                    <div className="text-2xl font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
                      {publicDownloadSuccessEvents.length}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Failed Downloads</div>
                    <div className="text-2xl font-display font-bold tabular-nums text-red-600 dark:text-red-400 mt-1">
                      {publicDownloadFailedEvents.length}
                    </div>
                  </div>
                </div>

                <div className="grid lg:grid-cols-2 gap-6">
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                    <h2 className="text-sm font-display font-bold">Downloads by Selected Architecture (ABI)</h2>
                    {abiEntries.length === 0 ? (
                      <p className="text-xs text-slate-500">No architecture download metrics recorded yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {abiEntries.map(([abiKey, count]) => (
                          <div key={abiKey} className="space-y-1">
                            <div className="flex justify-between text-xs font-mono">
                              <span>{abiKey}</span>
                              <span className="tabular-nums text-slate-500">{count}</span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full bg-emerald-600"
                                style={{ width: `${Math.round((count / maxAbi) * 100)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                    <h2 className="text-sm font-display font-bold">Downloads by Android Version</h2>
                    {osEntries.length === 0 ? (
                      <p className="text-xs text-slate-500">No Android OS version metrics recorded yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {osEntries.map(([osKey, count]) => (
                          <div key={osKey} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-medium">{osKey}</span>
                              <span className="font-mono tabular-nums text-slate-500">{count}</span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full bg-sky-600"
                                style={{ width: `${Math.round((count / maxOs) * 100)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid lg:grid-cols-2 gap-6">
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                    <h2 className="text-sm font-display font-bold">Top Applications by Downloads</h2>
                    {apps.length === 0 ? (
                      <p className="text-xs text-slate-500">Publish applications to view download distribution.</p>
                    ) : (
                      <div className="space-y-3">
                        {[...apps]
                          .map((a) => ({
                            ...a,
                            effectiveDownloads: Math.max(
                              a.downloadCount || 0,
                              publicDownloadSuccessEvents.filter((e) => e.appId === a.id).length,
                            ),
                          }))
                          .sort((a, b) => b.effectiveDownloads - a.effectiveDownloads)
                          .slice(0, 8)
                          .map((a, _idx, arr) => {
                            const maxDl = Math.max(1, ...arr.map((x) => x.effectiveDownloads));
                            const pct = Math.round((a.effectiveDownloads / maxDl) * 100);
                            return (
                              <div key={a.id} className="space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="font-medium truncate">{a.name}</span>
                                  <span className="font-mono tabular-nums text-slate-500">
                                    {a.effectiveDownloads}
                                  </span>
                                </div>
                                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                    <h2 className="text-sm font-display font-bold">Catalog Coverage by Category</h2>
                    <div className="space-y-2.5 text-xs">
                      {categories.map((cat) => {
                        const count = apps.filter((a) => a.categoryId === cat.id).length;
                        return (
                          <div
                            key={cat.id}
                            className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-0"
                          >
                            <span>{cat.name}</span>
                            <span className="font-mono tabular-nums text-slate-500">{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 9. SETTINGS, CATEGORIES & AUDIT LOGS */}
          {section === 'settings' && (
            <div className="space-y-6">
              <div className="grid lg:grid-cols-2 gap-6">
                {/* Category Manager */}
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                  <h2 className="text-sm font-display font-bold">Manage Marketplace Categories</h2>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newCatName.trim()) return;
                      await createCategory(newCatName, newCatDesc, categories.length + 1);
                      setNewCatName('');
                      setNewCatDesc('');
                      await Promise.all([loadAdminWorkspace(), onCatalogUpdated()]);
                    }}
                    className="space-y-3"
                  >
                    <input
                      type="text"
                      required
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="New category name (e.g., Developer Tools)"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="text"
                      value={newCatDesc}
                      onChange={(e) => setNewCatDesc(e.target.value)}
                      placeholder="Short category description"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      Add Category
                    </button>
                  </form>
                </div>

                {/* Signing & Architecture Documentation */}
                <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-3 text-xs">
                  <h2 className="text-sm font-display font-bold">Signing Key Governance</h2>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    <strong>Upload Keys vs. Play App Signing Keys:</strong> Developers sign Android App Bundles (.aab) with an Upload Key to prove authenticity during submission. In production distribution, final APK splits are signed using the authorized App Signing Key stored in encrypted server-side KMS/HSM—never exposed to frontend clients and never replaced with arbitrary keys.
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    <strong>Security Boundary:</strong> DroidHub validates ZIP/AAB structure and decodes AAPT2 manifest metadata statically without executing uploaded code. Malware scanning is not claimed unless an external scanning engine is explicitly integrated.
                  </p>
                </div>
              </div>

              {/* Immutable Audit Trail */}
              <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-sm font-display font-bold">Immutable Admin Audit Trail</h2>
                </div>
                {auditLogs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">No audit entries recorded yet.</div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {auditLogs.slice(0, 20).map((log) => (
                      <div key={log.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 mr-2">
                            {log.action}
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">{log.summary}</span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">{log.actorEmail}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mandatory Confirmation Modal for Destructive Actions */}
      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        destructive={confirmState?.destructive}
        busy={confirmBusy}
        onConfirm={() => void executeConfirmedAction()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
