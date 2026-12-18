import {
  sdkToAndroidLabel,
  type AndroidAbi,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type CompatibilityResult,
  type DeviceProfile,
} from '../types/droidhub.ts';

export function androidVersionToApiLevel(versionStr: string): number {
  const major = Number.parseFloat(versionStr);
  if (!Number.isFinite(major)) return 0;
  if (major >= 16) return 36;
  if (major >= 15) return 35;
  if (major >= 14) return 34;
  if (major >= 13) return 33;
  if (major >= 12.1) return 32;
  if (major >= 12) return 31;
  if (major >= 11) return 30;
  if (major >= 10) return 29;
  if (major >= 9) return 28;
  if (major >= 8.1) return 27;
  if (major >= 8) return 26;
  if (major >= 7.1) return 25;
  if (major >= 7) return 24;
  if (major >= 6) return 23;
  if (major >= 5.1) return 22;
  if (major >= 5) return 21;
  return 19;
}

export function densityDpiToBucket(dpi: number): string {
  if (dpi >= 560) return 'xxxhdpi';
  if (dpi >= 420) return 'xxhdpi';
  if (dpi >= 300) return 'xhdpi';
  if (dpi >= 220) return 'hdpi';
  if (dpi >= 150) return 'mdpi';
  return 'ldpi';
}

/**
 * Parses a Google bundletool device-spec JSON file:
 * { "supportedAbis": ["arm64-v8a", "armeabi-v7a"], "supportedLocales": ["en-US"], "screenDensity": 480, "sdkVersion": 34 }
 */
export function parseBundletoolDeviceSpec(rawJson: string): DeviceProfile {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid JSON: please upload a valid bundletool device-spec.json file.');
  }

  const abis = Array.isArray(parsed.supportedAbis)
    ? parsed.supportedAbis.map(String)
    : [];
  const validAbis: AndroidAbi[] = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
  const primaryAbi = (abis.find((a) => validAbis.includes(a as AndroidAbi)) as AndroidAbi) || 'unknown';

  const sdkVersion = Number(parsed.sdkVersion || 0);
  if (!Number.isFinite(sdkVersion) || sdkVersion < 16 || sdkVersion > 50) {
    throw new Error('bundletool device spec is missing a valid numeric "sdkVersion" (16–50).');
  }

  const screenDensityNum = Number(parsed.screenDensity || 440);
  const locales = Array.isArray(parsed.supportedLocales)
    ? parsed.supportedLocales.map(String)
    : ['en'];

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
 * Evaluates compatibility between a visitor's Android DeviceProfile and an application's available APK artifacts.
 * Never invents missing hardware/ABI data; transparently flags when browser detection is incomplete.
 */
export function evaluateCompatibility(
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

  // Sort artifacts so latest versionCode comes first
  const sortedArtifacts = [...artifacts].sort((a, b) => b.versionCode - a.versionCode);
  const universalArtifact = sortedArtifacts.find((a) => a.artifactType === 'universal_apk' || a.abi === 'universal') || null;

  // 1. Desktop / Non-Android browser visitor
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

  // 2. Android SDK / API Level verification
  if (device.apiLevel > 0 && device.apiLevel < app.minSdkVersion) {
    return {
      compatible: false,
      status: 'incompatible',
      recommendedArtifact: null,
      requiredAndroidLabel,
      abiCompatibility:
        app.supportedAbis.length > 0 ? app.supportedAbis.join(', ') : 'Universal',
      requiredComponents: [],
      installMethod: 'none',
      explanation: `Incompatible Android version: your device reports ${sdkToAndroidLabel(device.apiLevel)} (API ${device.apiLevel}), but ${app.name} requires at least ${requiredAndroidLabel}.`,
      warnings: ['Installing this package on an older Android OS will fail package parsing.'],
    };
  }

  if (device.apiLevel === 0) {
    warnings.push('Browser did not expose exact Android OS version. Confirm your Android version to guarantee API level compatibility.');
  }

  // 3. ABI Architecture matching
  const appRequiresNativeAbi = app.supportedAbis.length > 0;
  let exactAbiArtifact: ApkArtifactDoc | null = null;

  if (device.abi !== 'unknown') {
    exactAbiArtifact = sortedArtifacts.find((a) => a.abi === device.abi) || null;

    // ARM64 devices can run armeabi-v7a fallback if no arm64-v8a build exists
    if (!exactAbiArtifact && device.abi === 'arm64-v8a') {
      const arm32 = sortedArtifacts.find((a) => a.abi === 'armeabi-v7a') || null;
      if (arm32) {
        warnings.push('No native arm64-v8a build found; falling back to 32-bit armeabi-v7a compatibility mode.');
        exactAbiArtifact = arm32;
      }
    }

    // Strict ABI incompatibility check if native libraries are required and none match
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
    warnings.push('Browser User-Agent could not reliably detect CPU ABI (arm64-v8a vs armeabi-v7a). Selecting Universal APK for safe compatibility.');
  }

  // Prefer ABI-targeted split APKS when device profile confidence is high and user confirmed/spec'd ABI,
  // or Universal APK when browser detection is partial (single-tap Android install!)
  const chosenArtifact =
    device.abi !== 'unknown' && device.confidence === 'high' && exactAbiArtifact
      ? exactAbiArtifact
      : universalArtifact || exactAbiArtifact || sortedArtifacts[0];

  const isSplitSet = chosenArtifact.artifactType !== 'universal_apk';

  if (device.screenDensity && app.supportedDensities.length > 0 && !app.supportedDensities.includes(device.screenDensity) && !app.supportedDensities.includes('anydpi')) {
    warnings.push(`Exact density bucket (${device.screenDensity}) not bundled separately; Android will scale nearest resource density.`);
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
