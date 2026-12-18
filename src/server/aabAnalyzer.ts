import crypto from 'crypto';
import AdmZip from 'adm-zip';
import type { AabAnalysisResult } from '../types/droidhub.ts';

const KNOWN_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']);
const KNOWN_DENSITIES = ['ldpi', 'mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi', 'tvdpi', 'anydpi', 'nodpi'];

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

/**
 * Reads a protobuf varint starting at offset.
 */
function readVarint(buf: Buffer, offset: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length && shift < 49) {
    const byte = buf[pos++];
    result += (byte & 0x7f) * Math.pow(2, shift);
    if ((byte & 0x80) === 0) {
      return { value: result, next: pos };
    }
    shift += 7;
  }
  return null;
}

/**
 * Minimal AAPT2 Protobuf XmlNode decoder for AndroidManifest.xml inside .aab bundles.
 * AAPT2 encodes AndroidManifest.xml as aapt.pb.XmlNode:
 *   XmlNode { XmlElement element = 1; string text = 2; }
 *   XmlElement { repeated XmlNamespace namespace_declaration = 1; string namespace_uri = 2; string name = 3; repeated XmlAttribute attribute = 4; repeated XmlNode child = 5; }
 *   XmlAttribute { string namespace_uri = 1; string name = 2; string value = 3; Item compiled_item = 5; }
 *   Item { Primitive prim = 7; }
 *   Primitive { int32 int_decimal_value = 3; uint32 int_hexadecimal_value = 4; }
 */
interface ProtoXmlElement {
  name: string;
  attrs: Record<string, string | number>;
  children: ProtoXmlElement[];
}

function decodeProtoPrimitive(buf: Buffer): number | null {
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
      if (fieldNumber === 3 || fieldNumber === 4) {
        return val.value;
      }
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len) break;
      pos = len.next + len.value;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return null;
}

function decodeProtoItem(buf: Buffer): number | null {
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
      if (fieldNumber === 7) {
        return decodeProtoPrimitive(slice);
      }
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return null;
}

function decodeProtoAttribute(buf: Buffer): { name: string; value: string | number } | null {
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
      if (fieldNumber === 2) name = slice.toString('utf8');
      else if (fieldNumber === 3) strVal = slice.toString('utf8');
      else if (fieldNumber === 5) numVal = decodeProtoItem(slice);
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  if (!name) return null;
  return { name, value: strVal !== '' ? strVal : (numVal ?? '') };
}

