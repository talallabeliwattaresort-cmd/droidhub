import { useCallback, useEffect, useState } from 'react';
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
  adminApiFetch,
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
  fetchAuditLogsAdmin,
  fetchCategories,
  fetchDownloadLogsAdmin,
  fetchDriveFilesAdmin,
  fetchDriveSettings,
  saveDriveSettings,
  updateApplicationMetadata,
  updateDriveFileSyncStatus,
} from '../lib/firestoreStore.ts';
import {
  formatBytes,
  type AabUploadJobDoc,
  type ApplicationDoc,
  type AuditLogDoc,
  type CategoryDoc,
  type DownloadLogDoc,
  type GoogleDriveFileDoc,
  type PlatformSettingsDoc,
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

interface DriveQuota {
  userEmail: string;
  userDisplayName: string;
  limitBytes: number;
  usageBytes: number;
  usageInDriveBytes: number;
  usageInTrashBytes: number;
}

interface DriveFolderItem {
  id: string;
  name: string;
  modifiedTime?: string;
}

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
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);

  const [driveQuota, setDriveQuota] = useState<DriveQuota | null>(null);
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

  const isAdmin = isBootstrappedAdminUser(user);
  const needsAuth = !user || !isAdmin || !driveAccessToken;

  const loadAdminWorkspace = useCallback(async () => {
    if (!user || !isAdmin || !driveAccessToken) return;
    setLoadingData(true);
    setDriveError(null);
    try {
      await ensureDefaultCategories();
      const [allApps, cats, settings, uploadJobs, trackedDrive, dlLogs, audits] = await Promise.all([
        fetchAllApplicationsAdmin(),
        fetchCategories(),
        fetchDriveSettings(),
        fetchAabUploadsAdmin(),
        fetchDriveFilesAdmin(),
        fetchDownloadLogsAdmin(),
        fetchAuditLogsAdmin(),
      ]);
      setApps(allApps);
      setCategories(cats);
      setDriveSettings(settings);
      setUploads(uploadJobs);
      setDriveFiles(trackedDrive);
      setDownloadLogs(dlLogs);
      setAuditLogs(audits);

      // Fetch real Google Drive quota and folders
      const [quotaRes, foldersRes] = await Promise.all([
        adminApiFetch('/api/admin/drive/quota'),
        adminApiFetch('/api/admin/drive/folders'),
      ]);
      if (quotaRes.ok) {
        setDriveQuota((await quotaRes.json()) as DriveQuota);
      }
      if (foldersRes.ok) {
        const fData = (await foldersRes.json()) as { folders?: DriveFolderItem[] };
        setDriveFolders(fData.folders || []);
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
    setDriveBusy(true);
    setDriveError(null);
    setDriveBanner(null);
    try {
      const res = await adminApiFetch('/api/admin/drive/init-root', {
        method: 'POST',
        body: JSON.stringify(
          useExisting && selectedExistingFolderId
            ? { existingRootFolderId: selectedExistingFolderId }
            : { rootFolderName: customRootName.trim() || 'DroidHub' },
        ),
      });
      const data = (await res.json()) as {
        rootFolderId?: string;
        rootFolderName?: string;
        originalAabFolderId?: string;
        generatedApkFolderId?: string;
        error?: string;
      };
      if (!res.ok || !data.rootFolderId || !data.originalAabFolderId || !data.generatedApkFolderId) {
        throw new Error(data.error || 'Could not initialize Google Drive folder hierarchy.');
      }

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
    if (driveFiles.length === 0) return;
    setDriveBusy(true);
    setDriveError(null);
    setDriveBanner(null);
    try {
      const res = await adminApiFetch('/api/admin/drive/verify', {
        method: 'POST',
        body: JSON.stringify({ fileIds: driveFiles.map((f) => f.driveFileId) }),
      });
      const data = (await res.json()) as {
        statuses?: Record<string, { status: 'synced' | 'missing' | 'deleted' }>;
        error?: string;
      };
      if (!res.ok || !data.statuses) {
        throw new Error(data.error || 'Drive integrity verification failed.');
      }

      let missingCount = 0;
      for (const fileRec of driveFiles) {
        const result = data.statuses[fileRec.driveFileId];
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
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F17]">
        <div className="text-sm text-slate-500 dark:text-slate-400">Checking administrator session...</div>
      </div>
    );
  }

  // Mandatory Styled Signed-Out / Re-Auth Connect Screen (Zero Fake Data)
  if (needsAuth) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] flex flex-col">
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to DroidHub Store
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            aria-label="Toggle theme"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-2xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-8 space-y-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                Protected Administrator Console
              </div>
              <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
                Connect Google Account &amp; Google Drive
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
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
  const totalDownloads = apps.reduce((sum, a) => sum + (a.downloadCount || 0), 0);
  const driveUsagePct =
    driveQuota && driveQuota.limitBytes > 0
      ? Math.min(100, Math.round((driveQuota.usageBytes / driveQuota.limitBytes) * 100))
      : 0;

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Sidebar Navigation */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420]">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="text-lg font-display font-extrabold tracking-tight text-slate-900 dark:text-white"
          >
            DroidHub
          </button>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Admin</span>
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
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="text-xs min-w-0">
            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.displayName || 'Administrator'}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {user.email}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToMarketplace}
              className="flex-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Storefront
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600"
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
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 hidden sm:inline">Admin</span>
            <span className="text-slate-400 hidden sm:inline">/</span>
            <span className="font-display font-bold text-slate-900 dark:text-white truncate">
              {NAV_ITEMS.find((n) => n.id === section)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadAdminWorkspace()}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setSection('uploads')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload .aab
            </button>
          </div>
        </header>

        {/* Mobile Admin Nav Tabs */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420]">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                section === item.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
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
                  <div className="text-xs text-slate-500 dark:text-slate-400">Recorded Downloads</div>
                  <div className="text-2xl font-display font-bold tabular-nums mt-1">
                    {totalDownloads.toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {downloadLogs.length} verified log events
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
                      Private files stored under Original_AAB and Generated_APK with SHA-256 tracking.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={driveBusy || driveFiles.length === 0}
                    onClick={() => void handleVerifyAllDriveFiles()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    Verify Drive Integrity
                  </button>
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
                                      const res = await adminApiFetch(
                                        `/api/admin/drive/files/${encodeURIComponent(df.driveFileId)}`,
                                        { method: 'DELETE' },
                                      );
                                      if (!res.ok) {
                                        const err = (await res.json().catch(() => ({}))) as { error?: string };
                                        throw new Error(err.error || 'Failed to delete Drive file.');
                                      }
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

          {/* 7. DOWNLOAD LOGS */}
          {section === 'downloads' && (
            <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-display font-bold">Verified Download Logs</h2>
              </div>
              {downloadLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No download logs recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#0D131F] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Application</th>
                        <th className="py-3 px-4 font-semibold">Artifact</th>
                        <th className="py-3 px-4 font-semibold">ABI</th>
                        <th className="py-3 px-4 font-semibold">Device</th>
                        <th className="py-3 px-4 font-semibold text-right">Size</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {downloadLogs.map((dl) => (
                        <tr key={dl.id}>
                          <td className="py-3 px-4 font-semibold">
                            {dl.appName} <span className="font-mono text-slate-500">v{dl.versionName}</span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px]">{dl.artifactName}</td>
                          <td className="py-3 px-4 font-mono">{dl.abi}</td>
                          <td className="py-3 px-4">
                            {dl.deviceModel} (Android {dl.androidVersion})
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right">{formatBytes(dl.fileSize)}</td>
                          <td className="py-3 px-4 capitalize font-medium">{dl.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 8. ANALYTICS */}
          {section === 'analytics' && (
            <div className="grid lg:grid-cols-2 gap-6">
              <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                <h2 className="text-sm font-display font-bold">Top Applications by Downloads</h2>
                {apps.length === 0 ? (
                  <p className="text-xs text-slate-500">Publish applications to view download distribution.</p>
                ) : (
                  <div className="space-y-3">
                    {[...apps]
                      .sort((a, b) => b.downloadCount - a.downloadCount)
                      .slice(0, 8)
                      .map((a) => {
                        const maxDl = Math.max(1, ...apps.map((x) => x.downloadCount || 0));
                        const pct = Math.round(((a.downloadCount || 0) / maxDl) * 100);
                        return (
                          <div key={a.id} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-medium truncate">{a.name}</span>
                              <span className="font-mono tabular-nums text-slate-500">{a.downloadCount}</span>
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
                      <div key={cat.id} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-0">
                        <span>{cat.name}</span>
                        <span className="font-mono tabular-nums text-slate-500">{count}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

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
