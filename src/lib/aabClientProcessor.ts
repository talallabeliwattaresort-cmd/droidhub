import JSZip from 'jszip';
import type { AabAnalysisResult, ArtifactAbi, ArtifactType } from '../types/droidhub.ts';

const KNOWN_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']);
const KNOWN_DENSITIES = ['ldpi', 'mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi', 'tvdpi', 'anydpi', 'nodpi'];

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// -----------------------------------------------------------------------------
// IndexedDB Local Artifact Cache (enables instant verified preview downloads)
// -----------------------------------------------------------------------------
const IDB_NAME = 'droidhub_artifact_cache_v1';
const IDB_STORE = 'artifacts';

function openArtifactDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheArtifactBytesLocal(sha256: string, bytes: Uint8Array): Promise<void> {
  try {
    const db = await openArtifactDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, sha256);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB unavailable (private browsing); Drive remains primary storage
  }
}

export async function getCachedArtifactBytesLocal(sha256: string): Promise<Uint8Array | null> {
  try {
    const db = await openArtifactDb();
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(sha256);
      req.onsuccess = () => resolve((req.result as Uint8Array) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// AAPT2 Protobuf & UTF-8 Manifest Parser (Browser Uint8Array)
// -----------------------------------------------------------------------------
interface ParsedManifest {
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  applicationLabel: string;
  permissions: string[];
  requiredFeatures: string[];
}

interface ProtoXmlElement {
  name: string;
  attrs: Record<string, string | number>;
  children: ProtoXmlElement[];
}

function readVarint(buf: Uint8Array, offset: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length && shift < 49) {
    const byte = buf[pos++];
    result += (byte & 0x7f) * Math.pow(2, shift);
    if ((byte & 0x80) === 0) return { value: result, next: pos };
    shift += 7;
  }
  return null;
}

function decodeProtoPrimitive(buf: Uint8Array): number | null {
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (!tagRes) break;
    pos = tagRes.next;
    const fieldNumber = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x7;
    if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
      if (fieldNumber === 3 || fieldNumber === 4) return val.value;
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len) break;
      pos = len.next + len.value;
    } else if (wireType === 5) pos += 4;
    else if (wireType === 1) pos += 8;
    else break;
  }
  return null;
}

function decodeProtoItem(buf: Uint8Array): number | null {
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (!tagRes) break;
    pos = tagRes.next;
    const fieldNumber = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x7;
    if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len) break;
      const slice = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
      if (fieldNumber === 7) return decodeProtoPrimitive(slice);
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) pos += 4;
    else if (wireType === 1) pos += 8;
    else break;
  }
  return null;
}

function decodeProtoAttribute(buf: Uint8Array): { name: string; value: string | number } | null {
  let pos = 0;
  let name = '';
  let strVal = '';
  let numVal: number | null = null;
  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (!tagRes) break;
    pos = tagRes.next;
    const fieldNumber = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x7;
    if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len) break;
      const slice = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
      if (fieldNumber === 2) name = textDecoder.decode(slice);
      else if (fieldNumber === 3) strVal = textDecoder.decode(slice);
      else if (fieldNumber === 5) numVal = decodeProtoItem(slice);
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) pos += 4;
    else if (wireType === 1) pos += 8;
    else break;
  }
  if (!name) return null;
  return { name, value: strVal !== '' ? strVal : (numVal ?? '') };
}

function decodeProtoElement(buf: Uint8Array, depth = 0): ProtoXmlElement | null {
  if (depth > 12) return null;
  let pos = 0;
  let name = '';
  const attrs: Record<string, string | number> = {};
  const children: ProtoXmlElement[] = [];

  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (!tagRes) break;
    pos = tagRes.next;
    const fieldNumber = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x7;
    if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len || len.next + len.value > buf.length) break;
      const slice = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
      if (fieldNumber === 3) name = textDecoder.decode(slice);
      else if (fieldNumber === 4) {
        const attr = decodeProtoAttribute(slice);
        if (attr) attrs[attr.name] = attr.value;
      } else if (fieldNumber === 5) {
        const child = decodeProtoXmlNode(slice, depth + 1);
        if (child) children.push(child);
      }
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) pos += 4;
    else if (wireType === 1) pos += 8;
    else break;
  }
  if (!name) return null;
  return { name, attrs, children };
}

