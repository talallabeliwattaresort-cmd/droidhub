import React, { useState } from 'react';
import { Check, Cpu, FileJson, Save, Smartphone, Upload, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  DEVICE_PRESETS,
  detectVisitorDeviceWithClientHints,
  getMissingDeviceFields,
  parseBundletoolDeviceSpecClient,
} from '../lib/deviceDetector.ts';
import { saveUserDeviceProfile } from '../lib/firestoreStore.ts';
import { sdkToAndroidLabel, type AndroidAbi, type DeviceProfile } from '../types/droidhub.ts';

interface DeviceProfileModalProps {
  open: boolean;
  device: DeviceProfile;
  savedProfiles: DeviceProfile[];
  user: User | null;
  onSelectDevice: (profile: DeviceProfile) => void;
  onProfileSaved: (profile: DeviceProfile) => void;
  onClose: () => void;
}

const API_OPTIONS = [36, 35, 34, 33, 32, 31, 30, 29, 28, 27, 26, 24, 23, 21];
const ABI_OPTIONS: { value: AndroidAbi; label: string }[] = [
  { value: 'arm64-v8a', label: 'arm64-v8a (64-bit ARM — modern flagship)' },
  { value: 'armeabi-v7a', label: 'armeabi-v7a (32-bit ARM — older devices)' },
  { value: 'x86_64', label: 'x86_64 (64-bit Intel/ChromeOS/Emulator)' },
  { value: 'x86', label: 'x86 (32-bit Intel)' },
  { value: 'unknown', label: 'Unknown (use Universal APK fallback)' },
];
const DENSITY_OPTIONS = ['ldpi', 'mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
const LOCALE_OPTIONS = [
  { value: 'en-US', label: 'English (en-US)' },
  { value: 'es-ES', label: 'Español (es-ES)' },
  { value: 'de-DE', label: 'Deutsch (de-DE)' },
  { value: 'fr-FR', label: 'Français (fr-FR)' },
  { value: 'ja-JP', label: '日本語 (ja-JP)' },
];

export function DeviceProfileModal({
  open,
  device,
  savedProfiles,
  user,
  onSelectDevice,
  onProfileSaved,
  onClose,
}: DeviceProfileModalProps) {
  const [tab, setTab] = useState<'presets' | 'custom' | 'spec'>('presets');
  const [deviceName, setDeviceName] = useState(device.deviceName);
  const [manufacturer, setManufacturer] = useState(device.manufacturer);
  const [model, setModel] = useState(device.model);
  const [apiLevel, setApiLevel] = useState(device.apiLevel || 35);
  const [abi, setAbi] = useState<AndroidAbi>(device.abi === 'unknown' ? 'arm64-v8a' : device.abi);
  const [screenDensity, setScreenDensity] = useState(device.screenDensity || 'xxhdpi');
  const [screenResolution, setScreenResolution] = useState(device.screenResolution || '1080x2400');
  const [locale, setLocale] = useState(device.locale || 'en-US');

  const [specJson, setSpecJson] = useState(
    JSON.stringify(
      {
        supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
        supportedLocales: ['en-US'],
        screenDensity: 480,
        sdkVersion: 34,
      },
      null,
      2,
    ),
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleApplyCustom = async (persistToAccount: boolean) => {
    setErrorMessage(null);
    setStatusMessage(null);
    const androidLabel = sdkToAndroidLabel(apiLevel).replace(/^Android\s+/i, '');
    const customProfile: DeviceProfile = {
      deviceName: deviceName.trim() || `${manufacturer} ${model}`.trim() || 'Custom Android Device',
      isAndroid: true,
      androidVersion: androidLabel,
      apiLevel,
      manufacturer: manufacturer.trim() || 'Android',
      model: model.trim() || 'Custom Device',
      abi,
      screenDensity,
      screenResolution: screenResolution.trim() || '1080x2400',
      browserInfo: 'User-confirmed device profile',
      locale: locale || 'en-US',
      hardwareFeatures: device.hardwareFeatures || ['android.hardware.touchscreen'],
      source: 'manual',
      confidence: abi === 'unknown' ? 'partial' : 'high',
    };
    customProfile.missingFields = getMissingDeviceFields(customProfile);

    if (persistToAccount && user) {
      setBusy(true);
      try {
        const id = await saveUserDeviceProfile(customProfile);
        const saved = { ...customProfile, id };
        onProfileSaved(saved);
        onSelectDevice(saved);
        setStatusMessage('Device profile saved to your account.');
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to save device profile.');
      } finally {
        setBusy(false);
      }
    } else {
      onSelectDevice(customProfile);
      onClose();
    }
  };

  const handleParseSpec = () => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const profile = parseBundletoolDeviceSpecClient(specJson);
      onSelectDevice(profile);
      setStatusMessage(`Applied bundletool profile: API ${profile.apiLevel}, ${profile.abi}.`);
      setTimeout(() => onClose(), 500);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Invalid bundletool device-spec JSON.');
    } finally {
      setBusy(false);
    }
  };

  const handleSpecFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSpecJson(reader.result);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-[28px] dh-glass-card">
        <div className="flex items-center justify-between px-6 py-5 border-b border-[#E6EAF8] dark:border-indigo-950/70">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-xl bg-[#ECE7FF] dark:bg-[#272252] text-[#6D5CE7] dark:text-[#A699FF] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </span>
            <div>
              <h2 id="device-modal-title" className="text-base font-display font-extrabold text-[#14192E] dark:text-white">
                Android Device Compatibility Profile
              </h2>
              <p className="text-xs text-[#636C87] dark:text-[#98A3C7]">
                Browsers limit CPU ABI reporting. Confirm your Android specs for exact APK matching.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-[#7C86A6] hover:text-[#14192E] dark:hover:text-white hover:bg-[#ECEFFC] dark:hover:bg-[#1D2445] transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Active Profile Summary */}
        <div className="px-6 py-4 bg-[#F4F6FD] dark:bg-[#0F1429] border-b border-[#E6EAF8] dark:border-indigo-950/70 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#5C6580] dark:text-[#A3ADD0] space-y-0.5">
            <div className="font-bold text-[#14192E] dark:text-white">{device.deviceName}</div>
            <div className="font-mono tabular-nums text-[#6E7796] dark:text-[#8E99BF]">
              OS: {device.isAndroid ? `Android ${device.androidVersion} (API ${device.apiLevel || '?'})` : 'Non-Android'} · ABI: {device.abi} · Density: {device.screenDensity} · Lang: {device.locale}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void detectVisitorDeviceWithClientHints().then((detected) => {
                onSelectDevice(detected);
                setStatusMessage('Reset to browser + Client Hints auto-detection.');
              });
            }}
            className="text-xs font-semibold text-[#6D5CE7] dark:text-[#A699FF] hover:underline whitespace-nowrap cursor-pointer"
          >
            Reset to Auto-Detect
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-5">
          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#ECEFFC] dark:bg-[#131932] border border-[#DCE1F4] dark:border-indigo-950/70">
            <button
              type="button"
              onClick={() => setTab('presets')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'presets'
                  ? 'bg-white dark:bg-[#6D5CE7] text-[#14192E] dark:text-white shadow-xs'
                  : 'text-[#5C6580] dark:text-[#9AA4C4] hover:text-[#14192E] dark:hover:text-white'
              }`}
            >
              Device Presets
            </button>
            <button
              type="button"
              onClick={() => setTab('custom')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'custom'
                  ? 'bg-white dark:bg-[#6D5CE7] text-[#14192E] dark:text-white shadow-xs'
                  : 'text-[#5C6580] dark:text-[#9AA4C4] hover:text-[#14192E] dark:hover:text-white'
              }`}
            >
              Manual Specs
            </button>
            <button
              type="button"
              onClick={() => setTab('spec')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'spec'
                  ? 'bg-white dark:bg-[#6D5CE7] text-[#14192E] dark:text-white shadow-xs'
                  : 'text-[#5C6580] dark:text-[#9AA4C4] hover:text-[#14192E] dark:hover:text-white'
              }`}
            >
              Bundletool Spec JSON
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {errorMessage && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {errorMessage}
            </div>
          )}
          {statusMessage && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {statusMessage}
            </div>
          )}

          {tab === 'presets' && (
            <div className="space-y-4">
              {savedProfiles.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    Your Saved Profiles
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {savedProfiles.map((preset) => (
                      <button
                        key={preset.id || preset.deviceName}
                        type="button"
                        onClick={() => {
                          onSelectDevice(preset);
                          onClose();
                        }}
                        className="text-left p-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {preset.deviceName}
                          </span>
                          {device.deviceName === preset.deviceName && (
                            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                          )}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          API {preset.apiLevel} · {preset.abi} · {preset.screenDensity}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Reference Android Devices
                </h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  {DEVICE_PRESETS.map((preset) => {
                    const active = device.deviceName === preset.deviceName && device.abi === preset.abi;
                    return (
                      <button
                        key={preset.deviceName}
                        type="button"
                        onClick={() => {
                          onSelectDevice(preset);
                          onClose();
                        }}
                        className={`text-left p-4 rounded-2xl border transition-colors cursor-pointer ${
                          active
                            ? 'border-[#6D5CE7] bg-[#F1EEFF] dark:bg-[#231F4E]'
                            : 'border-[#E2E7F7] dark:border-indigo-950/70 bg-white/75 dark:bg-[#121730] hover:border-[#B6BEF0] dark:hover:border-indigo-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-sm font-bold text-[#14192E] dark:text-white">
                            {preset.deviceName}
                          </span>
                          {active && <Check className="w-4 h-4 text-[#6D5CE7] dark:text-[#A699FF] shrink-0" />}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-[#636C87] dark:text-[#98A3C7]">
                          Android {preset.androidVersion} (API {preset.apiLevel}) · {preset.abi} · {preset.screenDensity} · {preset.locale}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'custom' && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Profile Label</span>
                  <input
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="My Pixel 8"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Manufacturer / Model</span>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={manufacturer}
                      onChange={(e) => setManufacturer(e.target.value)}
                      placeholder="Samsung"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <input
                      type="text"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="SM-S928B"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </label>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Android Version (API Level)</span>
                  <select
                    value={apiLevel}
                    onChange={(e) => setApiLevel(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {API_OPTIONS.map((sdk) => (
                      <option key={sdk} value={sdk}>
                        {sdkToAndroidLabel(sdk)} — API {sdk}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">CPU Architecture (ABI)</span>
                  <select
                    value={abi}
                    onChange={(e) => setAbi(e.target.value as AndroidAbi)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {ABI_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Screen Density</span>
                  <select
                    value={screenDensity}
                    onChange={(e) => setScreenDensity(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {DENSITY_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Language Split</span>
                  <select
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {LOCALE_OPTIONS.map((loc) => (
                      <option key={loc.value} value={loc.value}>
                        {loc.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Screen Resolution</span>
                  <input
                    type="text"
                    value={screenResolution}
                    onChange={(e) => setScreenResolution(e.target.value)}
                    placeholder="1080x2400"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                {user && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleApplyCustom(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Save className="w-4 h-4" />
                    Save & Apply
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyCustom(false)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors cursor-pointer"
                >
                  <Cpu className="w-4 h-4" />
                  Apply Profile
                </button>
              </div>
            </div>
          )}

          {tab === 'spec' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Import a JSON profile generated by{' '}
                  <code className="font-mono text-slate-800 dark:text-slate-200">
                    bundletool get-device-spec --output=device-spec.json
                  </code>
                  .
                </p>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  Load JSON
                  <input type="file" accept=".json,application/json" onChange={handleSpecFileUpload} className="hidden" />
                </label>
              </div>

              <textarea
                rows={8}
                value={specJson}
                onChange={(e) => setSpecJson(e.target.value)}
                className="w-full p-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleParseSpec()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-full bg-[#161B33] dark:bg-[#6D5CE7] text-white hover:bg-[#262E54] dark:hover:bg-[#7E6FF5] transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <FileJson className="w-4 h-4" />
                  {busy ? 'Validating Spec...' : 'Parse & Apply Device Spec'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
