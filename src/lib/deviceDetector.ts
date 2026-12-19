import {
  sdkToAndroidLabel,
  type AndroidAbi,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type CompatibilityResult,
  type DeviceProfile,
} from '../types/droidhub.ts';

const DENSITY_ORDER = ['ldpi', 'mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];

function androidVersionToApi(version: string): number {
  const num = Number.parseFloat(version);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num >= 16) return 36;
  if (num >= 15) return 35;
  if (num >= 14) return 34;
  if (num >= 13) return 33;
  if (num >= 12.1) return 32;
  if (num >= 12) return 31;
  if (num >= 11) return 30;
  if (num >= 10) return 29;
  if (num >= 9) return 28;
  if (num >= 8.1) return 27;
  if (num >= 8) return 26;
  if (num >= 7.1) return 25;
  if (num >= 7) return 24;
  if (num >= 6) return 23;
  if (num >= 5.1) return 22;
  if (num >= 5) return 21;
  return 19;
}

function estimateDensityBucket(dpr: number): string {
  if (dpr >= 3.5) return 'xxxhdpi';
  if (dpr >= 2.6) return 'xxhdpi';
  if (dpr >= 1.8) return 'xhdpi';
  if (dpr >= 1.3) return 'hdpi';
  return 'mdpi';
}

function collectBrowserHardwareFeatures(): string[] {
  if (typeof navigator === 'undefined') return [];
  const features: string[] = [];
  if ((navigator.maxTouchPoints || 0) > 0) {
    features.push('android.hardware.touchscreen');
  }
  if ('mediaDevices' in navigator) {
    features.push('android.hardware.camera');
  }
  if ('geolocation' in navigator) {
    features.push('android.hardware.location');
  }
  return features;
}

export function getMissingDeviceFields(device: DeviceProfile): ('androidVersion' | 'abi' | 'screenDensity')[] {
  const missing: ('androidVersion' | 'abi' | 'screenDensity')[] = [];
  if (!device.isAndroid || !device.apiLevel || device.apiLevel <= 0) {
    missing.push('androidVersion');
  }
  if (!device.abi || device.abi === 'unknown') {
    missing.push('abi');
  }
  if (!device.screenDensity) {
    missing.push('screenDensity');
  }
  return missing;
}

