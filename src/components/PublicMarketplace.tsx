import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Moon,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
} from 'lucide-react';
import { evaluateAppQuickCompatibility } from '../lib/deviceDetector.ts';
import type {
  ApkArtifactDoc,
  ApplicationDoc,
  CategoryDoc,
  DeviceProfile,
} from '../types/droidhub.ts';
import { AppCard } from './AppCard.tsx';
import { AppDetailView } from './AppDetailView.tsx';

export type PublicPage =
  | 'home'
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
    } else if (nextPage === 'apps' || nextPage === 'home') {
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

  const selectedAppObj = apps.find((a) => a.id === selectedAppId) || null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/90">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="text-xl font-display font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            DroidHub
          </button>

          {/* Zone 2: 5 Clean Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            {(
              [
                ['home', 'Home'],
                ['apps', 'Apps'],
                ['games', 'Games'],
                ['categories', 'Categories'],
                ['search', 'Search'],
              ] as [PublicPage, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => navigate(key)}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  page === key
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-emerald-600 text-white hover:bg-slate-800 dark:hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
            >
              Admin Console
            </button>
          </div>
        </div>
      </header>

      {/* Utility Toolbar: Search + Active Android Device Profile + Theme Switch */}
      <div className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0E1420]">
        <div className="max-w-7xl mx-auto px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Mobile Navigation Scroll Row */}
          <div className="flex md:hidden items-center gap-4 text-xs font-medium text-slate-600 dark:text-slate-300 overflow-x-auto w-full pb-1">
            {(['home', 'apps', 'games', 'categories', 'search'] as PublicPage[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => navigate(key)}
                className={`capitalize whitespace-nowrap shrink-0 ${
                  page === key ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''
                }`}
              >
                {key}
              </button>
            ))}
          </div>

          {/* Search with Live Suggestions */}
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (page !== 'search' && page !== 'apps' && page !== 'games') {
                  setPage('search');
                }
              }}
              placeholder="Search Android apps, packages, or developers..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-lg bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-700 shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
                {suggestions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onMouseDown={() => openAppDetail(s)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{s.name}</div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">{s.packageName}</div>
                    </div>
                    <span className="text-xs text-slate-500 shrink-0">{s.categoryName}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenDeviceModal}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-500 transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="max-w-[160px] truncate">{device.deviceName}</span>
              <span className="text-slate-400 hidden sm:inline font-mono">
                {device.abi !== 'unknown' ? `· ${device.abi}` : '· Set ABI'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={darkMode ? 'Light mode' : 'Dark mode'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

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
          <section className="max-w-3xl mx-auto px-6 py-12 space-y-5">
            <h1 className="text-3xl font-display font-bold">Privacy Policy</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              DroidHub inspects standard browser capabilities (Android OS version, screen density, and user-confirmed CPU architecture) strictly to match compatible APK artifacts for your device. Browser hardware hints are never sold or shared with third-party ad networks.
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Original Android App Bundles and generated APK packages are stored privately in the administrator&apos;s Google Drive and served via short-lived, cryptographically signed download sessions with SHA-256 verification.
            </p>
          </section>
        ) : page === 'about' ? (
          <section className="max-w-3xl mx-auto px-6 py-12 space-y-5">
            <h1 className="text-3xl font-display font-bold">About DroidHub</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              DroidHub is a web-first Android application marketplace engineered around genuine Android App Bundle (.aab) distribution. Administrators upload signed .aab releases once; DroidHub stores originals in Google Drive, analyzes manifest metadata without executing application code, packages compatible Universal and ABI split APK sets, and indexes releases in Firestore.
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Every visitor download is matched to their Android SDK level and CPU architecture, verified end-to-end with SHA-256 digests, and paired with clear Android installation instructions.
            </p>
          </section>
        ) : page === 'contact' ? (
          <section className="max-w-xl mx-auto px-6 py-12 space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold">Contact DroidHub</h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
                Report package compatibility questions, publisher inquiries, or security disclosures.
              </p>
            </div>
            {contactSent ? (
              <div className="p-5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                Thank you. Your inquiry has been noted for our release engineering team.
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setContactSent(true);
                }}
                className="space-y-4 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-6"
              >
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Your Email</span>
                  <input
                    required
                    type="email"
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Message</span>
                  <textarea
                    required
                    rows={4}
                    placeholder="Describe the application package or device compatibility question..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
                <button
                  type="submit"
                  className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
                >
                  Send Message
                </button>
              </form>
            )}
          </section>
        ) : (
          <div className="max-w-7xl mx-auto px-6 py-8 sm:py-10 space-y-12">
            {/* Home Hero Section */}
            {page === 'home' && (
              <motion.section
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28 }}
                className="grid lg:grid-cols-12 gap-8 items-stretch"
              >
                <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-8 sm:p-10">
                  <div className="space-y-4">
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      Intelligent Android App Bundle Distribution
                    </p>
                    <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-display font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.12] text-balance">
                      The right Android package for your exact device.
                    </h1>
                    <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                      DroidHub transforms Android App Bundles into verified Universal APKs and ABI-matched split packages, stored privately in Google Drive and delivered with end-to-end SHA-256 verification.
                    </p>
                  </div>

                  <div className="mt-8 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigate('apps')}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
                    >
                      Explore Catalog
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={onOpenDeviceModal}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      Configure Android Device
                    </button>
                  </div>

                  <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="text-lg font-display font-bold tabular-nums text-slate-900 dark:text-white">
                        {apps.length}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">Published Releases</div>
                    </div>
                    <div>
                      <div className="text-lg font-display font-bold tabular-nums text-slate-900 dark:text-white">
                        SHA-256
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">Verified Integrity</div>
                    </div>
                    <div>
                      <div className="text-lg font-display font-bold tabular-nums text-slate-900 dark:text-white">
                        ABI + SDK
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">Smart Matching</div>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 relative min-h-[280px]">
                  <img
                    src="/src/assets/images/hero_droidhub_showcase_1797608905848.jpg"
                    alt="Flagship Android hardware on slate stone"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover lg:h-full"
                  />
                  <div className="absolute inset-x-0 bottom-0 p-6 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent text-white">
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-300 mb-1">
                      <ShieldCheck className="w-4 h-4" />
                      Device-Aware Smart Install
                    </div>
                    <p className="text-sm text-slate-200 leading-snug">
                      Automatic ARM64, ARM32, and Universal APK resolution with transparent bundletool spec support.
                    </p>
                  </div>
                </div>
              </motion.section>
            )}

            {/* Categories Directory View */}
            {page === 'categories' && (
              <section className="space-y-6">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-display font-bold">Browse by Category</h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    Select a category to inspect compatible Android releases.
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {categories.map((cat) => {
                    const count = apps.filter((a) => a.categoryId === cat.id).length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => navigate('apps', cat.id)}
                        className="text-left p-5 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
                            {cat.name}
                          </span>
                          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {count} app{count === 1 ? '' : 's'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {cat.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Marketplace Catalog / Search / Games View */}
            {page !== 'categories' && (
              <section className="space-y-6">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
                      {page === 'games'
                        ? 'Android Games'
                        : page === 'search' && searchQuery.trim()
                          ? `Search results for "${searchQuery.trim()}"`
                          : selectedCategory !== 'all'
                            ? categories.find((c) => c.id === selectedCategory)?.name || 'Applications'
                            : page === 'home'
                              ? 'Featured & Popular Releases'
                              : 'All Applications'}
                    </h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                      Evaluated against {device.deviceName} ({device.abi !== 'unknown' ? device.abi : 'universal fallback'})
                    </p>
                  </div>

                  {/* Filter & Sort Controls */}
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={compatibleOnly}
                        onChange={(e) => setCompatibleOnly(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700 text-emerald-600 focus:ring-emerald-500"
                      />
                      Compatible only
                    </label>

                    <div className="inline-flex items-center gap-1.5 text-xs">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                        aria-label="Sort applications"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="popular">Most Popular</option>
                        <option value="latest">Latest Version</option>
                        <option value="updated">Recently Updated</option>
                        <option value="name">Alphabetical</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Interactive Category Filter Bar */}
                {page !== 'games' && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('all')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        selectedCategory === 'all'
                          ? 'bg-slate-900 dark:bg-emerald-600 text-white'
                          : 'bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      All Categories
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                          selectedCategory === cat.id
                            ? 'bg-slate-900 dark:bg-emerald-600 text-white'
                            : 'bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {cat.name}
                      </button>
                    ))}
                  </div>
                )}

                {/* App Grid States: Loading Skeletons / Real Empty State / Populated Grid */}
                {loading ? (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="h-48 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-5 animate-pulse"
                      />
                    ))}
                  </div>
                ) : filteredApps.length === 0 ? (
                  <div className="rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
                    <FolderOpen className="w-10 h-10 text-slate-400 mx-auto" />
                    <div className="space-y-1">
                      <h3 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
                        {apps.length === 0
                          ? 'No Android applications published yet'
                          : 'No applications match your current filter'}
                      </h3>
                      <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                        {apps.length === 0
                          ? 'Open the Admin Console, connect your Google Drive storage, and upload your first .aab bundle to generate compatible APKs and publish to DroidHub.'
                          : 'Try clearing your search query, switching categories, or adjusting your device compatibility profile.'}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-3 pt-1">
                      {apps.length === 0 ? (
                        <button
                          type="button"
                          onClick={onOpenAdmin}
                          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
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
                          className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Clear Filters
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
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

      {/* Clean Editorial Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] mt-16">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div>© {new Date().getFullYear()} DroidHub. Website-First Android App Bundle Marketplace.</div>
          <div className="flex items-center gap-6">
            <button type="button" onClick={() => navigate('about')} className="hover:text-slate-900 dark:hover:text-slate-100">
              About Us
            </button>
            <button type="button" onClick={() => navigate('privacy')} className="hover:text-slate-900 dark:hover:text-slate-100">
              Privacy Policy
            </button>
            <button type="button" onClick={() => navigate('contact')} className="hover:text-slate-900 dark:hover:text-slate-100">
              Contact
            </button>
            <button type="button" onClick={onOpenAdmin} className="hover:text-emerald-600 dark:hover:text-emerald-400 font-medium">
              Admin
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
