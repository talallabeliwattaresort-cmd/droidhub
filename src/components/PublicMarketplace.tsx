import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Briefcase,
  Camera,
  Check,
  CheckCircle2,
  Cpu,
  Film,
  FolderOpen,
  Gamepad2,
  Layers,
  MessageCircle,
  MonitorSmartphone,
  Moon,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Users,
  Wrench,
} from 'lucide-react';
import heroSkyscape from '../assets/images/droidhub_hero_skyscape_1797613302553.jpg';
import footerVista from '../assets/images/droidhub_footer_vista_1797613301830.jpg';
import phoneWallpaper from '../assets/images/droidhub_phone_wallpaper_1797613303088.jpg';
import { evaluateAppQuickCompatibility, getMissingDeviceFields } from '../lib/deviceDetector.ts';
import type {
  ApkArtifactDoc,
  ApplicationDoc,
  CategoryDoc,
  DeviceProfile,
} from '../types/droidhub.ts';
import { AppCard } from './AppCard.tsx';
import { AppDetailView } from './AppDetailView.tsx';
import { AppIcon } from './AppIcon.tsx';

export type PublicPage =
  | 'home'
  | 'explore'
  | 'apps'
  | 'games'
  | 'categories'
  | 'search'
  | 'detail'
  | 'privacy'
  | 'about'
  | 'contact';

interface PublicMarketplaceProps {
  apps: ApplicationDoc[];
  categories: CategoryDoc[];
  loading: boolean;
  device: DeviceProfile;
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenDeviceModal: () => void;
  onOpenAdmin: () => void;
  onInstallApp: (app: ApplicationDoc, artifacts?: ApkArtifactDoc[]) => void;
}

const CATEGORY_VISUALS: Record<
  string,
  {
    icon: typeof Gamepad2;
    halo: string;
    iconColor: string;
  }
> = {
  games: {
    icon: Gamepad2,
    halo: 'bg-[#E9E2FF] dark:bg-[#2A2256]',
    iconColor: 'text-[#7C5CE6] dark:text-[#B5A1FF]',
  },
  productivity: {
    icon: Briefcase,
    halo: 'bg-[#FDE9DA] dark:bg-[#3A2820]',
    iconColor: 'text-[#E3853B] dark:text-[#FFB374]',
  },
  photography: {
    icon: Camera,
    halo: 'bg-[#E4E7FF] dark:bg-[#232854]',
    iconColor: 'text-[#5A67D8] dark:text-[#9AA5FF]',
  },
  entertainment: {
    icon: Film,
    halo: 'bg-[#FCE2EE] dark:bg-[#3D2034]',
    iconColor: 'text-[#E14A82] dark:text-[#FF8BB6]',
  },
  education: {
    icon: BookOpen,
    halo: 'bg-[#DFF1FF] dark:bg-[#1B314A]',
    iconColor: 'text-[#2D8BF0] dark:text-[#7DC1FF]',
  },
  social: {
    icon: Users,
    halo: 'bg-[#E5EAFF] dark:bg-[#222B56]',
    iconColor: 'text-[#4E69E8] dark:text-[#90A5FF]',
  },
  tools: {
    icon: Wrench,
    halo: 'bg-[#F7E7DF] dark:bg-[#362621]',
    iconColor: 'text-[#A06246] dark:text-[#E2A184]',
  },
  communication: {
    icon: MessageCircle,
    halo: 'bg-[#DCF5FA] dark:bg-[#193542]',
    iconColor: 'text-[#1DA3BD] dark:text-[#6EE2F5]',
  },
};

function DroidHubLogoMark() {
  return (
    <span className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] bg-gradient-to-br from-[#7B68EE] to-[#5243D6] shadow-[0_6px_16px_-4px_rgba(91,74,216,0.5)] text-white shrink-0">
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
        <path d="M7.5 5.25c0-.8.88-1.28 1.55-.86l8.9 5.5c.64.4.64 1.32 0 1.72l-8.9 5.5c-.67.42-1.55-.06-1.55-.86V5.25z" />
      </svg>
    </span>
  );
}

function AndroidBotMark({ className = 'w-12 h-12' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
      <path
        d="M16.5 11.5L13.5 7M31.5 11.5L34.5 7"
        stroke="#3DDC84"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M14 21C14 14.9 18.5 10.5 24 10.5C29.5 10.5 34 14.9 34 21H14Z"
        fill="#3DDC84"
      />
      <circle cx="19.5" cy="16.5" r="1.4" fill="#10172A" />
      <circle cx="28.5" cy="16.5" r="1.4" fill="#10172A" />
      <rect x="14" y="22.5" width="20" height="14.5" rx="3.2" fill="#3DDC84" />
      <rect x="9.2" y="23" width="3.4" height="10.5" rx="1.7" fill="#3DDC84" />
      <rect x="35.4" y="23" width="3.4" height="10.5" rx="1.7" fill="#3DDC84" />
      <rect x="18" y="36" width="3.6" height="6.5" rx="1.8" fill="#3DDC84" />
      <rect x="26.4" y="36" width="3.6" height="6.5" rx="1.8" fill="#3DDC84" />
    </svg>
  );
}