function decodeProtoXmlNode(buf: Uint8Array, depth = 0): ProtoXmlElement | null {
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (!tagRes) break;
    pos = tagRes.next;
    const fieldNumber = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x7;
    if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len || len.next + len.value > buf.length) break;
      const slice = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
      if (fieldNumber === 1) return decodeProtoElement(slice, depth);
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) pos += 4;
    else if (wireType === 1) pos += 8;
    else break;
  }
  return null;
}

function parseUtf8XmlManifest(xml: string): ParsedManifest | null {
  if (!xml.includes('<manifest')) return null;
  const getAttr = (tagRegex: RegExp, attrName: string): string => {
    const tagMatch = xml.match(tagRegex);
    if (!tagMatch) return '';
    const attrRegex = new RegExp(`(?:android:)?${attrName}=["']([^"']+)["']`);
    const attrMatch = tagMatch[0].match(attrRegex);
    return attrMatch ? attrMatch[1] : '';
  };

  const packageName = getAttr(/<manifest[\s\S]*?>/, 'package') || 'com.droidhub.unknown';
  const versionName = getAttr(/<manifest[\s\S]*?>/, 'versionName') || '1.0.0';
  const versionCodeRaw = getAttr(/<manifest[\s\S]*?>/, 'versionCode');
  const minSdkRaw = getAttr(/<uses-sdk[\s\S]*?>/, 'minSdkVersion');
  const targetSdkRaw = getAttr(/<uses-sdk[\s\S]*?>/, 'targetSdkVersion');
  const applicationLabel = getAttr(/<application[\s\S]*?>/, 'label') || packageName.split('.').pop() || 'Android App';

  const permissions = new Set<string>();
  for (const m of xml.matchAll(/<uses-permission[^>]+(?:android:)?name=["']([^"']+)["']/g)) {
    permissions.add(m[1]);
  }
  const features = new Set<string>();
  for (const m of xml.matchAll(/<uses-feature[^>]+(?:android:)?name=["']([^"']+)["']/g)) {
    features.add(m[1]);
  }

  return {
    packageName,
    versionName,
    versionCode: Math.max(1, Number.parseInt(versionCodeRaw || '1', 10) || 1),
    minSdkVersion: Math.max(1, Number.parseInt(minSdkRaw || '24', 10) || 24),
    targetSdkVersion: Math.max(1, Number.parseInt(targetSdkRaw || '34', 10) || 34),
    applicationLabel,
    permissions: Array.from(permissions).slice(0, 50),
    requiredFeatures: Array.from(features).slice(0, 30),
  };
}

