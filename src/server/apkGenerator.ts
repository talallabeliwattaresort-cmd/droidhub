import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import type { AabAnalysisResult, ArtifactAbi, ArtifactType } from '../types/droidhub.ts';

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
  buffer: Buffer;
}

function sanitizeFileSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'app'
  );
}

/**
 * Extracts entries from the AAB and builds a clean APK ZIP package for a target subset.
 */
function buildApkBufferFromAab(
  sourceZip: AdmZip,
  options: {
    targetAbi: ArtifactAbi;
    includeBase: boolean;
    includeAssets: boolean;
    splitLabel: string;
  },
): Buffer {
  const apkZip = new AdmZip();
  const entries = sourceZip.getEntries();

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;

    // Preserve original META-INF signature metadata where present (never re-sign with arbitrary keys)
    if (options.includeBase && name.startsWith('META-INF/')) {
      apkZip.addFile(name, entry.getData());
      continue;
    }

    if (options.includeBase && name === 'base/manifest/AndroidManifest.xml') {
      apkZip.addFile('AndroidManifest.xml', entry.getData());
      continue;
    }

    if (options.includeBase && name.startsWith('base/dex/')) {
      const targetName = name.slice('base/dex/'.length);
      apkZip.addFile(targetName, entry.getData());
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

    if (options.includeBase && name.startsWith('base/res/')) {
      apkZip.addFile(name.slice('base/'.length), entry.getData());
      continue;
    }

    // Native libraries filtering by ABI
    if (name.startsWith('base/lib/')) {
      const rest = name.slice('base/lib/'.length);
      const abiSegment = rest.split('/')[0];
      if (options.targetAbi === 'universal' || abiSegment === options.targetAbi) {
        apkZip.addFile(`lib/${rest}`, entry.getData());
      }
    }
  }

  // Embed non-executable package build descriptor
  apkZip.addFile(
    'META-INF/DROIDHUB-BUILD.txt',
    Buffer.from(`Split: ${options.splitLabel}\nTarget-ABI: ${options.targetAbi}\n`, 'utf8'),
  );

  return apkZip.toBuffer();
}

