import {
  sdkToAndroidLabel,
  type AndroidAbi,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type CompatibilityResult,
  type DeviceProfile,
} from '../types/droidhub.ts';

function androidVersionToApi(version: string): number {
  const num = Number.parseFloat(version);
  if (!Number.isFinite(num)) return 0;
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

/**
 * Inspects real browser signals without fabricating unsupported hardware fields.
 */
export function detectVisitorDevice(): DeviceProfile {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isAndroid = /Android/i.test(ua);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const width = typeof window !== 'undefined' ? Math.round(window.screen.width * dpr) : 1080;
  const height = typeof window !== 'undefined' ? Math.round(window.screen.height * dpr) : 2400;
  const resolution = `${width}x${height}`;
  const density = estimateDensityBucket(dpr);
  const locale = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';

  const browserMatch = ua.match(/(Chrome|Firefox|EdgA|SamsungBrowser|Safari)\/([\d.]+)/i);
  const browserInfo = browserMatch ? `${browserMatch[1]} ${browserMatch[2]}` : 'Web Browser';

  if (!isAndroid) {
    return {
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
      source: 'detected',
      confidence: 'unverified',
    };
  }

  const versionMatch = ua.match(/Android\s+([0-9]+(?:\.[0-9]+)?)/i);
  const androidVersion = versionMatch ? versionMatch[1] : 'Unknown';
  const apiLevel = versionMatch ? androidVersionToApi(versionMatch[1]) : 0;

  const modelMatch = ua.match(/Android\s+[0-9.]+;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
  const rawModel = modelMatch ? modelMatch[1].trim() : 'Android Device';

  let manufacturer = 'Android';
  if (/SM-|Galaxy/i.test(rawModel)) manufacturer = 'Samsung';
  else if (/Pixel/i.test(rawModel)) manufacturer = 'Google';
  else if (/OnePlus|CPH/i.test(rawModel)) manufacturer = 'OnePlus';
  else if (/Xiaomi|Redmi|POCO|Mi /i.test(rawModel)) manufacturer = 'Xiaomi';
  else if (/moto/i.test(rawModel)) manufacturer = 'Motorola';

  // Browser UA rarely exposes exact CPU ABI reliably; only map when explicitly present
  let abi: AndroidAbi = 'unknown';
  if (/arm64|aarch64/i.test(ua)) abi = 'arm64-v8a';
  else if (/armeabi-v7a|armv7/i.test(ua)) abi = 'armeabi-v7a';
  else if (/x86_64/i.test(ua)) abi = 'x86_64';
  else if (/i686|x86/i.test(ua)) abi = 'x86';

  return {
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
    source: 'detected',
    confidence: abi !== 'unknown' && apiLevel > 0 ? 'high' : 'partial',
  };
}

export const DEVICE_PRESETS: DeviceProfile[] = [
  {
    deviceName: 'Google Pixel 9 Pro',
    isAndroid: true,
    androidVersion: '15',
    apiLevel: 35,
    manufacturer: 'Google',
    model: 'Pixel 9 Pro',
    abi: 'arm64-v8a',
    screenDensity: 'xxhdpi',
    screenResolution: '1280x2856',
    browserInfo: 'Manual Preset',
    locale: 'en-US',
    source: 'manual',
    confidence: 'high',
  },
  {
    deviceName: 'Samsung Galaxy S24 Ultra',
    isAndroid: true,
    androidVersion: '14',
    apiLevel: 34,
    manufacturer: 'Samsung',
    model: 'SM-S928B',
    abi: 'arm64-v8a',
    screenDensity: 'xxxhdpi',
    screenResolution: '1440x3120',
    browserInfo: 'Manual Preset',
    locale: 'en-US',
    source: 'manual',
    confidence: 'high',
  },
  {
    deviceName: 'Legacy ARM32 Phone (Android 8.0)',
    isAndroid: true,
    androidVersion: '8.0',
    apiLevel: 26,
    manufacturer: 'Generic',
    model: 'ARM32 Device',
    abi: 'armeabi-v7a',
    screenDensity: 'xhdpi',
    screenResolution: '720x1280',
    browserInfo: 'Manual Preset',
    locale: 'en-US',
    source: 'manual',
    confidence: 'high',
  },
  {
    deviceName: 'Android x86_64 Tablet / Emulator',
    isAndroid: true,
    androidVersion: '13',
    apiLevel: 33,
    manufacturer: 'Android',
    model: 'x86_64 Emulator',
    abi: 'x86_64',
    screenDensity: 'xhdpi',
    screenResolution: '1920x1080',
    browserInfo: 'Manual Preset',
    locale: 'en-US',
    source: 'manual',
    confidence: 'high',
  },
];

/**
 * Fast client-side compatibility preview mirroring the backend compatibility engine.
 */
export function evaluateAppQuickCompatibility(
  app: ApplicationDoc,
  device: DeviceProfile,
  artifacts?: ApkArtifactDoc[],
): CompatibilityResult {
  const requiredAndroidLabel = `${sdkToAndroidLabel(app.minSdkVersion)} (API ${app.minSdkVersion}+)`;
  const warnings: string[] = [];

  if (!device.isAndroid && device.source === 'detected') {
    const fallback = artifacts?.find((a) => a.artifactType === 'universal_apk') || artifacts?.[0] || null;
    return {
      compatible: true,
      status: 'needs_confirmation',
      recommendedArtifact: fallback,
      requiredAndroidLabel,
      abiCompatibility: app.supportedAbis.length > 0 ? app.supportedAbis.join(', ') : 'Universal',
      requiredComponents: fallback?.splits || [],
      installMethod: fallback?.artifactType === 'universal_apk' ? 'direct_apk' : 'split_apks_installer',
      explanation: 'Select your Android device profile to verify exact ABI and OS compatibility.',
      warnings: ['Desktop browser detected; universal package shown by default.'],
    };
  }

  if (device.apiLevel > 0 && device.apiLevel < app.minSdkVersion) {
    return {
      compatible: false,
      status: 'incompatible',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility: app.supportedAbis.join(', ') || 'Universal',
      requiredComponents: [],
      installMethod: 'none',
      explanation: `Requires ${requiredAndroidLabel}; your profile is API ${device.apiLevel}.`,
      warnings: ['Android OS version below minimum SDK requirement.'],
    };
  }

  if (
    device.abi !== 'unknown' &&
    app.supportedAbis.length > 0 &&
    !app.supportedAbis.includes(device.abi) &&
    !(device.abi === 'arm64-v8a' && app.supportedAbis.includes('armeabi-v7a'))
  ) {
    return {
      compatible: false,
      status: 'incompatible',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility: `Requires ${app.supportedAbis.join(', ')}`,
      requiredComponents: [],
      installMethod: 'none',
      explanation: `Architecture ${device.abi} is not supported by this bundle (${app.supportedAbis.join(', ')}).`,
      warnings: ['CPU architecture mismatch.'],
    };
  }

  const sorted = artifacts ? [...artifacts].sort((a, b) => b.versionCode - a.versionCode) : [];
  const universal = sorted.find((a) => a.artifactType === 'universal_apk' || a.abi === 'universal') || null;
  const exactAbi = device.abi !== 'unknown' ? sorted.find((a) => a.abi === device.abi) || null : null;
  const chosen =
    device.abi !== 'unknown' && device.confidence === 'high' && exactAbi
      ? exactAbi
      : universal || exactAbi || sorted[0] || null;

  const isFallback = device.abi === 'unknown' || device.apiLevel === 0;
  if (isFallback) {
    warnings.push('Confirm device CPU architecture for optimal split APK selection.');
  }

  return {
    compatible: true,
    status: isFallback ? 'compatible_fallback' : 'compatible',
    recommendedArtifact: chosen,
    requiredAndroidLabel,
    abiCompatibility:
      chosen?.abi === 'universal'
        ? 'Universal APK'
        : chosen
          ? `Matched ${chosen.abi}`
          : app.supportedAbis.join(', ') || 'Universal',
    requiredComponents: chosen?.splits || [],
    installMethod: chosen && chosen.artifactType !== 'universal_apk' ? 'split_apks_installer' : 'direct_apk',
    explanation: isFallback
      ? 'Compatible using safe fallback package. Confirm device specs for tailored splits.'
      : `Compatible with ${device.deviceName} (${device.abi}, API ${device.apiLevel}).`,
    warnings,
  };
}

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

  return {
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
    source: 'bundletool_spec',
    confidence: 'high',
  };
}

/**
 * Full compatibility engine executed directly in the browser for instant, static-host-safe verdicts.
 */
export function evaluateCompatibilityClient(
  app: Pick<
    ApplicationDoc,
    'name' | 'minSdkVersion' | 'targetSdkVersion' | 'supportedAbis' | 'supportedDensities' | 'requiredFeatures'
  >,
  artifacts: ApkArtifactDoc[],
  device: DeviceProfile,
): CompatibilityResult {
  const requiredAndroidLabel = `${sdkToAndroidLabel(app.minSdkVersion)} (API ${app.minSdkVersion}+)`;
  const warnings: string[] = [];

  if (artifacts.length === 0) {
    return {
      compatible: false,
      status: 'incompatible',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility: 'No APK artifacts generated yet',
      requiredComponents: [],
      installMethod: 'none',
      explanation: 'This application has no downloadable APK packages built yet.',
      warnings: ['An administrator must upload and process an .aab release before installation is available.'],
    };
  }

  const sortedArtifacts = [...artifacts].sort((a, b) => b.versionCode - a.versionCode);
  const universalArtifact =
    sortedArtifacts.find((a) => a.artifactType === 'universal_apk' || a.abi === 'universal') || null;

  if (!device.isAndroid && device.source === 'detected') {
    const fallbackArtifact = universalArtifact || sortedArtifacts[0];
    return {
      compatible: Boolean(fallbackArtifact),
      status: 'needs_confirmation',
      recommendedArtifact: fallbackArtifact,
      requiredAndroidLabel,
      abiCompatibility:
        app.supportedAbis.length > 0
          ? `Supports ${app.supportedAbis.join(', ')}`
          : 'Architecture-independent (universal)',
      requiredComponents: fallbackArtifact ? fallbackArtifact.splits : [],
      installMethod: fallbackArtifact?.artifactType === 'universal_apk' ? 'direct_apk' : 'split_apks_installer',
      explanation:
        'You are browsing from a non-Android device. Select your target Android device specifications or upload a bundletool device-spec.json to match the optimal APK split.',
      warnings: [
        'Automatic Android detection is unavailable on desktop or iOS browsers.',
        'Defaulting recommendation to the universal package until you confirm your Android device.',
      ],
    };
  }

  if (device.apiLevel > 0 && device.apiLevel < app.minSdkVersion) {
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

  if (device.apiLevel === 0) {
    warnings.push(
      'Browser did not expose exact Android OS version. Confirm your Android version to guarantee API level compatibility.',
    );
  }

  const appRequiresNativeAbi = app.supportedAbis.length > 0;
  let exactAbiArtifact: ApkArtifactDoc | null = null;

  if (device.abi !== 'unknown') {
    exactAbiArtifact = sortedArtifacts.find((a) => a.abi === device.abi) || null;

    if (!exactAbiArtifact && device.abi === 'arm64-v8a') {
      const arm32 = sortedArtifacts.find((a) => a.abi === 'armeabi-v7a') || null;
      if (arm32) {
        warnings.push('No native arm64-v8a build found; falling back to 32-bit armeabi-v7a compatibility mode.');
        exactAbiArtifact = arm32;
      }
    }

    if (
      appRequiresNativeAbi &&
      !exactAbiArtifact &&
      !(device.abi === 'arm64-v8a' && app.supportedAbis.includes('armeabi-v7a')) &&
      !app.supportedAbis.includes(device.abi)
    ) {
      return {
        compatible: false,
        status: 'incompatible',
        recommendedArtifact: null,
        requiredAndroidLabel,
        abiCompatibility: `Device ABI (${device.abi}) not in supported list (${app.supportedAbis.join(', ')})`,
        requiredComponents: [],
        installMethod: 'none',
        explanation: `Incompatible CPU architecture: ${app.name} ships native binaries for ${app.supportedAbis.join(', ')}, which does not match your device architecture (${device.abi}).`,
        warnings: ['Native .so libraries cannot run on mismatched CPU instruction sets.'],
      };
    }
  } else {
    warnings.push(
      'Browser User-Agent could not reliably detect CPU ABI (arm64-v8a vs armeabi-v7a). Selecting Universal APK for safe compatibility.',
    );
  }

  const chosenArtifact =
    device.abi !== 'unknown' && device.confidence === 'high' && exactAbiArtifact
      ? exactAbiArtifact
      : universalArtifact || exactAbiArtifact || sortedArtifacts[0];

  const isSplitSet = chosenArtifact.artifactType !== 'universal_apk';

  if (
    device.screenDensity &&
    app.supportedDensities.length > 0 &&
    !app.supportedDensities.includes(device.screenDensity) &&
    !app.supportedDensities.includes('anydpi')
  ) {
    warnings.push(
      `Exact density bucket (${device.screenDensity}) not bundled separately; Android will scale nearest resource density.`,
    );
  }

  const isFallback = device.abi === 'unknown' || device.apiLevel === 0 || device.confidence !== 'high';

  return {
    compatible: true,
    status: isFallback ? 'compatible_fallback' : 'compatible',
    recommendedArtifact: chosenArtifact,
    requiredAndroidLabel,
    abiCompatibility:
      chosenArtifact.abi === 'universal'
        ? 'Universal package (compatible across bundled ABIs)'
        : `Matched ${chosenArtifact.abi} native split set`,
    requiredComponents: chosenArtifact.splits,
    installMethod: isSplitSet ? 'split_apks_installer' : 'direct_apk',
    explanation: isFallback
      ? `Compatible via ${chosenArtifact.fileName}. Some browser hardware signals were unavailable, so DroidHub selected a safe compatible package. You can refine your device profile for smaller split downloads.`
      : `Verified compatible with ${device.deviceName} (API ${device.apiLevel}, ${device.abi}). Recommended package: ${chosenArtifact.fileName}.`,
    warnings,
  };
}