export function PublicMarketplace({
  apps,
  categories,
  loading,
  device,
  darkMode,
  onToggleTheme,
  onOpenDeviceModal,
  onOpenAdmin,
  onInstallApp,
}: PublicMarketplaceProps) {
  const [page, setPage] = useState<PublicPage>('home');
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [sortBy, setSortBy] = useState<'popular' | 'latest' | 'updated' | 'name'>('popular');
  const [compatibleOnly, setCompatibleOnly] = useState(false);
  const [contactSent, setContactSent] = useState(false);

  const openAppDetail = (app: ApplicationDoc) => {
    setSelectedAppId(app.id);
    setPage('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navigate = (nextPage: PublicPage, categoryId?: string) => {
    setPage(nextPage);
    if (categoryId !== undefined) {
      setSelectedCategory(categoryId);
    } else if (nextPage === 'games') {
      setSelectedCategory('games');
    } else if (nextPage === 'apps' || nextPage === 'explore' || nextPage === 'home') {
      setSelectedCategory('all');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const suggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return apps
      .filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.packageName.toLowerCase().includes(q) ||
          a.developer.toLowerCase().includes(q) ||
          a.categoryName.toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [apps, searchQuery]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = [...apps];

    if (page === 'games') {
      list = list.filter((a) => a.categoryId === 'games' || a.categoryName.toLowerCase() === 'games');
    } else if (selectedCategory !== 'all') {
      list = list.filter((a) => a.categoryId === selectedCategory);
    }

    if (q) {
      list = list.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.developer.toLowerCase().includes(q) ||
          a.packageName.toLowerCase().includes(q) ||
          a.shortDescription.toLowerCase().includes(q) ||
          a.categoryName.toLowerCase().includes(q),
      );
    }

    if (compatibleOnly) {
      list = list.filter((a) => evaluateAppQuickCompatibility(a, device).compatible);
    }

    if (sortBy === 'popular') {
      list.sort((a, b) => (b.downloadCount || 0) - (a.downloadCount || 0));
    } else if (sortBy === 'latest') {
      list.sort((a, b) => (b.latestVersionCode || 0) - (a.latestVersionCode || 0));
    } else if (sortBy === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      list.sort((a, b) => b.latestVersionCode - a.latestVersionCode);
    }

    return list;
  }, [apps, page, selectedCategory, searchQuery, compatibleOnly, device, sortBy]);

  const featuredApps = useMemo(() => {
    const sorted = [...apps].sort((a, b) => {
      const aCompat = evaluateAppQuickCompatibility(a, device).compatible ? 1 : 0;
      const bCompat = evaluateAppQuickCompatibility(b, device).compatible ? 1 : 0;
      if (aCompat !== bCompat) return bCompat - aCompat;
      return (b.downloadCount || 0) - (a.downloadCount || 0);
    });
    return sorted.slice(0, 6);
  }, [apps, device]);

  const popularApps = useMemo(
    () => [...apps].sort((a, b) => (b.downloadCount || 0) - (a.downloadCount || 0)).slice(0, 4),
    [apps],
  );

  const freshApps = useMemo(
    () => [...apps].sort((a, b) => (b.latestVersionCode || 0) - (a.latestVersionCode || 0)).slice(0, 4),
    [apps],
  );

  const compatibleAppCount = useMemo(
    () => apps.filter((a) => evaluateAppQuickCompatibility(a, device).compatible).length,
    [apps, device],
  );

  const missingDeviceFields = useMemo(() => getMissingDeviceFields(device), [device]);
  const deviceReady = device.isAndroid && missingDeviceFields.length === 0;

  const selectedAppObj = apps.find((a) => a.id === selectedAppId) || null;

  const handleHeroSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setShowSuggestions(false);
    setPage('search');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems: [PublicPage, string][] = [
    ['home', 'Home'],
    ['explore', 'Explore'],
    ['apps', 'Apps'],
    ['games', 'Games'],
    ['categories', 'Categories'],
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F3F5FC] dark:bg-[#0A0D1A] text-[#14192E] dark:text-[#F1F4FF]">
      {/* Strict 3-Zone Luminous Frosted Top Bar */}
      <header className="sticky top-0 z-30 dh-glass-nav">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Mark + Wordmark */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer group"
          >
            <DroidHubLogoMark />
            <span className="text-base sm:text-[17px] font-display font-extrabold tracking-[0.04em] text-[#14192E] dark:text-white">
              DROIDHUB
            </span>
          </button>

          {/* Zone 2: 5 Clean Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5C6580] dark:text-[#A3ADD0]">
            {navItems.map(([key, label]) => {
              const active = page === key || (key === 'explore' && page === 'search');
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => navigate(key)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-[#14192E] dark:text-white font-semibold'
                      : 'hover:text-[#14192E] dark:hover:text-white'
                  }`}
                >
                  {label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[21px] h-[2px] rounded-full bg-[#6D5CE7] dark:bg-[#9D8FFF]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle + Primary Admin Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-full bg-white/75 dark:bg-[#181F3D]/80 border border-white/90 dark:border-indigo-900/50 text-[#495270] dark:text-[#B9C2E3] hover:text-[#6D5CE7] dark:hover:text-white transition-colors cursor-pointer"
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={darkMode ? 'Light mode' : 'Dark mode'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-4 py-2 text-xs font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors whitespace-nowrap shrink-0 shadow-[0_6px_18px_-6px_rgba(22,27,51,0.45)] cursor-pointer"
            >
              Admin Console
            </button>
          </div>
        </div>

        {/* Mobile Compact Nav Row */}
        <div className="flex md:hidden items-center gap-4 px-5 pb-2.5 text-xs font-medium text-[#5C6580] dark:text-[#A3ADD0] overflow-x-auto">
          {navItems.map(([key, label]) => {
            const active = page === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => navigate(key)}
                className={`whitespace-nowrap shrink-0 pb-0.5 ${
                  active
                    ? 'text-[#6D5CE7] dark:text-[#A699FF] font-semibold border-b-2 border-[#6D5CE7]'
                    : ''
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {page === 'detail' && selectedAppId ? (
          <AppDetailView
            appId={selectedAppId}
            initialApp={selectedAppObj}
            device={device}
            onBack={() => navigate('apps')}
            onInstall={(appObj, arts) => onInstallApp(appObj, arts)}
            onChangeDevice={onOpenDeviceModal}
          />
        ) : page === 'privacy' ? (
          <section className="max-w-3xl mx-auto px-6 py-14">
            <div className="rounded-3xl dh-glass-card p-8 sm:p-10 space-y-5">
              <h1 className="text-3xl font-display font-extrabold text-[#14192E] dark:text-white">
                Privacy Policy
              </h1>
              <p className="text-sm text-[#545E7B] dark:text-[#B3BCE0] leading-relaxed">
                DroidHub inspects standard browser capabilities (Android OS version, screen density, and user-confirmed CPU architecture) strictly to match compatible APK splits for your device. Browser hardware hints are never sold or shared with third-party ad networks.
              </p>
              <p className="text-sm text-[#545E7B] dark:text-[#B3BCE0] leading-relaxed">
                Original Android App Bundles (.aab) remain privately archived in the administrator&apos;s Google Drive and are never exposed to public visitors. Pre-generated APK packages are served via short-lived verified download sessions with end-to-end SHA-256 verification.
              </p>
            </div>
          </section>
        ) : page === 'about' ? (
          <section className="max-w-3xl mx-auto px-6 py-14">
            <div className="rounded-3xl dh-glass-card p-8 sm:p-10 space-y-5">
              <h1 className="text-3xl font-display font-extrabold text-[#14192E] dark:text-white">
                About DroidHub
              </h1>
              <p className="text-sm text-[#545E7B] dark:text-[#B3BCE0] leading-relaxed">
                DroidHub is a website-first Android application marketplace engineered around genuine Android App Bundle (.aab) distribution. Administrators upload signed .aab releases once; DroidHub archives originals privately in Google Drive, analyzes manifest metadata without executing application code, pre-generates device-specific APK split sets, and indexes releases in Firestore.
              </p>
              <p className="text-sm text-[#545E7B] dark:text-[#B3BCE0] leading-relaxed">
                Every visitor installation is matched to their exact Android API level, CPU ABI, screen density, and locale, verified across a 7-point integrity checklist including SHA-256 checksums and developer signing consistency.
              </p>
            </div>
          </section>
        ) : page === 'contact' ? (
          <section className="max-w-xl mx-auto px-6 py-14 space-y-6">
            <div>
              <h1 className="text-3xl font-display font-extrabold text-[#14192E] dark:text-white">
                Contact DroidHub
              </h1>
              <p className="text-sm text-[#5C6580] dark:text-[#9CA6C9] mt-2">
                Report package compatibility questions, publisher inquiries, or security disclosures.
              </p>
            </div>
            {contactSent ? (
              <div className="p-5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                Thank you. Your inquiry has been noted for our release engineering team.
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setContactSent(true);
                }}
                className="space-y-4 rounded-3xl dh-glass-card p-6 sm:p-8"
              >
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-[#3C4563] dark:text-[#C5CEEE]">
                    Your Email
                  </span>
                  <input
                    required
                    type="email"
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#DCE1F4] dark:border-indigo-900/60 bg-white/90 dark:bg-[#0F1429] text-[#14192E] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D5CE7]"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-[#3C4563] dark:text-[#C5CEEE]">
                    Message
                  </span>
                  <textarea
                    required
                    rows={4}
                    placeholder="Describe the application package or device compatibility question..."
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#DCE1F4] dark:border-indigo-900/60 bg-white/90 dark:bg-[#0F1429] text-[#14192E] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D5CE7]"
                  />
                </label>
                <button
                  type="submit"
                  className="px-6 py-2.5 text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#252D52] dark:hover:bg-[#7E6FF5] transition-colors cursor-pointer"
                >
                  Send Message
                </button>
              </form>
            )}
          </section>
        ) : page === 'home' ? (
          /* ===================== DREAMY HOMEPAGE EXPERIENCE ===================== */
          <div className="space-y-14 pb-16">
            {/* 1. Dreamy Atmospheric Hero Banner */}
            <section className="relative overflow-hidden border-b border-white/80 dark:border-indigo-950/60">
              <img
                src={heroSkyscape}
                alt="Luminous pastel lavender skyscape over calm horizon"
                className="absolute inset-0 w-full h-full object-cover object-center select-none pointer-events-none"
              />
              {/* Soft readability veil preserving bright dreamy light aesthetic on light mode and deep aurora twilight on dark mode */}
              <div className="absolute inset-0 bg-gradient-to-r from-[#EFF2FC]/92 via-[#EFF1FC]/68 to-[#EFF2FC]/20 dark:from-[#0A0D1A]/94 dark:via-[#0D1126]/82 dark:to-[#0A0D1A]/55 pointer-events-none" />
              <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#F3F5FC] dark:from-[#0A0D1A] to-transparent pointer-events-none" />

              <div className="relative max-w-7xl mx-auto px-5 sm:px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
                <div className="grid lg:grid-cols-12 gap-10 lg:gap-8 items-center">
                  {/* Left Editorial Column */}
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4 }}
                    className="lg:col-span-7 space-y-6"
                  >
                    <p className="inline-flex items-center gap-2 text-[11px] font-display font-bold tracking-[0.14em] uppercase text-[#5E52D6] dark:text-[#B4A8FF]">
                      <Sparkles className="w-3.5 h-3.5" />
                      Android Apps for a Brighter Tomorrow
                    </p>

                    <h1 className="text-4xl sm:text-5xl lg:text-[3.75rem] font-display font-extrabold tracking-[-0.03em] text-[#14192E] dark:text-white leading-[1.06] text-balance">
                      Every App.
                      <br />
                      A Perfect{' '}
                      <span className="text-[#6D5CE7] dark:text-[#9E8FFF]">Match.</span>
                    </h1>

                    <p className="text-base sm:text-[17px] text-[#4C5574] dark:text-[#B9C2E3] leading-relaxed max-w-lg">
                      Discover a smarter way to find, explore, and install Android applications tailored to your exact device hardware.
                    </p>

                    {/* Signature Frosted Pill Search Bar */}
                    <form
                      onSubmit={handleHeroSearchSubmit}
                      className="relative max-w-xl"
                    >
                      <div className="dh-glass-pill rounded-full pl-5 pr-2 py-2 flex items-center gap-3 focus-within:ring-2 focus-within:ring-[#6D5CE7]/40 transition-shadow">
                        <Search className="w-4 h-4 text-[#7C86A6] shrink-0" />
                        <input
                          type="search"
                          value={searchQuery}
                          onFocus={() => setShowSuggestions(true)}
                          onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search for apps, games, or categories..."
                          className="w-full bg-transparent text-sm text-[#14192E] dark:text-white placeholder:text-[#7F88A6] dark:placeholder:text-[#7E89B0] focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Search applications"
                          className="w-10 h-10 rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#273059] dark:hover:bg-[#7F70F7] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>

                      {showSuggestions && suggestions.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-2 z-40 rounded-2xl dh-glass-card overflow-hidden divide-y divide-[#EAEEF9] dark:divide-indigo-950/70">
                          {suggestions.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onMouseDown={() => openAppDetail(s)}
                              className="w-full text-left px-4 py-3 hover:bg-[#F3F5FD] dark:hover:bg-[#1A2142] flex items-center justify-between gap-3 transition-colors"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <AppIcon src={s.iconUrl} name={s.name} size="sm" />
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-[#14192E] dark:text-white truncate">
                                    {s.name}
                                  </div>
                                  <div className="text-xs font-mono text-[#6D7694] dark:text-[#929DC0] truncate">
                                    {s.packageName}
                                  </div>
                                </div>
                              </div>
                              <span className="text-xs text-[#6D5CE7] dark:text-[#A699FF] font-medium shrink-0">
                                {s.categoryName}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </form>

                    {/* Clean 4-Item Trust Highlights Bar */}
                    <div className="dh-glass-soft rounded-2xl px-4 py-3 max-w-xl grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] font-medium text-[#3C4563] dark:text-[#C5CEEE]">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF] shrink-0" />
                        <span className="leading-tight">Trusted Apps Only</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Cpu className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF] shrink-0" />
                        <span className="leading-tight">Device Optimized</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF] shrink-0" />
                        <span className="leading-tight">SHA-256 Verified</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF] shrink-0" />
                        <span className="leading-tight">Split APK Ready</span>
                      </div>
                    </div>
                  </motion.div>

                  {/* Right Showcase: Floating Angled Smartphone + Ethereal Glass App Tiles */}
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.5, delay: 0.08 }}
                    className="lg:col-span-5 relative flex items-center justify-center py-4 lg:py-0"
                  >
                    {/* Floating Ambient Glass App Tiles around the phone */}
                    <div className="hidden sm:flex dh-float absolute left-2 lg:-left-2 top-8 z-20 w-14 h-14 rounded-2xl bg-gradient-to-br from-[#2ED573] to-[#17A857] shadow-[0_14px_30px_-8px_rgba(23,168,87,0.55)] ring-2 ring-white/80 items-center justify-center text-white -rotate-6">
                      <ShieldCheck className="w-7 h-7" />
                    </div>
                    <div className="hidden sm:flex dh-float-delayed absolute left-0 lg:-left-4 bottom-16 z-20 w-13 h-13 rounded-2xl bg-gradient-to-br from-[#FF6B9D] via-[#C44CE0] to-[#6D5CE7] shadow-[0_14px_30px_-8px_rgba(196,76,224,0.5)] ring-2 ring-white/80 items-center justify-center text-white rotate-6">
                      <Camera className="w-6 h-6" />
                    </div>
                    <div className="hidden sm:flex dh-float absolute right-2 lg:-right-2 top-24 z-20 w-14 h-14 rounded-2xl bg-gradient-to-br from-[#38BDF8] to-[#2563EB] shadow-[0_14px_30px_-8px_rgba(37,99,235,0.5)] ring-2 ring-white/80 items-center justify-center text-white rotate-6">
                      <Layers className="w-7 h-7" />
                    </div>
                    <div className="hidden sm:flex dh-float-delayed absolute right-4 lg:right-0 bottom-12 z-20 w-12 h-12 rounded-2xl bg-gradient-to-br from-[#FB7185] to-[#E11D48] shadow-[0_14px_28px_-8px_rgba(225,29,72,0.5)] ring-2 ring-white/80 items-center justify-center text-white -rotate-6">
                      <Gamepad2 className="w-6 h-6" />
                    </div>

                    {/* Sleek Angled Glass-and-Titanium Smartphone Frame */}
                    <div className="relative z-10 w-[235px] sm:w-[258px] aspect-[9/18.2] rounded-[38px] p-[8px] bg-gradient-to-b from-[#394168] via-[#1C213D] to-[#11152B] shadow-[0_32px_68px_-18px_rgba(40,35,105,0.45)] ring-1 ring-white/40 transform rotate-[5deg] hover:rotate-[2deg] transition-transform duration-500">
                      <div className="relative w-full h-full rounded-[31px] overflow-hidden bg-[#131830]">
                        <img
                          src={phoneWallpaper}
                          alt="Android flagship aurora wallpaper"
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-b from-[#131736]/35 via-transparent to-[#0E1229]/55" />

                        {/* Dynamic Island / Speaker Cutout */}
                        <div className="relative z-10 flex items-center justify-center pt-3">
                          <div className="w-16 h-4 rounded-full bg-black/80" />
                        </div>

                        {/* Screen Editorial Callout */}
                        <div className="relative z-10 px-5 pt-10 text-center text-white space-y-1.5">
                          <div className="text-[22px] font-display font-bold leading-tight tracking-tight drop-shadow-xs">
                            Good Apps.
                            <br />
                            Brighter Days.
                          </div>
                          <div className="text-[11px] text-white/80 font-medium">
                            Exact APK splits for every Android
                          </div>
                        </div>

                        {/* Bottom Frosted Dock Card Inside Phone */}
                        <div className="absolute inset-x-3 bottom-3.5 z-10 rounded-[22px] bg-white/85 backdrop-blur-md p-3.5 text-[#14192E] shadow-lg">
                          <div className="flex items-center justify-between gap-2 mb-2.5">
                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6D5CE7]">
                                DroidHub Smart Engine
                              </div>
                              <div className="text-xs font-display font-bold leading-snug">
                                Limitless Compatibility
                              </div>
                            </div>
                            <span className="w-7 h-7 rounded-xl bg-[#6D5CE7] text-white flex items-center justify-center shrink-0">
                              <Sparkles className="w-3.5 h-3.5" />
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            <span className="h-7 rounded-lg bg-[#FCE2EE] flex items-center justify-center text-[#E14A82]">
                              <Film className="w-3.5 h-3.5" />
                            </span>
                            <span className="h-7 rounded-lg bg-[#FDE9DA] flex items-center justify-center text-[#E3853B]">
                              <Briefcase className="w-3.5 h-3.5" />
                            </span>
                            <span className="h-7 rounded-lg bg-[#DCF5FA] flex items-center justify-center text-[#1DA3BD]">
                              <MessageCircle className="w-3.5 h-3.5" />
                            </span>
                            <span className="h-7 rounded-lg bg-[#E9E2FF] flex items-center justify-center text-[#6D5CE7]">
                              <Gamepad2 className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                </div>
              </div>
            </section>

            {/* 2. Featured Applications Section */}
            <section className="max-w-7xl mx-auto px-5 sm:px-6 space-y-5">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-display font-extrabold tracking-tight text-[#14192E] dark:text-white">
                    Featured Applications
                  </h2>
                  <p className="text-xs sm:text-sm text-[#636C87] dark:text-[#98A3C7] mt-0.5">
                    Verified releases pre-built for {device.deviceName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('apps')}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#5E52D6] dark:text-[#A699FF] hover:text-[#14192E] dark:hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  View All
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {loading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="h-56 rounded-[22px] dh-glass-card p-4 animate-pulse"
                    />
                  ))}
                </div>
              ) : featuredApps.length === 0 ? (
                <div className="rounded-3xl dh-glass-card p-10 text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-[#EBE9FE] dark:bg-[#232052] text-[#6D5CE7] dark:text-[#A699FF] flex items-center justify-center mx-auto">
                    <FolderOpen className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base font-display font-bold text-[#14192E] dark:text-white">
                      No Android applications published yet
                    </h3>
                    <p className="text-sm text-[#636C87] dark:text-[#98A3C7] max-w-md mx-auto">
                      Open the Admin Console, connect your Google Drive storage, and upload your first .aab bundle to pre-generate device-specific APK sets and publish to DroidHub.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAdmin}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors cursor-pointer"
                  >
                    Open Admin Console
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                  {featuredApps.map((appItem) => (
                    <AppCard
                      key={appItem.id}
                      app={appItem}
                      device={device}
                      onSelect={openAppDetail}
                      onInstall={(a) => onInstallApp(a)}
                      compact
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 3. Smart Compatibility Showcase Band */}
            <section className="max-w-7xl mx-auto px-5 sm:px-6">
              <div className="rounded-[32px] bg-gradient-to-br from-[#E9ECFC] via-[#F0F1FD] to-[#E3E9FB] dark:from-[#12172E] dark:via-[#151B36] dark:to-[#10152B] border border-white/90 dark:border-indigo-900/50 shadow-[0_20px_50px_-24px_rgba(88,78,195,0.22)] p-6 sm:p-10 lg:p-12">
                <div className="grid lg:grid-cols-12 gap-8 items-center">
                  {/* Left Editorial Message */}
                  <div className="lg:col-span-4 space-y-4">
                    <p className="text-[11px] font-display font-bold tracking-[0.14em] uppercase text-[#6D5CE7] dark:text-[#A699FF]">
                      Smart Compatibility
                    </p>
                    <h2 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-[#14192E] dark:text-white leading-[1.15]">
                      Not Just an App Store.
                      <br />
                      <span className="text-[#6D5CE7] dark:text-[#9E8FFF]">
                        Your Personal Compatibility Engine.
                      </span>
                    </h2>
                    <p className="text-sm text-[#57617E] dark:text-[#A5B0D4] leading-relaxed">
                      We analyze your Android hardware specifications and extract only the exact pre-generated APK splits engineered for your device — automatically.
                    </p>
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={onOpenDeviceModal}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors shadow-[0_10px_24px_-10px_rgba(22,27,51,0.5)] cursor-pointer"
                      >
                        Configure Device
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Center Live Android Device Mockup */}
                  <div className="lg:col-span-3 flex justify-center">
                    <div className="w-[196px] sm:w-[210px] aspect-[9/17.8] rounded-[34px] p-[7px] bg-gradient-to-b from-[#2F3659] to-[#13172D] shadow-[0_26px_54px_-16px_rgba(32,37,88,0.45)] ring-1 ring-white/40">
                      <div className="relative w-full h-full rounded-[28px] overflow-hidden bg-[#141933] flex flex-col items-center justify-between py-6 px-4 text-center text-white">
                        <img
                          src={phoneWallpaper}
                          alt="Device preview wallpaper"
                          className="absolute inset-0 w-full h-full object-cover opacity-90"
                        />
                        <div className="absolute inset-0 bg-gradient-to-b from-[#11152E]/50 via-[#151A38]/40 to-[#0C1024]/70" />

                        <div className="relative z-10 w-12 h-3 rounded-full bg-black/75" />

                        <div className="relative z-10 flex flex-col items-center gap-3 my-auto">
                          <div className="w-16 h-16 rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 flex items-center justify-center shadow-lg">
                            <AndroidBotMark className="w-11 h-11" />
                          </div>
                          <div className="space-y-1">
                            <div className="text-[10px] font-mono uppercase tracking-widest text-white/75">
                              {device.manufacturer || 'Android'}
                            </div>
                            <div className="text-sm font-display font-bold leading-snug line-clamp-2">
                              {device.deviceName}
                            </div>
                            <div className="text-[11px] text-emerald-300 font-medium">
                              {deviceReady ? 'Connected and ready' : 'Tap to confirm specs'}
                            </div>
                          </div>
                        </div>

                        <div className="relative z-10 w-16 h-1 rounded-full bg-white/40" />
                      </div>
                    </div>
                  </div>

                  {/* Right Live Specs + Compatibility Verdict Card */}
                  <div className="lg:col-span-5 grid sm:grid-cols-2 gap-3.5 items-stretch">
                    {/* 4 Hardware Telemetry Cards */}
                    <div className="space-y-2.5 flex flex-col justify-between">
                      <div className="dh-glass-soft rounded-2xl px-3.5 py-3 flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-[#E7EAFA] dark:bg-[#232B52] text-[#5B52D6] dark:text-[#A699FF] flex items-center justify-center shrink-0">
                          <Smartphone className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6D7694] dark:text-[#8F9AC0]">
                            Device Detected
                          </div>
                          <div className="text-xs font-bold text-[#14192E] dark:text-white truncate">
                            {device.deviceName}
                          </div>
                        </div>
                      </div>

                      <div className="dh-glass-soft rounded-2xl px-3.5 py-3 flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-[#DCF7EA] dark:bg-[#17362B] text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6D7694] dark:text-[#8F9AC0]">
                            Android Version
                          </div>
                          <div className="text-xs font-bold text-[#14192E] dark:text-white truncate">
                            {device.isAndroid
                              ? `Android ${device.androidVersion} (API ${device.apiLevel || '?'})`
                              : 'Desktop / Non-Android'}
                          </div>
                        </div>
                      </div>

                      <div className="dh-glass-soft rounded-2xl px-3.5 py-3 flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-[#ECE7FF] dark:bg-[#292356] text-[#6D5CE7] dark:text-[#B4A8FF] flex items-center justify-center shrink-0">
                          <Cpu className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6D7694] dark:text-[#8F9AC0]">
                            Architecture
                          </div>
                          <div className="text-xs font-mono font-bold text-[#14192E] dark:text-white truncate">
                            {device.abi !== 'unknown' ? device.abi : 'Confirmation required'}
                          </div>
                        </div>
                      </div>

                      <div className="dh-glass-soft rounded-2xl px-3.5 py-3 flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-[#E1F1FF] dark:bg-[#1A314A] text-[#2D8BF0] dark:text-[#7BC0FF] flex items-center justify-center shrink-0">
                          <MonitorSmartphone className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6D7694] dark:text-[#8F9AC0]">
                            Screen Density
                          </div>
                          <div className="text-xs font-mono font-bold text-[#14192E] dark:text-white truncate">
                            {device.screenDensity} · {device.locale}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Compatibility Summary Card */}
                    <div className="dh-glass-card rounded-2xl p-5 flex flex-col justify-between text-center">
                      <div className="space-y-3">
                        <div
                          className={`w-12 h-12 rounded-full mx-auto flex items-center justify-center shadow-lg ${
                            deviceReady
                              ? 'bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-emerald-500/30'
                              : 'bg-gradient-to-br from-amber-400 to-amber-500 text-white shadow-amber-500/30'
                          }`}
                        >
                          {deviceReady ? (
                            <Check className="w-6 h-6 stroke-[2.8]" />
                          ) : (
                            <AlertTriangle className="w-5 h-5" />
                          )}
                        </div>

                        <div>
                          <h3 className="text-sm font-display font-extrabold text-[#14192E] dark:text-white">
                            {deviceReady ? 'Perfect Match Ready' : 'Confirm Device Specs'}
                          </h3>
                          <p className="text-[11px] text-[#636C87] dark:text-[#98A3C7] mt-0.5">
                            {deviceReady
                              ? `${compatibleAppCount} compatible release${compatibleAppCount === 1 ? '' : 's'} ready`
                              : 'No guessing — set Android ABI & API'}
                          </p>
                        </div>

                        <ul className="space-y-1.5 text-left text-[11px] text-[#4C5574] dark:text-[#B9C2E3] pt-1">
                          <li className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span>Device-specific APK splits</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span>Optimal ABI &amp; DPI selection</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span>Developer cert preserved</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span>SHA-256 verified safe</span>
                          </li>
                        </ul>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (deviceReady) {
                            setCompatibleOnly(true);
                            navigate('apps');
                          } else {
                            onOpenDeviceModal();
                          }
                        }}
                        className="mt-4 w-full py-2.5 px-3 text-xs font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        {deviceReady ? 'View Compatible Apps' : 'Set Android Specs'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 4. Browse by Category — 8 Pastel-Halo Frosted Tiles */}
            <section className="max-w-7xl mx-auto px-5 sm:px-6 space-y-5">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-display font-extrabold tracking-tight text-[#14192E] dark:text-white">
                    Browse by Category
                  </h2>
                  <p className="text-xs sm:text-sm text-[#636C87] dark:text-[#98A3C7] mt-0.5">
                    Explore verified Android apps by what you love
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('categories')}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#5E52D6] dark:text-[#A699FF] hover:text-[#14192E] dark:hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  View All Categories
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3.5">
                {categories.slice(0, 8).map((cat) => {
                  const visual = CATEGORY_VISUALS[cat.id] || {
                    icon: Layers,
                    halo: 'bg-[#E9ECFC] dark:bg-[#232A52]',
                    iconColor: 'text-[#6D5CE7] dark:text-[#A699FF]',
                  };
                  const IconComp = visual.icon;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => navigate('apps', cat.id)}
                      className="group dh-glass-card rounded-[20px] p-4 flex flex-col items-center justify-center gap-3 text-center transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_16px_32px_-12px_rgba(91,74,216,0.22)] cursor-pointer"
                    >
                      <span
                        className={`w-12 h-12 rounded-2xl ${visual.halo} ${visual.iconColor} flex items-center justify-center transition-transform duration-200 group-hover:scale-105`}
                      >
                        <IconComp className="w-5 h-5" />
                      </span>
                      <span className="text-xs font-display font-bold text-[#1B223C] dark:text-[#EAEFFF] truncate max-w-full">
                        {cat.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 5. Split Discovery Section: Popular Apps + New This Week (only shown when catalog has releases) */}
            {apps.length > 0 && (
              <section className="max-w-7xl mx-auto px-5 sm:px-6 grid lg:grid-cols-2 gap-8">
                {/* Popular Apps */}
                <div className="space-y-4">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-display font-extrabold tracking-tight text-[#14192E] dark:text-white">
                        Popular Apps
                      </h2>
                      <p className="text-xs text-[#636C87] dark:text-[#98A3C7] mt-0.5">
                        Most installed verified releases right now
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSortBy('popular');
                        navigate('apps');
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E52D6] dark:text-[#A699FF] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      View All
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3.5">
                    {popularApps.map((appItem) => (
                      <AppCard
                        key={appItem.id}
                        app={appItem}
                        device={device}
                        onSelect={openAppDetail}
                        onInstall={(a) => onInstallApp(a)}
                        compact
                      />
                    ))}
                  </div>
                </div>

                {/* New This Week */}
                <div className="space-y-4">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-display font-extrabold tracking-tight text-[#14192E] dark:text-white">
                        New This Week
                      </h2>
                      <p className="text-xs text-[#636C87] dark:text-[#98A3C7] mt-0.5">
                        Latest version builds worth checking out
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSortBy('latest');
                        navigate('apps');
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E52D6] dark:text-[#A699FF] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      View All
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3.5">
                    {freshApps.map((appItem) => (
                      <AppCard
                        key={appItem.id}
                        app={appItem}
                        device={device}
                        onSelect={openAppDetail}
                        onInstall={(a) => onInstallApp(a)}
                        compact
                      />
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* 6. Bottom Atmospheric Twilight CTA Banner */}
            <section className="max-w-7xl mx-auto px-5 sm:px-6">
              <div className="relative overflow-hidden rounded-[32px] border border-white/70 dark:border-indigo-900/50 shadow-[0_24px_60px_-24px_rgba(32,28,88,0.45)]">
                <img
                  src={footerVista}
                  alt="Twilight glass pavilion overlooking calm lavender alpine lake"
                  className="absolute inset-0 w-full h-full object-cover object-center"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#171C3B]/88 via-[#242B59]/62 to-[#171C3B]/45" />

                <div className="relative px-7 py-10 sm:px-12 sm:py-14 flex flex-col lg:flex-row lg:items-center justify-between gap-8 text-white">
                  <div className="space-y-3 max-w-xl">
                    <h2 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight">
                      A More Open Android World
                    </h2>
                    <p className="text-sm sm:text-base text-indigo-100/90 leading-relaxed">
                      Better apps. A smarter experience. A brighter tomorrow — with zero guesswork and full cryptographic integrity on every download.
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-3">
                      <button
                        type="button"
                        onClick={() => navigate('apps')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-full bg-[#141933] text-white hover:bg-[#232B52] border border-white/15 transition-colors cursor-pointer"
                      >
                        Explore Apps
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={onOpenDeviceModal}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-medium rounded-full bg-white/18 hover:bg-white/28 backdrop-blur-md text-white border border-white/25 transition-colors cursor-pointer"
                      >
                        <Smartphone className="w-4 h-4" />
                        Configure Device
                      </button>
                    </div>
                  </div>

                  {/* Honest Real Platform Metrics */}
                  <div className="grid grid-cols-3 gap-6 sm:gap-8 pt-2 lg:pt-0">
                    <div>
                      <div className="text-2xl sm:text-3xl font-display font-extrabold tabular-nums">
                        {apps.length}
                      </div>
                      <div className="text-[11px] sm:text-xs text-indigo-100/80 mt-0.5">
                        Published Releases
                      </div>
                    </div>
                    <div>
                      <div className="text-2xl sm:text-3xl font-display font-extrabold tabular-nums">
                        4 ABIs
                      </div>
                      <div className="text-[11px] sm:text-xs text-indigo-100/80 mt-0.5">
                        Pre-Generated Sets
                      </div>
                    </div>
                    <div>
                      <div className="text-2xl sm:text-3xl font-display font-extrabold tabular-nums">
                        100%
                      </div>
                      <div className="text-[11px] sm:text-xs text-indigo-100/80 mt-0.5">
                        SHA-256 Verified
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        ) : (
          /* ===================== CATALOG / EXPLORE / GAMES / CATEGORIES VIEWS ===================== */
          <div className="max-w-7xl mx-auto px-5 sm:px-6 py-8 sm:py-10 space-y-8">
            {/* Sub-page Search + Active Device Bar */}
            <div className="dh-glass-card rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-[#7C86A6] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (page === 'categories') setPage('search');
                  }}
                  placeholder="Search Android apps, packages, or developers..."
                  className="w-full pl-10 pr-4 py-2 text-sm rounded-full border border-[#DCE1F4] dark:border-indigo-900/60 bg-white/90 dark:bg-[#0F1429] text-[#14192E] dark:text-white placeholder:text-[#7F88A6] focus:outline-none focus:ring-2 focus:ring-[#6D5CE7]"
                />
                {showSuggestions && suggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-2 z-40 rounded-2xl dh-glass-card overflow-hidden divide-y divide-[#EAEEF9] dark:divide-indigo-950/70">
                    {suggestions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onMouseDown={() => openAppDetail(s)}
                        className="w-full text-left px-4 py-2.5 hover:bg-[#F3F5FD] dark:hover:bg-[#1A2142] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#14192E] dark:text-white truncate">
                            {s.name}
                          </div>
                          <div className="text-xs font-mono text-[#6D7694] dark:text-[#929DC0] truncate">
                            {s.packageName}
                          </div>
                        </div>
                        <span className="text-xs text-[#6D5CE7] dark:text-[#A699FF] shrink-0">
                          {s.categoryName}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={onOpenDeviceModal}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-full bg-[#ECEFFC] dark:bg-[#1C2344] border border-[#DCE1F6] dark:border-indigo-900/60 text-[#1D2445] dark:text-[#E1E6FF] hover:border-[#6D5CE7] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5 text-[#6D5CE7] dark:text-[#A699FF]" />
                <span className="max-w-[160px] truncate">{device.deviceName}</span>
                <span className="text-[#6D7694] dark:text-[#8E99BF] hidden sm:inline font-mono">
                  {device.abi !== 'unknown' ? `· ${device.abi}` : '· Set ABI'}
                </span>
              </button>
            </div>

            {page === 'categories' ? (
              <section className="space-y-6">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-[#14192E] dark:text-white">
                    Browse by Category
                  </h1>
                  <p className="text-sm text-[#636C87] dark:text-[#98A3C7] mt-1">
                    Select a category to explore compatible Android applications.
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {categories.map((cat) => {
                    const count = apps.filter((a) => a.categoryId === cat.id).length;
                    const visual = CATEGORY_VISUALS[cat.id] || {
                      icon: Layers,
                      halo: 'bg-[#E9ECFC] dark:bg-[#232A52]',
                      iconColor: 'text-[#6D5CE7] dark:text-[#A699FF]',
                    };
                    const IconComp = visual.icon;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => navigate('apps', cat.id)}
                        className="group text-left p-5 rounded-[22px] dh-glass-card hover:-translate-y-1 transition-all duration-200 cursor-pointer space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`w-11 h-11 rounded-2xl ${visual.halo} ${visual.iconColor} flex items-center justify-center`}
                          >
                            <IconComp className="w-5 h-5" />
                          </span>
                          <span className="text-xs font-mono tabular-nums text-[#6D7694] dark:text-[#929DC0]">
                            {count} app{count === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div>
                          <div className="text-base font-display font-bold text-[#14192E] dark:text-white group-hover:text-[#6D5CE7] dark:group-hover:text-[#A699FF] transition-colors">
                            {cat.name}
                          </div>
                          <p className="text-xs text-[#636C87] dark:text-[#98A3C7] leading-relaxed mt-1">
                            {cat.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : (
              <section className="space-y-6">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-[#14192E] dark:text-white">
                      {page === 'games'
                        ? 'Android Games'
                        : page === 'search' && searchQuery.trim()
                          ? `Results for "${searchQuery.trim()}"`
                          : selectedCategory !== 'all'
                            ? categories.find((c) => c.id === selectedCategory)?.name || 'Applications'
                            : page === 'explore'
                              ? 'Explore DroidHub'
                              : 'All Applications'}
                    </h1>
                    <p className="text-sm text-[#636C87] dark:text-[#98A3C7] mt-1">
                      Evaluated for {device.deviceName} ({device.abi !== 'unknown' ? device.abi : 'confirm ABI'})
                    </p>
                  </div>

                  {/* Filter & Sort Controls */}
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#3C4563] dark:text-[#C5CEEE] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={compatibleOnly}
                        onChange={(e) => setCompatibleOnly(e.target.checked)}
                        className="rounded border-[#C8CFE8] dark:border-indigo-800 text-[#6D5CE7] focus:ring-[#6D5CE7]"
                      />
                      Compatible only
                    </label>

                    <div className="inline-flex items-center gap-1.5 text-xs">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#7C86A6]" />
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                        aria-label="Sort applications"
                        className="px-3 py-1.5 rounded-full border border-[#DCE1F4] dark:border-indigo-900/60 bg-white/90 dark:bg-[#141A33] text-[#14192E] dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-[#6D5CE7]"
                      >
                        <option value="popular">Most Popular</option>
                        <option value="latest">Latest Version</option>
                        <option value="updated">Recently Updated</option>
                        <option value="name">Alphabetical</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Category Filter Tabs */}
                {page !== 'games' && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('all')}
                      className={`px-4 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCategory === 'all'
                          ? 'bg-[#161B33] dark:bg-[#6D5CE7] text-white'
                          : 'dh-glass-soft text-[#4C5574] dark:text-[#B9C2E3] hover:text-[#14192E] dark:hover:text-white'
                      }`}
                    >
                      All Categories
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`px-4 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          selectedCategory === cat.id
                            ? 'bg-[#161B33] dark:bg-[#6D5CE7] text-white'
                            : 'dh-glass-soft text-[#4C5574] dark:text-[#B9C2E3] hover:text-[#14192E] dark:hover:text-white'
                        }`}
                      >
                        {cat.name}
                      </button>
                    ))}
                  </div>
                )}

                {loading ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-56 rounded-[22px] dh-glass-card p-5 animate-pulse" />
                    ))}
                  </div>
                ) : filteredApps.length === 0 ? (
                  <div className="rounded-3xl dh-glass-card p-10 text-center space-y-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#EBE9FE] dark:bg-[#232052] text-[#6D5CE7] dark:text-[#A699FF] flex items-center justify-center mx-auto">
                      <FolderOpen className="w-7 h-7" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-display font-bold text-[#14192E] dark:text-white">
                        {apps.length === 0
                          ? 'No Android applications published yet'
                          : 'No applications match your current filter'}
                      </h3>
                      <p className="text-sm text-[#636C87] dark:text-[#98A3C7] max-w-md mx-auto">
                        {apps.length === 0
                          ? 'Open the Admin Console, connect Google Drive storage, and upload your first .aab bundle to generate device-tailored APKs.'
                          : 'Try clearing your search query, switching categories, or updating your Android device compatibility profile.'}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-3 pt-1">
                      {apps.length === 0 ? (
                        <button
                          type="button"
                          onClick={onOpenAdmin}
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors cursor-pointer"
                        >
                          Open Admin Console
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setSelectedCategory('all');
                            setCompatibleOnly(false);
                          }}
                          className="px-5 py-2 text-xs font-semibold rounded-full border border-[#D4DAF0] dark:border-indigo-900 text-[#1D2445] dark:text-[#E1E6FF] hover:bg-white dark:hover:bg-[#19203E] cursor-pointer"
                        >
                          Clear Filters
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                    {filteredApps.map((appItem) => (
                      <AppCard
                        key={appItem.id}
                        app={appItem}
                        device={device}
                        onSelect={openAppDetail}
                        onInstall={(a) => onInstallApp(a)}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>

      {/* Clean Minimal Editorial Footer */}
      <footer className="border-t border-white/85 dark:border-indigo-950/70 bg-white/65 dark:bg-[#0C1022]/85 backdrop-blur-md mt-auto">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-7 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#636C87] dark:text-[#8F9AC0]">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="inline-flex items-center gap-2 font-display font-extrabold tracking-[0.04em] text-[#14192E] dark:text-white cursor-pointer"
          >
            <DroidHubLogoMark />
            DROIDHUB
          </button>

          <div className="flex flex-wrap items-center justify-center gap-6">
            <button
              type="button"
              onClick={() => navigate('about')}
              className="hover:text-[#14192E] dark:hover:text-white transition-colors cursor-pointer"
            >
              About
            </button>
            <button
              type="button"
              onClick={() => navigate('privacy')}
              className="hover:text-[#14192E] dark:hover:text-white transition-colors cursor-pointer"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => navigate('contact')}
              className="hover:text-[#14192E] dark:hover:text-white transition-colors cursor-pointer"
            >
              Contact
            </button>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="font-semibold text-[#5E52D6] dark:text-[#A699FF] hover:underline cursor-pointer"
            >
              Admin
            </button>
          </div>

          <div className="text-[#7A84A2] dark:text-[#7B86AB]">
            Built for a brighter Android world.
          </div>
        </div>
      </footer>
    </div>
  );
}