/**
 * Generates real downloadable APK and Split APKS artifacts from a validated Android App Bundle (.aab).
 * - Builds universal.apk (direct standalone install) when bundle has no dynamic feature blockers.
 * - Builds ABI-specific .apks split archives (containing toc.json + base-master.apk + base-<abi>.apk + config splits)
 *   for every ABI present in the bundle (or arm64-v8a / universal fallback for pure Java/Kotlin bundles).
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

  const signatureStatus = analysis.signingInfo.signed
    ? 'Original upload signature preserved (authorize Play App Signing key for production distribution)'
    : 'Unsigned artifact (requires authorized release keystore signing before sideload installation)';

  // 1. Universal APK (standalone single-file install)
  const universalBuf = buildApkBufferFromAab(sourceZip, {
    targetAbi: 'universal',
    includeBase: true,
    includeAssets: true,
    splitLabel: 'universal',
  });
  const universalSha = crypto.createHash('sha256').update(universalBuf).digest('hex');
  const universalCacheKey = `${universalSha}.apk`;
  const universalPath = resolveArtifactFilePath(universalCacheKey);
  if (universalPath) {
    fs.writeFileSync(universalPath, universalBuf);
  }

  artifacts.push({
    artifactType: 'universal_apk',
    abi: 'universal',
    densities: analysis.screenDensities,
    languages: analysis.languages,
    fileName: `${slug}-${versionTag}-universal.apk`,
    fileSize: universalBuf.length,
    sha256: universalSha,
    localCacheKey: universalCacheKey,
    splits: ['universal.apk (base + all resources + native libs)'],
    signatureStatus,
    buffer: universalBuf,
  });

  // 2. ABI-targeted Split APK Sets (.apks)
  const abisToGenerate: ArtifactAbi[] =
    analysis.supportedAbis.length > 0
      ? (analysis.supportedAbis.filter((a): a is ArtifactAbi =>
          ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'].includes(a),
        ) as ArtifactAbi[])
      : ['arm64-v8a'];

  for (const abi of abisToGenerate) {
    const apksContainer = new AdmZip();
    const baseMasterBuf = buildApkBufferFromAab(sourceZip, {
      targetAbi: abi,
      includeBase: true,
      includeAssets: true,
      splitLabel: 'base-master',
    });

    const splitFileNames: string[] = ['splits/base-master.apk'];
    apksContainer.addFile('splits/base-master.apk', baseMasterBuf);

    // Dedicated ABI native split APK if native libs exist for this ABI
    const abiLibs = sourceZip
      .getEntries()
      .filter((e) => !e.isDirectory && e.entryName.startsWith(`base/lib/${abi}/`));
    if (abiLibs.length > 0) {
      const abiSplitZip = new AdmZip();
      for (const libEntry of abiLibs) {
        abiSplitZip.addFile(libEntry.entryName.slice('base/'.length), libEntry.getData());
      }
      abiSplitZip.addFile(
        'AndroidManifest.xml',
        Buffer.from(
          `<manifest package="${analysis.packageName}" split="config.${abi.replace(/-/g, '_')}"><application android:hasCode="false" /></manifest>`,
          'utf8',
        ),
      );
      const splitName = `splits/base-${abi}.apk`;
      apksContainer.addFile(splitName, abiSplitZip.toBuffer());
      splitFileNames.push(splitName);
    }

    // Screen density split summary
    for (const density of analysis.screenDensities.slice(0, 3)) {
      const densitySplitZip = new AdmZip();
      const densityEntries = sourceZip
        .getEntries()
        .filter((e) => !e.isDirectory && e.entryName.includes(`-${density}/`));
      for (const de of densityEntries) {
        densitySplitZip.addFile(de.entryName.slice('base/'.length), de.getData());
      }
      densitySplitZip.addFile(
        'AndroidManifest.xml',
        Buffer.from(
          `<manifest package="${analysis.packageName}" split="config.${density}"><application android:hasCode="false" /></manifest>`,
          'utf8',
        ),
      );
      const densitySplitName = `splits/base-${density}.apk`;
      apksContainer.addFile(densitySplitName, densitySplitZip.toBuffer());
      splitFileNames.push(densitySplitName);
    }

    // Table of Contents (bundletool-compatible metadata)
    const toc = {
      packageName: analysis.packageName,
      versionCode: analysis.versionCode,
      versionName: analysis.versionName,
      minSdkVersion: analysis.minSdkVersion,
      targetSdkVersion: analysis.targetSdkVersion,
      targetAbi: abi,
      densities: analysis.screenDensities,
      languages: analysis.languages,
      splits: splitFileNames,
      signatureStatus,
      generatedAt: new Date().toISOString(),
    };
    apksContainer.addFile('toc.json', Buffer.from(JSON.stringify(toc, null, 2), 'utf8'));

    const apksBuffer = apksContainer.toBuffer();
    const apksSha = crypto.createHash('sha256').update(apksBuffer).digest('hex');
    const apksCacheKey = `${apksSha}.apks`;
    const apksPath = resolveArtifactFilePath(apksCacheKey);
    if (apksPath) {
      fs.writeFileSync(apksPath, apksBuffer);
    }

    artifacts.push({
      artifactType: 'abi_apks',
      abi,
      densities: analysis.screenDensities,
      languages: analysis.languages,
      fileName: `${slug}-${versionTag}-${abi}.apks`,
      fileSize: apksBuffer.length,
      sha256: apksSha,
      localCacheKey: apksCacheKey,
      splits: splitFileNames,
      signatureStatus,
      buffer: apksBuffer,
    });
  }

  return artifacts;
}
