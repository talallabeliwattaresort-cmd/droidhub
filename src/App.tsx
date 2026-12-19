import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  signInWithGoogleDrive,
  signOutDroidHub,
  subscribeAuthState,
} from './lib/firebase.ts';
import {
  fetchCategories,
  fetchPublishedApplications,
  fetchUserDeviceProfiles,
} from './lib/firestoreStore.ts';
import {
  detectVisitorDevice,
  detectVisitorDeviceWithClientHints,
  persistDeviceProfile,
} from './lib/deviceDetector.ts';
import {
  DEFAULT_CATEGORIES,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type CategoryDoc,
  type DeviceProfile,
} from './types/droidhub.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { PublicMarketplace } from './components/PublicMarketplace.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { DeviceProfileModal } from './components/DeviceProfileModal.tsx';
import { SmartInstallModal } from './components/SmartInstallModal.tsx';

function getInitialRoute(): 'public' | 'admin' {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return 'admin';
  }
  return 'public';
}

function getInitialDarkMode(): boolean {
  if (typeof window === 'undefined') return false;
  const saved = window.localStorage.getItem('droidhub_theme_v2');
  if (saved === 'dark') return true;
  if (saved === 'light') return false;
  return false;
}

export default function App() {
  const [route, setRoute] = useState<'public' | 'admin'>(getInitialRoute);
  const [darkMode, setDarkMode] = useState<boolean>(getInitialDarkMode);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);

  const [apps, setApps] = useState<ApplicationDoc[]>([]);
  const [categories, setCategories] = useState<CategoryDoc[]>(DEFAULT_CATEGORIES);
  const [catalogLoading, setCatalogLoading] = useState(true);

  const [device, setDevice] = useState<DeviceProfile>(() => detectVisitorDevice());
  const userSelectedDeviceRef = useRef(false);
  const [savedProfiles, setSavedProfiles] = useState<DeviceProfile[]>([]);
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);

  const [installTarget, setInstallTarget] = useState<{
    app: ApplicationDoc;
    artifacts?: ApkArtifactDoc[];
  } | null>(null);

  // Enhance device detection with High-Entropy User-Agent Client Hints where supported
  useEffect(() => {
    let active = true;
    // Do not override a user-saved manual/bundletool profile
    if (device.source === 'manual' || device.source === 'bundletool_spec') {
      userSelectedDeviceRef.current = true;
      return;
    }
    detectVisitorDeviceWithClientHints()
      .then((hintedProfile) => {
        if (active && !userSelectedDeviceRef.current) {
          setDevice(hintedProfile);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSelectDevice = useCallback((profile: DeviceProfile) => {
    userSelectedDeviceRef.current = true;
    persistDeviceProfile(profile);
    setDevice(profile);
  }, []);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('droidhub_theme_v2', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage quota errors
    }
  }, [darkMode]);

  // Listen to browser back/forward navigation between / and /admin
  useEffect(() => {
    const onPopState = () => {
      setRoute(window.location.pathname.startsWith('/admin') ? 'admin' : 'public');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateRoute = (target: 'public' | 'admin') => {
    setRoute(target);
    const nextPath = target === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsub = subscribeAuthState(({ user: authUser, driveAccessToken: token }) => {
      setUser(authUser);
      setDriveAccessToken(token);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Load saved user device profiles when signed in
  useEffect(() => {
    if (!user) {
      setSavedProfiles([]);
      return;
    }
    fetchUserDeviceProfiles()
      .then((profiles) => setSavedProfiles(profiles))
      .catch(() => {});
  }, [user]);

  const loadPublicCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const [publishedApps, cats] = await Promise.all([
        fetchPublishedApplications(),
        fetchCategories(),
      ]);
      setApps(publishedApps);
      setCategories(cats);
    } catch (err) {
      console.error('Failed to load marketplace catalog:', err);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPublicCatalog();
  }, [loadPublicCatalog]);

  const handleSignIn = async () => {
    const result = await signInWithGoogleDrive();
    setUser(result.user);
    setDriveAccessToken(result.driveAccessToken);
  };

  const handleSignOut = async () => {
    await signOutDroidHub();
    setUser(null);
    setDriveAccessToken(null);
  };

  return (
    <ErrorBoundary>
      {route === 'admin' ? (
        <AdminDashboard
          user={user}
          authReady={authReady}
          driveAccessToken={driveAccessToken}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          onBackToMarketplace={() => navigateRoute('public')}
          onCatalogUpdated={loadPublicCatalog}
        />
      ) : (
        <PublicMarketplace
          apps={apps}
          categories={categories}
          loading={catalogLoading}
          device={device}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onOpenDeviceModal={() => setDeviceModalOpen(true)}
          onOpenAdmin={() => navigateRoute('admin')}
          onInstallApp={(appObj, arts) => setInstallTarget({ app: appObj, artifacts: arts })}
        />
      )}

      <DeviceProfileModal
        open={deviceModalOpen}
        device={device}
        savedProfiles={savedProfiles}
        user={user}
        onSelectDevice={handleSelectDevice}
        onProfileSaved={(profile) => setSavedProfiles((prev) => [profile, ...prev.filter((p) => p.id !== profile.id)])}
        onClose={() => setDeviceModalOpen(false)}
      />

      <SmartInstallModal
        open={Boolean(installTarget)}
        app={installTarget?.app || null}
        preloadedArtifacts={installTarget?.artifacts}
        device={device}
        onSelectDevice={handleSelectDevice}
        onChangeDeviceClick={() => setDeviceModalOpen(true)}
        onClose={() => setInstallTarget(null)}
      />
    </ErrorBoundary>
  );
}