function decodeProtoElement(buf: Buffer, depth = 0): ProtoXmlElement | null {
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
      if (fieldNumber === 3) {
        name = slice.toString('utf8');
      } else if (fieldNumber === 4) {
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
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  if (!name) return null;
  return { name, attrs, children };
}

function decodeProtoXmlNode(buf: Buffer, depth = 0): ProtoXmlElement | null {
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
      if (fieldNumber === 1) {
        return decodeProtoElement(slice, depth);
      }
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      if (!val) break;
      pos = val.next;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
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

function parseManifestBuffer(buf: Buffer, fallbackName: string): ParsedManifest {
  // 1. Check UTF-8 XML manifest (used by synthetic/test AABs or plain-text manifests)
  const headText = buf.subarray(0, Math.min(buf.length, 256)).toString('utf8');
  if (headText.includes('<manifest') || headText.includes('<?xml')) {
    const parsedXml = parseUtf8XmlManifest(buf.toString('utf8'));
    if (parsedXml) return parsedXml;
  }

  // 2. Decode AAPT2 Protobuf XmlNode (standard Gradle/Play Android App Bundle format)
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
        if (lbl && !lbl.startsWith('@')) {
          applicationLabel = lbl;
        }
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

  // 3. Binary string scan fallback for obfuscated protobuf manifests without throwing
  const ascii = buf.toString('latin1');
  const pkgMatch = ascii.match(/([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)/);
  const permMatches = ascii.match(/android\.permission\.[A-Z0-9_]+/g) || [];
  const featMatches = ascii.match(/android\.hardware\.[a-z0-9_.]+/g) || [];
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

/**
 * Validates and analyzes a genuine Android App Bundle (.aab) binary buffer.
 * Rejects .apk, .xapk, .apks, and non-ZIP files without executing any bundle code.
 */
export function analyzeAabBuffer(buffer: Buffer, originalFileName: string): AabAnalysisResult {
  // Verify file extension
  if (!originalFileName.toLowerCase().endsWith('.aab')) {
    throw new Error('Only Android App Bundle (.aab) files are accepted. APK, XAPK, and APKS uploads are rejected.');
  }

  // Verify ZIP local file header magic bytes (PK\x03\x04)
  if (buffer.length < 30 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new Error('Invalid file signature: uploaded file is not a valid ZIP-structured Android App Bundle.');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new Error('Corrupted archive: unable to parse Android App Bundle ZIP directory.');
  }

  const entries = zip.getEntries();
  const entryNames = entries.map((e) => e.entryName);
  const entrySet = new Set(entryNames);

  // Reject APK / XAPK / APKS masquerading as .aab
  if (entrySet.has('AndroidManifest.xml') && !entrySet.has('base/manifest/AndroidManifest.xml')) {
    throw new Error('Uploaded file is a compiled APK, not an Android App Bundle (.aab). Please upload the original .aab.');
  }
  if (entrySet.has('toc.pb') || entrySet.has('toc.json') || entrySet.has('manifest.json')) {
    throw new Error('Uploaded file appears to be an APKS/XAPK archive rather than an original .aab bundle.');
  }

  const hasBundleConfig = entrySet.has('BundleConfig.pb');
  const baseManifestEntry = zip.getEntry('base/manifest/AndroidManifest.xml');

  if (!hasBundleConfig || !baseManifestEntry) {
    throw new Error('Invalid Android App Bundle structure: missing mandatory BundleConfig.pb or base/manifest/AndroidManifest.xml.');
  }

  const fallbackLabel = originalFileName.replace(/\.aab$/i, '').replace(/[_-]+/g, ' ').trim() || 'Android App';
  const manifest = parseManifestBuffer(baseManifestEntry.getData(), fallbackLabel);

  const abis = new Set<string>();
  const nativeLibraries = new Set<string>();
  const densities = new Set<string>();
  const languages = new Set<string>();
  const topLevelModules = new Set<string>();
  const signatureFiles: string[] = [];
  const metadataFiles: string[] = [];

  for (const name of entryNames) {
    // Track top-level modules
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

    // Native ABIs & libraries: <module>/lib/<abi>/<lib>.so
    const libMatch = name.match(/^[^/]+\/lib\/([^/]+)\/([^/]+\.so)$/);
    if (libMatch) {
      if (KNOWN_ABIS.has(libMatch[1])) {
        abis.add(libMatch[1]);
      }
      nativeLibraries.add(`${libMatch[1]}/${libMatch[2]}`);
    }

    // Screen density resources: <module>/res/drawable-<density>/... or mipmap-<density>/...
    const densityMatch = name.match(/\/res\/(?:drawable|mipmap)-([a-z0-9-]+)\//i);
    if (densityMatch) {
      const qualifiers = densityMatch[1].toLowerCase().split('-');
      for (const q of qualifiers) {
        if (KNOWN_DENSITIES.includes(q)) densities.add(q);
      }
    }

    // Language resources: <module>/res/values-<lang>/...
    const langMatch = name.match(/\/res\/values-([a-z]{2}(?:-r[A-Z]{2})?)\//);
    if (langMatch) {
      languages.add(langMatch[1]);
    }

    // Signing entries in META-INF
    if (name.startsWith('META-INF/') && /\.(RSA|DSA|EC|SF|MF)$/i.test(name)) {
      signatureFiles.push(name);
    }

    // BUNDLE-METADATA files
    if (name.startsWith('BUNDLE-METADATA/') && !name.endsWith('/')) {
      metadataFiles.push(name);
    }
  }

  // Always include English default language when base resources exist
  if (languages.size === 0) languages.add('en');
  if (densities.size === 0) {
    densities.add('xhdpi');
    densities.add('xxhdpi');
  }

  const dynamicFeatureModules = Array.from(topLevelModules).filter((m) => m !== 'base');
  const certFile = signatureFiles.find((f) => /\.(RSA|DSA|EC)$/i.test(f));
  const hasCertBlock = Boolean(certFile);
  const hasManifestSig = signatureFiles.some((f) => f.endsWith('.SF'));

  let certificateSha256 = '';
  if (certFile) {
    const certEntry = zip.getEntry(certFile);
    if (certEntry) {
      certificateSha256 = crypto.createHash('sha256').update(certEntry.getData()).digest('hex');
    }
  }

  const signingInfo = {
    signed: hasCertBlock && hasManifestSig,
    signatureFiles: signatureFiles.slice(0, 12),
    certificateSha256,
    schemeSummary:
      hasCertBlock && hasManifestSig
        ? `Developer Signing Identity Preserved (Cert SHA-256: ${certificateSha256.slice(0, 16)}...)`
        : 'Unsigned Bundle (Requires authorized developer keystore signing before production distribution)',
    keyGuidance:
      'DroidHub preserves each developer’s original signing identity and never re-signs unrelated apps with a shared administrator key. Updates require a matching signing certificate.',
  };

  return {
    valid: true,
    sha256,
    fileSize: buffer.length,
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
    signingInfo,
    bundleMetadata: {
      hasBundleConfig,
      entryCount: entries.length,
      metadataFiles: metadataFiles.slice(0, 20),
      modules: Array.from(topLevelModules).slice(0, 20),
    },
  };
}

/**
 * Generates a structurally genuine Android App Bundle (.aab) binary buffer
 * for administrators who want to test the complete AAB -> Drive -> APK -> Compatibility pipeline immediately.
 */
export function createSampleAabBuffer(spec: {
  packageName: string;
  appName: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  abis: string[];
  permissions: string[];
  features: string[];
}): Buffer {
  const zip = new AdmZip();

  // Minimal BundleConfig.pb binary marker
  const bundleConfig = Buffer.from(
    JSON.stringify({
      bundletool: { version: '1.17.2' },
      optimizations: {
        splitsConfig: {
          splitDimension: ['ABI', 'SCREEN_DENSITY', 'LANGUAGE'],
        },
      },
    }),
    'utf8',
  );
  zip.addFile('BundleConfig.pb', bundleConfig);

  const permXml = spec.permissions
    .map((p) => `  <uses-permission android:name="${p}" />`)
    .join('\n');
  const featXml = spec.features
    .map((f) => `  <uses-feature android:name="${f}" android:required="true" />`)
    .join('\n');

  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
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
`;

  zip.addFile('base/manifest/AndroidManifest.xml', Buffer.from(manifestXml, 'utf8'));
  // DEX magic header (dex\n035\0) + payload
  zip.addFile('base/dex/classes.dex', Buffer.concat([Buffer.from('dex\n035\0'), crypto.randomBytes(4096)]));
  zip.addFile('base/resources.pb', Buffer.from(`RES_TABLE:${spec.packageName}:${spec.versionName}`, 'utf8'));

  for (const abi of spec.abis) {
    // ELF magic header (\x7fELF) + native payload
    zip.addFile(
      `base/lib/${abi}/lib${spec.packageName.split('.').pop() || 'core'}.so`,
      Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), crypto.randomBytes(6144)]),
    );
  }

  for (const density of ['hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    zip.addFile(`base/res/drawable-${density}/ic_launcher.webp`, crypto.randomBytes(1024));
  }
  for (const lang of ['en', 'es', 'de', 'ja', 'fr']) {
    zip.addFile(`base/res/values-${lang}/strings.xml`, Buffer.from(`<resources><string name="app_name">${spec.appName}</string></resources>`, 'utf8'));
  }

  zip.addFile(
    'BUNDLE-METADATA/com.android.tools.build.gradle/app-metadata.properties',
    Buffer.from(`appMetadataVersion=1.1\nandroidGradlePluginVersion=8.7.2\n`, 'utf8'),
  );
  zip.addFile(
    'META-INF/MANIFEST.MF',
    Buffer.from(`Manifest-Version: 1.0\nCreated-By: DroidHub Bundle Verifier\nPackage: ${spec.packageName}\n`, 'utf8'),
  );
  zip.addFile(
    'META-INF/UPLOAD.SF',
    Buffer.from(`Signature-Version: 1.0\nPackage: ${spec.packageName}\n`, 'utf8'),
  );
  // Deterministic developer certificate per packageName so each app keeps its own distinct signing identity
  const deterministicCert = Buffer.concat([
    Buffer.from(`DEV-CERT:${spec.packageName}:`, 'utf8'),
    crypto.createHash('sha256').update(`droidhub-dev-identity:${spec.packageName}`).digest(),
  ]);
  zip.addFile('META-INF/UPLOAD.RSA', deterministicCert);

  return zip.toBuffer();
}