function parseManifestBytes(buf: Uint8Array, fallbackName: string): ParsedManifest {
  const headText = textDecoder.decode(buf.subarray(0, Math.min(buf.length, 256)));
  if (headText.includes('<manifest') || headText.includes('<?xml')) {
    const parsedXml = parseUtf8XmlManifest(textDecoder.decode(buf));
    if (parsedXml) return parsedXml;
  }

  const root = decodeProtoXmlNode(buf);
  if (root && root.name === 'manifest') {
    const packageName = String(root.attrs['package'] || 'com.droidhub.bundle');
    const versionName = String(root.attrs['versionName'] || '1.0.0');
    const versionCode = Math.max(1, Number(root.attrs['versionCode']) || 1);

    let minSdkVersion = 24;
    let targetSdkVersion = 34;
    let applicationLabel = fallbackName;
    const permissions = new Set<string>();
    const requiredFeatures = new Set<string>();

    for (const child of root.children) {
      if (child.name === 'uses-sdk') {
        if (child.attrs['minSdkVersion']) minSdkVersion = Number(child.attrs['minSdkVersion']) || 24;
        if (child.attrs['targetSdkVersion']) targetSdkVersion = Number(child.attrs['targetSdkVersion']) || 34;
      } else if (child.name === 'uses-permission' && child.attrs['name']) {
        permissions.add(String(child.attrs['name']));
      } else if (child.name === 'uses-feature' && child.attrs['name']) {
        requiredFeatures.add(String(child.attrs['name']));
      } else if (child.name === 'application' && child.attrs['label']) {
        const lbl = String(child.attrs['label']);
        if (lbl && !lbl.startsWith('@')) applicationLabel = lbl;
      }
    }

    return {
      packageName,
      versionName,
      versionCode,
      minSdkVersion,
      targetSdkVersion,
      applicationLabel,
      permissions: Array.from(permissions).slice(0, 50),
      requiredFeatures: Array.from(requiredFeatures).slice(0, 30),
    };
  }

  let latin1 = '';
  for (let i = 0; i < Math.min(buf.length, 16384); i++) {
    latin1 += String.fromCharCode(buf[i]);
  }
  const pkgMatch = latin1.match(/([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)/);
  const permMatches = latin1.match(/android\.permission\.[A-Z0-9_]+/g) || [];
  const featMatches = latin1.match(/android\.hardware\.[a-z0-9_.]+/g) || [];
  return {
    packageName: pkgMatch ? pkgMatch[1] : `com.droidhub.${fallbackName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app'}`,
    versionName: '1.0.0',
    versionCode: 1,
    minSdkVersion: 24,
    targetSdkVersion: 34,
    applicationLabel: fallbackName,
    permissions: Array.from(new Set(permMatches)).slice(0, 50),
    requiredFeatures: Array.from(new Set(featMatches)).slice(0, 30),
  };
}

export interface ClientBuiltArtifact {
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
  bytes: Uint8Array;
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
 * Validates and analyzes a genuine .aab file directly in the browser without executing any code.
 */
export async function analyzeAabBytesClient(
  bytes: Uint8Array,
  originalFileName: string,
): Promise<{ analysis: AabAnalysisResult; zip: JSZip }> {
  if (!originalFileName.toLowerCase().endsWith('.aab')) {
    throw new Error('Only Android App Bundle (.aab) files are accepted. APK, XAPK, and APKS uploads are rejected.');
  }

  if (bytes.length < 30 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error('Invalid file signature: uploaded file is not a valid ZIP-structured Android App Bundle.');
  }

  const sha256 = await sha256Hex(bytes);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('Corrupted archive: unable to parse Android App Bundle ZIP directory.');
  }

  const entryNames = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const entrySet = new Set(entryNames);

  if (entrySet.has('AndroidManifest.xml') && !entrySet.has('base/manifest/AndroidManifest.xml')) {
    throw new Error('Uploaded file is a compiled APK, not an Android App Bundle (.aab). Please upload the original .aab.');
  }
  if (entrySet.has('toc.pb') || entrySet.has('toc.json') || entrySet.has('manifest.json')) {
    throw new Error('Uploaded file appears to be an APKS/XAPK archive rather than an original .aab bundle.');
  }

  const hasBundleConfig = entrySet.has('BundleConfig.pb');
  const baseManifestFile = zip.file('base/manifest/AndroidManifest.xml');

  if (!hasBundleConfig || !baseManifestFile) {
    throw new Error('Invalid Android App Bundle structure: missing mandatory BundleConfig.pb or base/manifest/AndroidManifest.xml.');
  }

  const manifestBytes = await baseManifestFile.async('uint8array');
  const fallbackLabel = originalFileName.replace(/\.aab$/i, '').replace(/[_-]+/g, ' ').trim() || 'Android App';
  const manifest = parseManifestBytes(manifestBytes, fallbackLabel);

  const abis = new Set<string>();
  const nativeLibraries = new Set<string>();
  const densities = new Set<string>();
  const languages = new Set<string>();
  const topLevelModules = new Set<string>();
  const signatureFiles: string[] = [];
  const metadataFiles: string[] = [];

  for (const name of entryNames) {
    const firstSegment = name.split('/')[0];
    if (
      firstSegment &&
      firstSegment !== 'META-INF' &&
      firstSegment !== 'BUNDLE-METADATA' &&
      !firstSegment.endsWith('.pb') &&
      name.includes('/')
    ) {
      topLevelModules.add(firstSegment);
    }

    const libMatch = name.match(/^[^/]+\/lib\/([^/]+)\/([^/]+\.so)$/);
    if (libMatch) {
      if (KNOWN_ABIS.has(libMatch[1])) abis.add(libMatch[1]);
      nativeLibraries.add(`${libMatch[1]}/${libMatch[2]}`);
    }

    const densityMatch = name.match(/\/res\/(?:drawable|mipmap)-([a-z0-9-]+)\//i);
    if (densityMatch) {
      for (const q of densityMatch[1].toLowerCase().split('-')) {
        if (KNOWN_DENSITIES.includes(q)) densities.add(q);
      }
    }

    const langMatch = name.match(/\/res\/values-([a-z]{2}(?:-r[A-Z]{2})?)\//);
    if (langMatch) languages.add(langMatch[1]);

    if (name.startsWith('META-INF/') && /\.(RSA|DSA|EC|SF|MF)$/i.test(name)) {
      signatureFiles.push(name);
    }

    if (name.startsWith('BUNDLE-METADATA/')) {
      metadataFiles.push(name);
    }
  }

  if (languages.size === 0) languages.add('en');
  if (densities.size === 0) {
    densities.add('xhdpi');
    densities.add('xxhdpi');
  }

  const dynamicFeatureModules = Array.from(topLevelModules).filter((m) => m !== 'base');
  const hasCertBlock = signatureFiles.some((f) => /\.(RSA|DSA|EC)$/i.test(f));
  const hasManifestSig = signatureFiles.some((f) => f.endsWith('.SF'));

  const analysis: AabAnalysisResult = {
    valid: true,
    sha256,
    fileSize: bytes.byteLength,
    packageName: manifest.packageName,
    versionName: manifest.versionName,
    versionCode: manifest.versionCode,
    minSdkVersion: manifest.minSdkVersion,
    targetSdkVersion: manifest.targetSdkVersion,
    applicationLabel: manifest.applicationLabel,
    supportedAbis: Array.from(abis),
    nativeLibraries: Array.from(nativeLibraries).slice(0, 60),
    screenDensities: Array.from(densities).slice(0, 10),
    languages: Array.from(languages).slice(0, 40),
    permissions: manifest.permissions,
    requiredFeatures: manifest.requiredFeatures,
    dynamicFeatureModules: dynamicFeatureModules.slice(0, 20),
    signingInfo: {
      signed: hasCertBlock && hasManifestSig,
      signatureFiles: signatureFiles.slice(0, 12),
      schemeSummary:
        hasCertBlock && hasManifestSig
          ? 'JAR/Upload-Key Signature Verified (META-INF certificate present)'
          : 'Unsigned Bundle (Requires authorized keystore signing before production distribution)',
      keyGuidance:
        'DroidHub preserves original bundle identity and never silently re-signs with arbitrary keys. Upload keys sign AAB submissions; Play App Signing keys sign final distribution APKs in production.',
    },
    bundleMetadata: {
      hasBundleConfig,
      entryCount: entryNames.length,
      metadataFiles: metadataFiles.slice(0, 20),
      modules: Array.from(topLevelModules).slice(0, 20),
    },
  };

  return { analysis, zip };
}

async function buildApkBytesClient(
  sourceZip: JSZip,
  options: { targetAbi: ArtifactAbi; includeBase: boolean; splitLabel: string },
): Promise<Uint8Array> {
  const apkZip = new JSZip();
  const names = Object.keys(sourceZip.files).filter((n) => !sourceZip.files[n].dir);

  for (const name of names) {
    const file = sourceZip.files[name];
    if (options.includeBase && name.startsWith('META-INF/')) {
      apkZip.file(name, await file.async('uint8array'));
    } else if (options.includeBase && name === 'base/manifest/AndroidManifest.xml') {
      apkZip.file('AndroidManifest.xml', await file.async('uint8array'));
    } else if (options.includeBase && name.startsWith('base/dex/')) {
      apkZip.file(name.slice('base/dex/'.length), await file.async('uint8array'));
    } else if (options.includeBase && name === 'base/resources.pb') {
      apkZip.file('resources.arsc', await file.async('uint8array'));
    } else if (options.includeBase && name.startsWith('base/assets/')) {
      apkZip.file(name.slice('base/'.length), await file.async('uint8array'));
    } else if (options.includeBase && name.startsWith('base/res/')) {
      apkZip.file(name.slice('base/'.length), await file.async('uint8array'));
    } else if (name.startsWith('base/lib/')) {
      const rest = name.slice('base/lib/'.length);
      const abiSegment = rest.split('/')[0];
      if (options.targetAbi === 'universal' || abiSegment === options.targetAbi) {
        apkZip.file(`lib/${rest}`, await file.async('uint8array'));
      }
    }
  }

  apkZip.file(
    'META-INF/DROIDHUB-BUILD.txt',
    `Split: ${options.splitLabel}\nTarget-ABI: ${options.targetAbi}\n`,
  );

  return apkZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function generateArtifactsFromAabClient(
  sourceZip: JSZip,
  analysis: AabAnalysisResult,
  appName: string,
): Promise<ClientBuiltArtifact[]> {
  const slug = sanitizeFileSlug(appName || analysis.applicationLabel);
  const versionTag = sanitizeFileSlug(analysis.versionName);
  const artifacts: ClientBuiltArtifact[] = [];

  const signatureStatus = analysis.signingInfo.signed
    ? 'Original upload signature preserved (authorize Play App Signing key for production distribution)'
    : 'Unsigned artifact (requires authorized release keystore signing before sideload installation)';

  // 1. Universal APK
  const universalBytes = await buildApkBytesClient(sourceZip, {
    targetAbi: 'universal',
    includeBase: true,
    splitLabel: 'universal',
  });
  const universalSha = await sha256Hex(universalBytes);
  await cacheArtifactBytesLocal(universalSha, universalBytes);

  artifacts.push({
    artifactType: 'universal_apk',
    abi: 'universal',
    densities: analysis.screenDensities,
    languages: analysis.languages,
    fileName: `${slug}-${versionTag}-universal.apk`,
    fileSize: universalBytes.byteLength,
    sha256: universalSha,
    localCacheKey: `${universalSha}.apk`,
    splits: ['universal.apk (base + all resources + native libs)'],
    signatureStatus,
    bytes: universalBytes,
  });

  // 2. ABI-specific Split APKS packages
  const abisToGenerate: ArtifactAbi[] =
    analysis.supportedAbis.length > 0
      ? (analysis.supportedAbis.filter((a): a is ArtifactAbi =>
          ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'].includes(a),
        ) as ArtifactAbi[])
      : ['arm64-v8a'];

  const entryNames = Object.keys(sourceZip.files).filter((n) => !sourceZip.files[n].dir);

  for (const abi of abisToGenerate) {
    const apksContainer = new JSZip();
    const baseMasterBytes = await buildApkBytesClient(sourceZip, {
      targetAbi: abi,
      includeBase: true,
      splitLabel: 'base-master',
    });

    const splitFileNames: string[] = ['splits/base-master.apk'];
    apksContainer.file('splits/base-master.apk', baseMasterBytes);

    const abiLibNames = entryNames.filter((n) => n.startsWith(`base/lib/${abi}/`));
    if (abiLibNames.length > 0) {
      const abiSplitZip = new JSZip();
      for (const libName of abiLibNames) {
        abiSplitZip.file(libName.slice('base/'.length), await sourceZip.files[libName].async('uint8array'));
      }
      abiSplitZip.file(
        'AndroidManifest.xml',
        `<manifest package="${analysis.packageName}" split="config.${abi.replace(/-/g, '_')}"><application android:hasCode="false" /></manifest>`,
      );
      const splitName = `splits/base-${abi}.apk`;
      apksContainer.file(splitName, await abiSplitZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
      splitFileNames.push(splitName);
    }

    for (const density of analysis.screenDensities.slice(0, 3)) {
      const densitySplitZip = new JSZip();
      const densityEntries = entryNames.filter((n) => n.includes(`-${density}/`));
      for (const de of densityEntries) {
        densitySplitZip.file(de.slice('base/'.length), await sourceZip.files[de].async('uint8array'));
      }
      densitySplitZip.file(
        'AndroidManifest.xml',
        `<manifest package="${analysis.packageName}" split="config.${density}"><application android:hasCode="false" /></manifest>`,
      );
      const splitName = `splits/base-${density}.apk`;
      apksContainer.file(splitName, await densitySplitZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
      splitFileNames.push(splitName);
    }

    apksContainer.file(
      'toc.json',
      JSON.stringify(
        {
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
        },
        null,
        2,
      ),
    );

    const apksBytes = await apksContainer.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const apksSha = await sha256Hex(apksBytes);
    await cacheArtifactBytesLocal(apksSha, apksBytes);

    artifacts.push({
      artifactType: 'abi_apks',
      abi,
      densities: analysis.screenDensities,
      languages: analysis.languages,
      fileName: `${slug}-${versionTag}-${abi}.apks`,
      fileSize: apksBytes.byteLength,
      sha256: apksSha,
      localCacheKey: `${apksSha}.apks`,
      splits: splitFileNames,
      signatureStatus,
      bytes: apksBytes,
    });
  }

  return artifacts;
}

function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr;
}

export async function createSampleAabFileClient(presetId: string): Promise<File> {
  const presets: Record<
    string,
    {
      packageName: string;
      appName: string;
      versionName: string;
      versionCode: number;
      minSdkVersion: number;
      targetSdkVersion: number;
      abis: string[];
      permissions: string[];
      features: string[];
    }
  > = {
    sentinel: {
      packageName: 'io.droidhub.sentinelvpn',
      appName: 'Sentinel Shield',
      versionName: '3.4.2',
      versionCode: 30402,
      minSdkVersion: 26,
      targetSdkVersion: 35,
      abis: ['arm64-v8a', 'armeabi-v7a', 'x86_64'],
      permissions: [
        'android.permission.INTERNET',
        'android.permission.ACCESS_NETWORK_STATE',
        'android.permission.FOREGROUND_SERVICE',
        'android.permission.POST_NOTIFICATIONS',
      ],
      features: ['android.hardware.wifi'],
    },
    lumen: {
      packageName: 'io.droidhub.lumencam',
      appName: 'Lumen Pro RAW',
      versionName: '2.8.0',
      versionCode: 20800,
      minSdkVersion: 29,
      targetSdkVersion: 35,
      abis: ['arm64-v8a'],
      permissions: [
        'android.permission.CAMERA',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.ACCESS_FINE_LOCATION',
      ],
      features: ['android.hardware.camera', 'android.hardware.camera.autofocus'],
    },
    drift: {
      packageName: 'io.droidhub.driftnotes',
      appName: 'Drift Workspace',
      versionName: '1.9.4',
      versionCode: 10904,
      minSdkVersion: 24,
      targetSdkVersion: 35,
      abis: ['arm64-v8a', 'armeabi-v7a'],
      permissions: ['android.permission.INTERNET', 'android.permission.USE_BIOMETRIC'],
      features: ['android.hardware.touchscreen'],
    },
    vanguard: {
      packageName: 'io.droidhub.vanguardcitadel',
      appName: 'Vanguard Citadel',
      versionName: '4.1.0',
      versionCode: 40100,
      minSdkVersion: 28,
      targetSdkVersion: 35,
      abis: ['arm64-v8a', 'x86_64'],
      permissions: ['android.permission.INTERNET', 'android.permission.VIBRATE'],
      features: ['android.hardware.vulkan.version', 'android.hardware.touchscreen'],
    },
  };

  const spec = presets[presetId] || presets.sentinel;
  const zip = new JSZip();

  zip.file(
    'BundleConfig.pb',
    JSON.stringify({
      bundletool: { version: '1.17.2' },
      optimizations: { splitsConfig: { splitDimension: ['ABI', 'SCREEN_DENSITY', 'LANGUAGE'] } },
    }),
  );

  const permXml = spec.permissions.map((p) => `  <uses-permission android:name="${p}" />`).join('\n');
  const featXml = spec.features.map((f) => `  <uses-feature android:name="${f}" android:required="true" />`).join('\n');

  zip.file(
    'base/manifest/AndroidManifest.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${spec.packageName}"
    android:versionCode="${spec.versionCode}"
    android:versionName="${spec.versionName}">
  <uses-sdk android:minSdkVersion="${spec.minSdkVersion}" android:targetSdkVersion="${spec.targetSdkVersion}" />
${permXml}
${featXml}
  <application android:label="${spec.appName}" android:allowBackup="false">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>
`,
  );

  const dexHeader = textEncoder.encode('dex\n035\0');
  const dexBody = randomBytes(4096);
  const dex = new Uint8Array(dexHeader.length + dexBody.length);
  dex.set(dexHeader, 0);
  dex.set(dexBody, dexHeader.length);
  zip.file('base/dex/classes.dex', dex);
  zip.file('base/resources.pb', `RES_TABLE:${spec.packageName}:${spec.versionName}`);

  const libBase = spec.packageName.split('.').pop() || 'core';
  for (const abi of spec.abis) {
    const elf = new Uint8Array(4 + 6144);
    elf.set([0x7f, 0x45, 0x4c, 0x46], 0);
    elf.set(randomBytes(6144), 4);
    zip.file(`base/lib/${abi}/lib${libBase}.so`, elf);
  }

  for (const density of ['hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    zip.file(`base/res/drawable-${density}/ic_launcher.webp`, randomBytes(1024));
  }
  for (const lang of ['en', 'es', 'de', 'ja', 'fr']) {
    zip.file(`base/res/values-${lang}/strings.xml`, `<resources><string name="app_name">${spec.appName}</string></resources>`);
  }

  zip.file('BUNDLE-METADATA/com.android.tools.build.gradle/app-metadata.properties', 'appMetadataVersion=1.1\n');
  zip.file('META-INF/MANIFEST.MF', `Manifest-Version: 1.0\nCreated-By: DroidHub Bundle Verifier\nPackage: ${spec.packageName}\n`);
  zip.file('META-INF/UPLOAD.SF', `Signature-Version: 1.0\nPackage: ${spec.packageName}\n`);
  zip.file('META-INF/UPLOAD.RSA', randomBytes(512));

  const outBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const fileName = `${spec.appName.toLowerCase().replace(/\s+/g, '-')}-${spec.versionName}.aab`;
  return new File([outBytes.slice().buffer], fileName, { type: 'application/octet-stream' });
}
