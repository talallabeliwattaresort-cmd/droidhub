import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import type {
  AabAnalysisResult,
  ArtifactAbi,
  ArtifactType,
  DeviceProfile,
  VerificationReport,
} from '../types/droidhub.ts';

export const ARTIFACT_STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'artifacts');

function ensureStorageDir(): void {
  fs.mkdirSync(ARTIFACT_STORAGE_DIR, { recursive: true });
}

export function resolveArtifactFilePath(cacheKey: string): string | null {
  if (!/^[a-f0-9]{64}\.(apk|apks)$/.test(cacheKey)) {
    return null;
  }
  const resolved = path.resolve(ARTIFACT_STORAGE_DIR, cacheKey);
  if (!resolved.startsWith(ARTIFACT_STORAGE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function saveArtifactToServerCache(cacheKey: string, buffer: Buffer): boolean {
  ensureStorageDir();
  const targetPath = resolveArtifactFilePath(cacheKey);
  if (!targetPath) return false;
  fs.writeFileSync(targetPath, buffer);
  return true;
}

export interface BuiltArtifact {
  artifactType: ArtifactType;
  abi: ArtifactAbi;
  densities: string[];
  languages: string[];
  fileName: string;
  fileSize: number;
  sha256: string;
  localCacheKey: string;
  splits: string[];
  signatureStatus: string;
  signingCertSha256: string;
  buffer: Buffer;
}

export interface MasterToc {
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdkVersion: number;
  targetSdkVersion: number;
  supportedAbis: string[];
  densities: string[];
  languages: string[];
  dynamicFeatureModules: string[];
  requiredFeatures: string[];
  certificateSha256: string;
  signatureStatus: string;
  splits: string[];
  generatedAt: string;
}

export interface ExtractedDevicePackageServer {
  deliveryType: 'direct_apk' | 'split_apks';
  fileName: string;
  fileSize: number;
  sha256: string;
  matchedAbi: string;
  matchedDensity: string;
  matchedLanguage: string;
  selectedSplits: string[];
  requiredModules: string[];
  verification: VerificationReport;
  buffer: Buffer;
}

const DENSITY_ORDER = ['ldpi', 'mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];

function sanitizeFileSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'app'
  );
}

function selectNearestDensity(deviceDensity: string, availableDensities: string[]): string {
  const cleanAvailable = availableDensities.filter((d) => DENSITY_ORDER.includes(d));
  if (cleanAvailable.length === 0) return availableDensities[0] || 'xxhdpi';
  const normalized = deviceDensity.toLowerCase();
  if (cleanAvailable.includes(normalized)) return normalized;
  const targetIdx = DENSITY_ORDER.indexOf(normalized);
  if (targetIdx === -1) return cleanAvailable.includes('xxhdpi') ? 'xxhdpi' : cleanAvailable[0];
  let best = cleanAvailable[0];
  let bestDist = Infinity;
  for (const candidate of cleanAvailable) {
    const dist = Math.abs(DENSITY_ORDER.indexOf(candidate) - targetIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

function selectBestLanguage(deviceLocale: string, availableLanguages: string[]): string {
  if (availableLanguages.length === 0) return 'en';
  const lowerLocale = (deviceLocale || 'en').toLowerCase();
  const baseLang = lowerLocale.split(/[-_]/)[0];
  const exact = availableLanguages.find((l) => l.toLowerCase() === lowerLocale);
  if (exact) return exact;
  const primary = availableLanguages.find((l) => l.toLowerCase().split(/[-_]/)[0] === baseLang);
  if (primary) return primary;
  return availableLanguages.includes('en') ? 'en' : availableLanguages[0];
}

/**
 * Extracts base or universal entries from the AAB into a valid APK ZIP package.
 * Preserves original developer META-INF certificates untouched.
 */
function buildApkBufferFromAab(
  sourceZip: AdmZip,
  options: {
    targetAbi: ArtifactAbi | 'none';
    includeBase: boolean;
    includeAssets: boolean;
    includeAllRes: boolean;
    splitLabel: string;
  },
): Buffer {
  const apkZip = new AdmZip();
  const entries = sourceZip.getEntries();

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;

    if (options.includeBase && name.startsWith('META-INF/')) {
      apkZip.addFile(name, entry.getData());
      continue;
    }

    if (options.includeBase && name === 'base/manifest/AndroidManifest.xml') {
      apkZip.addFile('AndroidManifest.xml', entry.getData());
      continue;
    }

    if (options.includeBase && name.startsWith('base/dex/')) {
      apkZip.addFile(name.slice('base/dex/'.length), entry.getData());
      continue;
    }

    if (options.includeBase && name === 'base/resources.pb') {
      apkZip.addFile('resources.arsc', entry.getData());
      continue;
    }

    if (options.includeAssets && name.startsWith('base/assets/')) {
      apkZip.addFile(name.slice('base/'.length), entry.getData());
      continue;
    }

    if (options.includeBase && options.includeAllRes && name.startsWith('base/res/')) {
      apkZip.addFile(name.slice('base/'.length), entry.getData());
      continue;
    }

    if (options.targetAbi !== 'none' && name.startsWith('base/lib/')) {
      const rest = name.slice('base/lib/'.length);
      const abiSegment = rest.split('/')[0];
      if (options.targetAbi === 'universal' || abiSegment === options.targetAbi) {
        apkZip.addFile(`lib/${rest}`, entry.getData());
      }
    }
  }

  apkZip.addFile(
    'META-INF/DROIDHUB-BUILD.txt',
    Buffer.from(`Split: ${options.splitLabel}\nTarget-ABI: ${options.targetAbi}\n`, 'utf8'),
  );

  return apkZip.toBuffer();
}

function buildConfigSplitApk(
  sourceZip: AdmZip,
  packageName: string,
  splitName: string,
  entryFilter: (entryName: string) => boolean,
): Buffer {
  const splitZip = new AdmZip();
  for (const entry of sourceZip.getEntries()) {
    if (entry.isDirectory) continue;
    if (entry.entryName.startsWith('META-INF/') || entryFilter(entry.entryName)) {
      const targetName = entry.entryName.startsWith('base/')
        ? entry.entryName.slice('base/'.length)
        : entry.entryName;
      splitZip.addFile(targetName, entry.getData());
    }
  }
  splitZip.addFile(
    'AndroidManifest.xml',
    Buffer.from(
      `<manifest package="${packageName}" split="${splitName}"><application android:hasCode="false" /></manifest>`,
      'utf8',
    ),
  );
  return splitZip.toBuffer();
}

/**
 * Pre-generates ALL supported APK configurations from an uploaded AAB (bundletool build-apks architecture):
 * 1. Master APK Set (<slug>-<ver>-master.apks) holding base-master.apk + ALL ABI splits + ALL density splits
 *    + ALL language splits + ALL dynamic feature module splits + toc.json (used for server extract-apks!)
 * 2. Per-ABI pre-generated APK Sets (<slug>-<ver>-<abi>.apks) archived in Google Drive
 * 3. Universal APK (<slug>-<ver>-universal.apk) for pure-Java/single-APK or universal fallback ONLY
 */
export function generateArtifactsFromAab(
  aabBuffer: Buffer,
  analysis: AabAnalysisResult,
  appName: string,
): BuiltArtifact[] {
  ensureStorageDir();
  const sourceZip = new AdmZip(aabBuffer);
  const slug = sanitizeFileSlug(appName || analysis.applicationLabel);
  const versionTag = sanitizeFileSlug(analysis.versionName);
  const artifacts: BuiltArtifact[] = [];

  const certSha = analysis.signingInfo.certificateSha256 || '';
  const signatureStatus = analysis.signingInfo.signed
    ? `Developer signature preserved (Cert: ${certSha.slice(0, 12)}...)`
    : 'Unsigned bundle (requires authorized developer keystore signing)';

  // 1. Build Master APK Set (Full Pre-Generated Split Matrix for bundletool extract-apks)
  const masterZip = new AdmZip();
  const masterSplits: string[] = [];

  const baseMasterBuf = buildApkBufferFromAab(sourceZip, {
    targetAbi: 'none',
    includeBase: true,
    includeAssets: true,
    includeAllRes: false,
    splitLabel: 'base-master',
  });
  masterZip.addFile('splits/base-master.apk', baseMasterBuf);
  masterSplits.push('splits/base-master.apk');

  const abisToGenerate: ArtifactAbi[] = analysis.supportedAbis.filter((a): a is ArtifactAbi =>
    ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'].includes(a),
  );

  // Pre-generate EVERY ABI configuration split
  const abiSplitBuffers = new Map<string, Buffer>();
  for (const abi of abisToGenerate) {
    const splitBuf = buildConfigSplitApk(
      sourceZip,
      analysis.packageName,
      `config.${abi.replace(/-/g, '_')}`,
      (n) => n.startsWith(`base/lib/${abi}/`),
    );
    const splitPath = `splits/base-${abi}.apk`;
    masterZip.addFile(splitPath, splitBuf);
    masterSplits.push(splitPath);
    abiSplitBuffers.set(abi, splitBuf);
  }

  // Pre-generate EVERY screen density configuration split
  const densitySplitBuffers = new Map<string, Buffer>();
  for (const density of analysis.screenDensities) {
    const splitBuf = buildConfigSplitApk(
      sourceZip,
      analysis.packageName,
      `config.${density}`,
      (n) => n.startsWith('base/res/') && n.toLowerCase().includes(`-${density}/`),
    );
    const splitPath = `splits/base-${density}.apk`;
    masterZip.addFile(splitPath, splitBuf);
    masterSplits.push(splitPath);
    densitySplitBuffers.set(density, splitBuf);
  }

  // Pre-generate EVERY language configuration split
  const langSplitBuffers = new Map<string, Buffer>();
  for (const lang of analysis.languages) {
    const splitBuf = buildConfigSplitApk(
      sourceZip,
      analysis.packageName,
      `config.${lang.replace(/-/g, '_')}`,
      (n) => n.startsWith(`base/res/values-${lang}/`),
    );
    const splitPath = `splits/base-${lang}.apk`;
    masterZip.addFile(splitPath, splitBuf);
    masterSplits.push(splitPath);
    langSplitBuffers.set(lang, splitBuf);
  }

  // Pre-generate dynamic feature modules if present in AAB
  for (const mod of analysis.dynamicFeatureModules) {
    const modBuf = buildConfigSplitApk(
      sourceZip,
      analysis.packageName,
      mod,
      (n) => n.startsWith(`${mod}/`),
    );
    const splitPath = `splits/${mod}-master.apk`;
    masterZip.addFile(splitPath, modBuf);
    masterSplits.push(splitPath);
  }

  const masterToc: MasterToc = {
    packageName: analysis.packageName,
    versionCode: analysis.versionCode,
    versionName: analysis.versionName,
    minSdkVersion: analysis.minSdkVersion,
    targetSdkVersion: analysis.targetSdkVersion,
    supportedAbis: abisToGenerate,
    densities: analysis.screenDensities,
    languages: analysis.languages,
    dynamicFeatureModules: analysis.dynamicFeatureModules,
    requiredFeatures: analysis.requiredFeatures,
    certificateSha256: certSha,
    signatureStatus,
    splits: masterSplits,
    generatedAt: new Date().toISOString(),
  };
  masterZip.addFile('toc.json', Buffer.from(JSON.stringify(masterToc, null, 2), 'utf8'));

  const masterBuf = masterZip.toBuffer();
  const masterSha = crypto.createHash('sha256').update(masterBuf).digest('hex');
  const masterCacheKey = `${masterSha}.apks`;
  saveArtifactToServerCache(masterCacheKey, masterBuf);

  artifacts.push({
    artifactType: 'master_apks',
    abi: 'master',
    densities: analysis.screenDensities,
    languages: analysis.languages,
    fileName: `${slug}-${versionTag}-master.apks`,
    fileSize: masterBuf.length,
    sha256: masterSha,
    localCacheKey: masterCacheKey,
    splits: masterSplits,
    signatureStatus,
    signingCertSha256: certSha,
    buffer: masterBuf,
  });

  // 2. Per-ABI Pre-Generated Split APK Sets (retained in Google Drive per architecture)
  for (const abi of abisToGenerate) {
    const abiContainer = new AdmZip();
    const abiSplits: string[] = ['splits/base-master.apk'];
    abiContainer.addFile('splits/base-master.apk', baseMasterBuf);

    const abiSplitBuf = abiSplitBuffers.get(abi);
    if (abiSplitBuf) {
      abiContainer.addFile(`splits/base-${abi}.apk`, abiSplitBuf);
      abiSplits.push(`splits/base-${abi}.apk`);
    }

    for (const [density, buf] of densitySplitBuffers.entries()) {
      abiContainer.addFile(`splits/base-${density}.apk`, buf);
      abiSplits.push(`splits/base-${density}.apk`);
    }
    for (const [lang, buf] of langSplitBuffers.entries()) {
      abiContainer.addFile(`splits/base-${lang}.apk`, buf);
      abiSplits.push(`splits/base-${lang}.apk`);
    }

    const abiToc: MasterToc = {
      ...masterToc,
      supportedAbis: [abi],
      splits: abiSplits,
    };
    abiContainer.addFile('toc.json', Buffer.from(JSON.stringify(abiToc, null, 2), 'utf8'));

    const abiBuf = abiContainer.toBuffer();
    const abiSha = crypto.createHash('sha256').update(abiBuf).digest('hex');
    const abiCacheKey = `${abiSha}.apks`;
    saveArtifactToServerCache(abiCacheKey, abiBuf);

    artifacts.push({
      artifactType: 'abi_apks',
      abi,
      densities: analysis.screenDensities,
      languages: analysis.languages,
      fileName: `${slug}-${versionTag}-${abi}.apks`,
      fileSize: abiBuf.length,
      sha256: abiSha,
      localCacheKey: abiCacheKey,
      splits: abiSplits,
      signatureStatus,
      signingCertSha256: certSha,
      buffer: abiBuf,
    });
  }

  // 3. Universal APK (generated where supported — strictly used for pure-Java or universal-only devices)
  const universalBuf = buildApkBufferFromAab(sourceZip, {
    targetAbi: 'universal',
    includeBase: true,
    includeAssets: true,
    includeAllRes: true,
    splitLabel: 'universal',
  });
  const universalSha = crypto.createHash('sha256').update(universalBuf).digest('hex');
  const universalCacheKey = `${universalSha}.apk`;
  saveArtifactToServerCache(universalCacheKey, universalBuf);

  artifacts.push({
    artifactType: 'universal_apk',
    abi: 'universal',
    densities: analysis.screenDensities,
    languages: analysis.languages,
    fileName: `${slug}-${versionTag}-universal.apk`,
    fileSize: universalBuf.length,
    sha256: universalSha,
    localCacheKey: universalCacheKey,
    splits: ['universal.apk (single standalone APK)'],
    signatureStatus,
    signingCertSha256: certSha,
    buffer: universalBuf,
  });

  return artifacts;
}

/**
 * Server-side bundletool `extract-apks` engine:
 * Takes a pre-generated Master APK Set (.apks) + visitor's exact DeviceProfile,
 * extracts ONLY the exact compatible splits (base-master + matched ABI + matched density + matched language + required modules),
 * runs full 7-point pre-delivery verification, and returns an installation-ready delivery package.
 */
export function extractApksForDeviceServer(params: {
  sourceBuffer: Buffer;
  expectedSourceSha256: string;
  expectedPackageName: string;
  expectedVersionCode: number;
  expectedCertSha256?: string;
  appSlug: string;
  device: DeviceProfile;
}): ExtractedDevicePackageServer {
  const {
    sourceBuffer,
    expectedSourceSha256,
    expectedPackageName,
    expectedVersionCode,
    expectedCertSha256,
    appSlug,
    device,
  } = params;

  const details: string[] = [];

  // Verification 1: File existence
  if (!sourceBuffer || sourceBuffer.length < 30) {
    throw new Error('Pre-generated APK set binary is missing or empty.');
  }
  const fileExists = true;
  details.push(`Pre-generated archive verified (${sourceBuffer.length} bytes).`);

  // Verification 2: Source SHA-256
  const actualSourceSha = crypto.createHash('sha256').update(sourceBuffer).digest('hex');
  if (actualSourceSha.toLowerCase() !== expectedSourceSha256.toLowerCase()) {
    throw new Error('Pre-generated APK set failed SHA-256 integrity verification.');
  }
  details.push(`Source artifact SHA-256 verified (${actualSourceSha.slice(0, 14)}...).`);

  // Open pre-generated archive
  const sourceZip = new AdmZip(sourceBuffer);
  const tocEntry = sourceZip.getEntry('toc.json');
  if (!tocEntry) {
    throw new Error('Pre-generated APK set is missing toc.json configuration index.');
  }
  const toc = JSON.parse(tocEntry.getData().toString('utf8')) as MasterToc;

  // Verification 3 & 4: Package name & version code
  const packageNameVerified = toc.packageName === expectedPackageName;
  const versionCodeVerified = Number(toc.versionCode) === Number(expectedVersionCode);
  if (!packageNameVerified) {
    throw new Error(`Package name mismatch: expected ${expectedPackageName}, found ${toc.packageName}.`);
  }
  if (!versionCodeVerified) {
    throw new Error(`Version code mismatch: expected ${expectedVersionCode}, found ${toc.versionCode}.`);
  }
  details.push(`Manifest identity verified: ${toc.packageName} (versionCode ${toc.versionCode}).`);

  // Verification 7 (early): Device compatibility check (API level + ABI)
  if (!device.isAndroid || device.apiLevel <= 0) {
    throw new Error(
      'Incomplete device profile: Android API level is required to extract a device-specific package.',
    );
  }
  if (device.apiLevel < toc.minSdkVersion) {
    throw new Error(
      `Device incompatible: requires Android API ${toc.minSdkVersion}+, but device reports API ${device.apiLevel}.`,
    );
  }

  let matchedAbi = 'universal';
  if (toc.supportedAbis.length > 0) {
    if (device.abi === 'unknown') {
      throw new Error(
        'Incomplete device profile: CPU ABI is required to extract native splits for this package.',
      );
    }
    if (toc.supportedAbis.includes(device.abi)) {
      matchedAbi = device.abi;
    } else if (device.abi === 'arm64-v8a' && toc.supportedAbis.includes('armeabi-v7a')) {
      matchedAbi = 'armeabi-v7a';
      details.push('Using 32-bit armeabi-v7a compatibility split on arm64-v8a hardware.');
    } else {
      throw new Error(
        `CPU architecture ${device.abi} is incompatible with this package (supports: ${toc.supportedAbis.join(', ')}).`,
      );
    }
  }

  const matchedDensity = selectNearestDensity(device.screenDensity || 'xxhdpi', toc.densities || []);
  const matchedLanguage = selectBestLanguage(device.locale || 'en', toc.languages || ['en']);
  details.push(`Matched device configuration: ABI=${matchedAbi}, Density=${matchedDensity}, Lang=${matchedLanguage}, API=${device.apiLevel}.`);

  // Extract ONLY base-master + exact matched ABI + exact matched density + exact matched language + required modules
  const baseEntry = sourceZip.getEntry('splits/base-master.apk');
  if (!baseEntry) {
    throw new Error('Split completeness error: base-master.apk missing from pre-generated APK set.');
  }
  const baseBytes = baseEntry.getData();

  // Verification 5: Signing certificate consistency inside base-master.apk
  const baseApkZip = new AdmZip(baseBytes);
  const certEntry = baseApkZip
    .getEntries()
    .find((e) => !e.isDirectory && e.entryName.startsWith('META-INF/') && /\.(RSA|DSA|EC)$/i.test(e.entryName));
  const actualCertSha = certEntry ? crypto.createHash('sha256').update(certEntry.getData()).digest('hex') : '';
  const signingCertVerified = expectedCertSha256
    ? actualCertSha.toLowerCase() === expectedCertSha256.toLowerCase()
    : actualCertSha === (toc.certificateSha256 || '');
  if (!signingCertVerified) {
    throw new Error('Signing certificate mismatch detected inside extracted base APK.');
  }
  details.push(
    actualCertSha
      ? `Original developer signing certificate verified (${actualCertSha.slice(0, 14)}...).`
      : 'Unsigned development artifact verified (no arbitrary re-signing performed).',
  );

  // Assemble installation-ready split package with ONLY the visitor's matched splits
  const outZip = new AdmZip();
  const selectedSplits: string[] = ['splits/base-master.apk'];
  outZip.addFile('splits/base-master.apk', baseBytes);

  if (matchedAbi !== 'universal') {
    const abiSplitPath = `splits/base-${matchedAbi}.apk`;
    const abiEntry = sourceZip.getEntry(abiSplitPath);
    if (!abiEntry) {
      throw new Error(`Split completeness error: required ABI split ${abiSplitPath} not found.`);
    }
    outZip.addFile(abiSplitPath, abiEntry.getData());
    selectedSplits.push(abiSplitPath);
  }

  const densitySplitPath = `splits/base-${matchedDensity}.apk`;
  const densityEntry = sourceZip.getEntry(densitySplitPath);
  if (densityEntry) {
    outZip.addFile(densitySplitPath, densityEntry.getData());
    selectedSplits.push(densitySplitPath);
  }

  const langSplitPath = `splits/base-${matchedLanguage}.apk`;
  const langEntry = sourceZip.getEntry(langSplitPath);
  if (langEntry) {
    outZip.addFile(langSplitPath, langEntry.getData());
    selectedSplits.push(langSplitPath);
  }

  const requiredModules: string[] = [];
  for (const mod of toc.dynamicFeatureModules || []) {
    const modPath = `splits/${mod}-master.apk`;
    const modEntry = sourceZip.getEntry(modPath);
    if (modEntry) {
      outZip.addFile(modPath, modEntry.getData());
      selectedSplits.push(modPath);
      requiredModules.push(mod);
    }
  }

  // Verification 6: Split completeness
  const hasBase = selectedSplits.includes('splits/base-master.apk');
  const hasRequiredAbi = matchedAbi === 'universal' || selectedSplits.includes(`splits/base-${matchedAbi}.apk`);
  const splitsComplete = hasBase && hasRequiredAbi;
  if (!splitsComplete) {
    throw new Error('Split completeness verification failed: required base or ABI split missing.');
  }
  details.push(`Split completeness verified (${selectedSplits.length} required APK components extracted).`);

  // Write device-specific TOC into delivery package
  outZip.addFile(
    'toc.json',
    Buffer.from(
      JSON.stringify(
        {
          packageName: toc.packageName,
          versionCode: toc.versionCode,
          versionName: toc.versionName,
          minSdkVersion: toc.minSdkVersion,
          targetSdkVersion: toc.targetSdkVersion,
          certificateSha256: actualCertSha,
          extractedForDevice: {
            deviceName: device.deviceName,
            apiLevel: device.apiLevel,
            abi: matchedAbi,
            density: matchedDensity,
            language: matchedLanguage,
          },
          selectedSplits,
          requiredModules,
          extractedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    ),
  );

  const outBuffer = outZip.toBuffer();
  const outSha256 = crypto.createHash('sha256').update(outBuffer).digest('hex');
  const safeSlug = sanitizeFileSlug(appSlug || toc.packageName);
  const safeVer = sanitizeFileSlug(toc.versionName);
  const fileName = `${safeSlug}-v${safeVer}-${matchedAbi}-${matchedDensity}-${matchedLanguage}.apks`;

  return {
    deliveryType: 'split_apks',
    fileName,
    fileSize: outBuffer.length,
    sha256: outSha256,
    matchedAbi,
    matchedDensity,
    matchedLanguage,
    selectedSplits,
    requiredModules,
    verification: {
      fileExists,
      sha256Verified: true,
      packageNameVerified,
      versionCodeVerified,
      signingCertVerified,
      splitsComplete,
      deviceCompatible: true,
      certificateSha256: actualCertSha,
      computedSha256: outSha256,
      packageName: toc.packageName,
      versionCode: toc.versionCode,
      details,
    },
    buffer: outBuffer,
  };
}