function selectNearestDensity(deviceDensity: string, availableDensities: string[]): string {
  const clean = availableDensities.filter((d) => DENSITY_ORDER.includes(d));
  if (clean.length === 0) return availableDensities[0] || deviceDensity || 'xxhdpi';
  const norm = (deviceDensity || 'xxhdpi').toLowerCase();
  if (clean.includes(norm)) return norm;
  const idx = DENSITY_ORDER.indexOf(norm);
  if (idx === -1) return clean.includes('xxhdpi') ? 'xxhdpi' : clean[0];
  let best = clean[0];
  let bestDist = Infinity;
  for (const c of clean) {
    const dist = Math.abs(DENSITY_ORDER.indexOf(c) - idx);
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

function selectBestLanguage(deviceLocale: string, availableLanguages: string[]): string {
  if (availableLanguages.length === 0) return 'en';
  const lower = (deviceLocale || 'en').toLowerCase();
  const base = lower.split(/[-_]/)[0];
  const exact = availableLanguages.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  const primary = availableLanguages.find((l) => l.toLowerCase().split(/[-_]/)[0] === base);
  if (primary) return primary;
  return availableLanguages.includes('en') ? 'en' : availableLanguages[0];
}

function inferManufacturer(model: string): string {
  if (/SM-|Galaxy/i.test(model)) return 'Samsung';
  if (/Pixel/i.test(model)) return 'Google';
  if (/OnePlus|CPH/i.test(model)) return 'OnePlus';
  if (/Xiaomi|Redmi|POCO|Mi /i.test(model)) return 'Xiaomi';
  if (/moto/i.test(model)) return 'Motorola';
  return 'Android';
}

function detectAbiFromSignals(ua: string, platform: string): AndroidAbi {
  const combined = `${ua} ${platform}`;
  if (/arm64|aarch64|armv8/i.test(combined)) return 'arm64-v8a';
  if (/armeabi-v7a|armv7/i.test(combined)) return 'armeabi-v7a';
  if (/x86_64|amd64|x64/i.test(combined)) return 'x86_64';
  if (/i686|i386|\bx86\b/i.test(combined)) return 'x86';
  return 'unknown';
}

const SAVED_DEVICE_STORAGE_KEY = 'droidhub_device_profile_v1';

export function loadSavedDeviceProfile(): DeviceProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SAVED_DEVICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DeviceProfile;
    if (parsed && parsed.isAndroid && parsed.apiLevel > 0 && parsed.abi) {
      parsed.missingFields = getMissingDeviceFields(parsed);
      return parsed;
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

export function persistDeviceProfile(profile: DeviceProfile): void {
  if (typeof window === 'undefined') return;
  try {
    if (profile.source === 'manual' || profile.source === 'bundletool_spec') {
      window.localStorage.setItem(SAVED_DEVICE_STORAGE_KEY, JSON.stringify(profile));
    }
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Synchronous initial inspection of real browser signals without fabricating unsupported hardware fields.
 */
export function detectVisitorDevice(): DeviceProfile {
  const saved = loadSavedDeviceProfile();
  if (saved) return saved;

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  const isAndroid = /Android/i.test(ua);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const width = typeof window !== 'undefined' ? Math.round(window.screen.width * dpr) : 1080;
  const height = typeof window !== 'undefined' ? Math.round(window.screen.height * dpr) : 2400;
  const resolution = `${width}x${height}`;
  const density = estimateDensityBucket(dpr);
  const locale = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';
  const hardwareFeatures = collectBrowserHardwareFeatures();

  const browserMatch = ua.match(/(Chrome|Firefox|EdgA|SamsungBrowser|Safari)\/([\d.]+)/i);
  const browserInfo = browserMatch ? `${browserMatch[1]} ${browserMatch[2]}` : 'Web Browser';

  if (!isAndroid) {
    const profile: DeviceProfile = {
      deviceName: 'Desktop / Non-Android Browser',
      isAndroid: false,
      androidVersion: 'Not detected',
      apiLevel: 0,
      manufacturer: 'Non-Android',
      model: 'Web Browser',
      abi: 'unknown',
      screenDensity: density,
      screenResolution: resolution,
      browserInfo,
      locale,
      hardwareFeatures,
      missingFields: ['androidVersion', 'abi'],
      source: 'detected',
      confidence: 'unverified',
    };
    return profile;
  }

  const versionMatch = ua.match(/Android\s+([0-9]+(?:\.[0-9]+)?)/i);
  const androidVersion = versionMatch ? versionMatch[1] : 'Unknown';
  const apiLevel = versionMatch ? androidVersionToApi(versionMatch[1]) : 0;

  const modelMatch = ua.match(/Android\s+[0-9.]+;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
  const rawModel = modelMatch ? modelMatch[1].trim() : 'Android Device';
  const manufacturer = inferManufacturer(rawModel);

  const abi: AndroidAbi = detectAbiFromSignals(ua, platform);

  const profile: DeviceProfile = {
    deviceName: rawModel === 'K' ? `Android ${androidVersion} Device` : rawModel,
    isAndroid: true,
    androidVersion,
    apiLevel,
    manufacturer,
    model: rawModel === 'K' ? 'Generic Android (Reduced UA)' : rawModel,
    abi,
    screenDensity: density,
    screenResolution: resolution,
    browserInfo,
    locale,
    hardwareFeatures,
    source: 'detected',
    confidence: abi !== 'unknown' && apiLevel > 0 ? 'high' : 'partial',
  };
  profile.missingFields = getMissingDeviceFields(profile);
  return profile;
}

interface NavigatorUaData {
  platform?: string;
  mobile?: boolean;
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<{
    architecture?: string;
    bitness?: string;
    model?: string;
    platform?: string;
    platformVersion?: string;
  }>;
}

/**
 * Enhances initial detection using High-Entropy User-Agent Client Hints where supported by the browser.
 * Still reports any missing fields explicitly instead of guessing.
 */
export async function detectVisitorDeviceWithClientHints(): Promise<DeviceProfile> {
  const base = detectVisitorDevice();
  if (typeof navigator === 'undefined') return base;

  const uaData = (navigator as unknown as { userAgentData?: NavigatorUaData }).userAgentData;
  if (!uaData || typeof uaData.getHighEntropyValues !== 'function') {
    return base;
  }

  try {
    const hints = await uaData.getHighEntropyValues([
      'architecture',
      'bitness',
      'model',
      'platform',
      'platformVersion',
    ]);

    const platformIsAndroid =
      base.isAndroid || (typeof hints.platform === 'string' && /android/i.test(hints.platform));
    if (!platformIsAndroid) {
      return base;
    }

    const platformVer =
      typeof hints.platformVersion === 'string' && hints.platformVersion.trim()
        ? hints.platformVersion.trim().split('.').slice(0, 2).join('.')
        : base.androidVersion;
    const apiLevel = androidVersionToApi(platformVer) || base.apiLevel;

    const model =
      typeof hints.model === 'string' && hints.model.trim() && hints.model.trim() !== 'K'
        ? hints.model.trim()
        : base.model;
    const manufacturer = inferManufacturer(model);

    let abi: AndroidAbi = base.abi;
    const arch = (hints.architecture || '').toLowerCase();
    const bitness = (hints.bitness || '').trim();
    if (arch.includes('arm')) {
      if (bitness === '64') abi = 'arm64-v8a';
      else if (bitness === '32') abi = 'armeabi-v7a';
    } else if (arch.includes('x86')) {
      if (bitness === '64') abi = 'x86_64';
      else if (bitness === '32') abi = 'x86';
    }

    const upgraded: DeviceProfile = {
      ...base,
      deviceName: model && model !== 'Generic Android (Reduced UA)' ? model : `Android ${platformVer} Device`,
      isAndroid: true,
      androidVersion: platformVer || base.androidVersion,
      apiLevel,
      manufacturer,
      model,
      abi,
      source: 'client_hints',
      confidence: abi !== 'unknown' && apiLevel > 0 ? 'high' : 'partial',
    };
    upgraded.missingFields = getMissingDeviceFields(upgraded);
    return upgraded;
  } catch {
    return base;
  }
}

export const DEVICE_PRESETS: DeviceProfile[] = [
  {
    deviceName: 'Google Pixel 9 Pro (ARM64 · API 35)',
    isAndroid: true,
    androidVersion: '15',
    apiLevel: 35,
    manufacturer: 'Google',
    model: 'Pixel 9 Pro',
    abi: 'arm64-v8a',
    screenDensity: 'xxhdpi',
    screenResolution: '1280x2856',
    browserInfo: 'Device Profile Preset',
    locale: 'en-US',
    hardwareFeatures: ['android.hardware.touchscreen', 'android.hardware.camera', 'android.hardware.wifi'],
    missingFields: [],
    source: 'manual',
    confidence: 'high',
  },
  {
    deviceName: 'ARM32 Android 10 Phone (armeabi-v7a · es)',
    isAndroid: true,
    androidVersion: '10',
    apiLevel: 29,
    manufacturer: 'Motorola',
    model: 'Moto G8 ARM32',
    abi: 'armeabi-v7a',
    screenDensity: 'xhdpi',
    screenResolution: '720x1560',
    browserInfo: 'Device Profile Preset',
    locale: 'es-ES',
    hardwareFeatures: ['android.hardware.touchscreen', 'android.hardware.wifi'],
    missingFields: [],
    source: 'manual',
    confidence: 'high',
  },
  {
    deviceName: 'Android x86_64 Tablet (API 33 · xxxhdpi · de)',
    isAndroid: true,
    androidVersion: '13',
    apiLevel: 33,
    manufacturer: 'Android',
    model: 'x86_64 Tablet',
    abi: 'x86_64',
    screenDensity: 'xxxhdpi',
    screenResolution: '2560x1600',
    browserInfo: 'Device Profile Preset',
    locale: 'de-DE',
    hardwareFeatures: ['android.hardware.touchscreen', 'android.hardware.wifi'],
    missingFields: [],
    source: 'manual',
    confidence: 'high',
  },
  {
    deviceName: 'Legacy Android 7.0 Phone (API 24 · ARM32)',
    isAndroid: true,
    androidVersion: '7.0',
    apiLevel: 24,
    manufacturer: 'Generic',
    model: 'Legacy Nougat Phone',
    abi: 'armeabi-v7a',
    screenDensity: 'hdpi',
    screenResolution: '720x1280',
    browserInfo: 'Device Profile Preset',
    locale: 'en-US',
    hardwareFeatures: ['android.hardware.touchscreen'],
    missingFields: [],
    source: 'manual',
    confidence: 'high',
  },
];

function densityDpiToBucket(dpi: number): string {
  if (dpi >= 560) return 'xxxhdpi';
  if (dpi >= 420) return 'xxhdpi';
  if (dpi >= 300) return 'xhdpi';
  if (dpi >= 220) return 'hdpi';
  if (dpi >= 150) return 'mdpi';
  return 'ldpi';
}

/**
 * Parses a Google bundletool device-spec JSON file directly in the browser.
 */
export function parseBundletoolDeviceSpecClient(rawJson: string): DeviceProfile {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid JSON: please upload a valid bundletool device-spec.json file.');
  }

  const abis = Array.isArray(parsed.supportedAbis) ? parsed.supportedAbis.map(String) : [];
  const validAbis: AndroidAbi[] = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
  const primaryAbi = (abis.find((a) => validAbis.includes(a as AndroidAbi)) as AndroidAbi) || 'unknown';

  const sdkVersion = Number(parsed.sdkVersion || 0);
  if (!Number.isFinite(sdkVersion) || sdkVersion < 16 || sdkVersion > 50) {
    throw new Error('bundletool device spec is missing a valid numeric "sdkVersion" (16–50).');
  }

  const screenDensityNum = Number(parsed.screenDensity || 440);
  const locales = Array.isArray(parsed.supportedLocales) ? parsed.supportedLocales.map(String) : ['en'];
  const androidLabel = sdkToAndroidLabel(sdkVersion).replace(/^Android\s+/i, '');

  const profile: DeviceProfile = {
    deviceName: `Bundletool Profile (API ${sdkVersion}, ${primaryAbi})`,
    isAndroid: true,
    androidVersion: androidLabel,
    apiLevel: sdkVersion,
    manufacturer: typeof parsed.manufacturer === 'string' ? parsed.manufacturer : 'Android Device',
    model: typeof parsed.model === 'string' ? parsed.model : 'Bundletool Spec',
    abi: primaryAbi,
    screenDensity: densityDpiToBucket(screenDensityNum),
    screenResolution: `${screenDensityNum} dpi`,
    browserInfo: 'Uploaded bundletool device-spec.json',
    locale: locales[0] || 'en',
    hardwareFeatures: Array.isArray(parsed.deviceFeatures) ? parsed.deviceFeatures.map(String) : [],
    source: 'bundletool_spec',
    confidence: primaryAbi !== 'unknown' ? 'high' : 'partial',
  };
  profile.missingFields = getMissingDeviceFields(profile);
  return profile;
}

/**
 * Fast client-side compatibility check for cards & grids.
 * Never guesses when Android version or CPU ABI is missing.
 */
export function evaluateAppQuickCompatibility(
  app: ApplicationDoc,
  device: DeviceProfile,
  artifacts?: ApkArtifactDoc[],
): CompatibilityResult {
  const requiredAndroidLabel = `${sdkToAndroidLabel(app.minSdkVersion)} (API ${app.minSdkVersion}+)`;
  const requiresAbi = app.supportedAbis.length > 0;
  const missingFields = getMissingDeviceFields(device).filter((f) => (f === 'abi' ? requiresAbi : true));

  if (missingFields.length > 0) {
    return {
      compatible: false,
      status: 'needs_confirmation',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility: app.supportedAbis.length > 0 ? app.supportedAbis.join(', ') : 'Architecture-independent',
      requiredComponents: [],
      installMethod: 'none',
      missingDeviceFields: missingFields,
      explanation:
        'Device details are incomplete. Specify your Android version and CPU architecture so DroidHub can extract the exact APK package for your device.',
      warnings: [
        !device.isAndroid
          ? 'Desktop or non-Android browser detected — confirm target Android specs before download.'
          : 'Browser did not expose exact CPU ABI or Android API level — confirm specs rather than guessing.',
      ],
    };
  }

  return evaluateCompatibilityClient(app, artifacts || [], device, true);
}

/**
 * Full device-aware compatibility engine executed directly in the browser.
 * Enforces strict incomplete-spec detection when native ABIs require hardware confirmation,
 * rejects incompatible devices, serves direct standalone APKs for pure-Java architecture-independent
 * apps, and extracts device-specific split sets for native-ABI apps.
 */
export function evaluateCompatibilityClient(
  app: Pick<
    ApplicationDoc,
    'name' | 'minSdkVersion' | 'targetSdkVersion' | 'supportedAbis' | 'supportedDensities' | 'requiredFeatures'
  > & { supportedLanguages?: string[] },
  artifacts: ApkArtifactDoc[],
  device: DeviceProfile,
  allowMissingArtifactsForPreview = false,
): CompatibilityResult {
  const requiredAndroidLabel = `${sdkToAndroidLabel(app.minSdkVersion)} (API ${app.minSdkVersion}+)`;
  const warnings: string[] = [];
  const requiresAbi = app.supportedAbis.length > 0;
  const missingFields = getMissingDeviceFields(device).filter((f) => (f === 'abi' ? requiresAbi : true));

  if (missingFields.length > 0) {
    return {
      compatible: false,
      status: 'needs_confirmation',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility:
        app.supportedAbis.length > 0 ? `Supports ${app.supportedAbis.join(', ')}` : 'Architecture-independent',
      requiredComponents: [],
      installMethod: 'none',
      missingDeviceFields: missingFields,
      explanation: !device.isAndroid
        ? 'You are browsing from a non-Android browser. Select your target Android device specifications or upload a bundletool device-spec.json to download the exact compatible APK.'
        : `Missing required device signals (${missingFields.join(', ')}). Confirm your device profile rather than guessing an incompatible APK.`,
      warnings: [
        'DroidHub does not guess CPU architecture when native .so splits require exact ABI matching.',
      ],
    };
  }

  // API Level compatibility check
  if (device.apiLevel < app.minSdkVersion) {
    return {
      compatible: false,
      status: 'incompatible',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility: app.supportedAbis.length > 0 ? app.supportedAbis.join(', ') : 'Universal',
      requiredComponents: [],
      installMethod: 'none',
      explanation: `Incompatible Android version: your device reports ${sdkToAndroidLabel(device.apiLevel)} (API ${device.apiLevel}), but ${app.name} requires at least ${requiredAndroidLabel}.`,
      warnings: ['Installing this package on an older Android OS will fail package parsing.'],
    };
  }

  // ABI compatibility check
  let matchedAbi = 'universal';
  if (app.supportedAbis.length > 0) {
    if (app.supportedAbis.includes(device.abi)) {
      matchedAbi = device.abi;
    } else if (device.abi === 'arm64-v8a' && app.supportedAbis.includes('armeabi-v7a')) {
      matchedAbi = 'armeabi-v7a';
      warnings.push('No native arm64-v8a libraries bundled; using 32-bit armeabi-v7a compatibility split.');
    } else {
      return {
        compatible: false,
        status: 'incompatible',
        recommendedArtifact: null,
        requiredAndroidLabel,
        abiCompatibility: `Device ABI (${device.abi}) not supported (${app.supportedAbis.join(', ')})`,
        requiredComponents: [],
        installMethod: 'none',
        explanation: `Incompatible CPU architecture: ${app.name} provides native libraries for ${app.supportedAbis.join(', ')}, which cannot run on your ${device.abi} processor.`,
        warnings: ['Native .so libraries cannot execute on mismatched CPU instruction sets.'],
      };
    }
  }

  const matchedDensity = selectNearestDensity(device.screenDensity || 'xxhdpi', app.supportedDensities || []);
  const matchedLanguage = selectBestLanguage(device.locale || 'en', app.supportedLanguages || ['en']);

  if (artifacts.length === 0) {
    if (allowMissingArtifactsForPreview) {
      const plannedSplits = [
        'splits/base-master.apk',
        ...(matchedAbi !== 'universal' ? [`splits/base-${matchedAbi}.apk`] : []),
        `splits/base-${matchedDensity}.apk`,
        `splits/base-${matchedLanguage}.apk`,
      ];
      return {
        compatible: true,
        status: 'compatible',
        recommendedArtifact: null,
        requiredAndroidLabel,
        abiCompatibility:
          matchedAbi === 'universal' ? 'Architecture-independent' : `Exact match: ${matchedAbi}`,
        requiredComponents: plannedSplits,
        installMethod: matchedAbi !== 'universal' ? 'split_apks_installer' : 'direct_apk',
        matchedAbi,
        matchedDensity,
        matchedLanguage,
        explanation: `Compatible with ${device.deviceName} (API ${device.apiLevel}, ${matchedAbi}, ${matchedDensity}).`,
        warnings,
      };
    }

    return {
      compatible: false,
      status: 'incompatible',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility: 'No pre-generated APK artifacts found',
      requiredComponents: [],
      installMethod: 'none',
      explanation: 'This application has no pre-generated APK artifacts ready for distribution yet.',
      warnings: ['An administrator must upload and process an .aab bundle first.'],
    };
  }

  // Always pick from the latest version's pre-generated artifacts
  const latestCode = Math.max(...artifacts.map((a) => a.versionCode || 0));
  const latestArtifacts = artifacts.filter((a) => a.versionCode === latestCode);
  const pool = latestArtifacts.length > 0 ? latestArtifacts : artifacts;

  const masterArtifact = pool.find((a) => a.artifactType === 'master_apks' || a.abi === 'master') || null;
  const exactAbiArtifact = pool.find((a) => a.artifactType === 'abi_apks' && a.abi === matchedAbi) || null;
  const universalArtifact = pool.find((a) => a.artifactType === 'universal_apk' || a.abi === 'universal') || null;
  const hasNativeAbiSplits =
    app.supportedAbis.length > 0 || pool.some((a) => a.artifactType === 'abi_apks');

  // For native-ABI apps: strictly prefer Master APK Set -> Exact ABI Split Set for tailored split extraction.
  // For pure-Java/Kotlin architecture-independent apps (no native ABIs): prefer standalone Universal APK
  // so Android devices can install the single .apk directly without needing a third-party split installer.
  const chosenSource = hasNativeAbiSplits
    ? masterArtifact || exactAbiArtifact || universalArtifact || pool[0]
    : universalArtifact || masterArtifact || pool[0];
  const isSplitDelivery = chosenSource.artifactType !== 'universal_apk';

  const plannedComponents = isSplitDelivery
    ? [
        'splits/base-master.apk',
        ...(matchedAbi !== 'universal' ? [`splits/base-${matchedAbi}.apk`] : []),
        `splits/base-${matchedDensity}.apk`,
        `splits/base-${matchedLanguage}.apk`,
      ]
    : ['universal.apk (standalone single APK)'];

  return {
    compatible: true,
    status: 'compatible',
    recommendedArtifact: chosenSource,
    requiredAndroidLabel,
    abiCompatibility:
      matchedAbi === 'universal'
        ? 'Architecture-independent package'
        : `Tailored ${matchedAbi} + ${matchedDensity} + ${matchedLanguage} split extraction`,
    requiredComponents: plannedComponents,
    installMethod: isSplitDelivery ? 'split_apks_installer' : 'direct_apk',
    matchedAbi,
    matchedDensity,
    matchedLanguage,
    explanation: isSplitDelivery
      ? `Verified compatible with ${device.deviceName} (API ${device.apiLevel}, ${matchedAbi}). DroidHub will extract ONLY your device's required splits (${matchedAbi}, ${matchedDensity}, ${matchedLanguage}) from the pre-generated APK set.`
      : `Verified compatible with ${device.deviceName} (API ${device.apiLevel}). Standalone single APK ready for direct Android installation.`,
    warnings,
  };
}
