export type AndroidAbi = 'arm64-v8a' | 'armeabi-v7a' | 'x86_64' | 'x86' | 'unknown';
export type ArtifactAbi = 'universal' | 'master' | 'arm64-v8a' | 'armeabi-v7a' | 'x86_64' | 'x86';
export type ArtifactType = 'master_apks' | 'universal_apk' | 'abi_apks' | 'split_apk';

export interface CategoryDoc {
  id: string;
  name: string;
  slug: string;
  description: string;
  sortOrder: number;
  createdAt?: unknown;
}

export interface PlatformSettingsDoc {
  rootFolderId: string;
  rootFolderName: string;
  originalAabFolderId: string;
  generatedApkFolderId: string;
  connectedEmail: string;
  updatedByUid: string;
  updatedAt?: unknown;
}

export interface ApplicationDoc {
  id: string;
  name: string;
  slug: string;
  packageName: string;
  developer: string;
  categoryId: string;
  categoryName: string;
  shortDescription: string;
  description: string;
  iconUrl: string;
  screenshots: string[];
  published: boolean;
  latestVersionId: string;
  latestVersionName: string;
  latestVersionCode: number;
  latestFileSize: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  supportedAbis: string[];
  supportedDensities: string[];
  supportedLanguages: string[];
  permissions: string[];
  requiredFeatures: string[];
  downloadCount: number;
  signingSummary: string;
  signingCertSha256?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ApplicationVersionDoc {
  id: string;
  appId: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  packageName: string;
  applicationLabel: string;
  releaseNotes: string;
  status: 'processing' | 'ready' | 'published' | 'archived' | 'failed';
  originalAabDriveFileId: string;
  originalAabDrivePath: string;
  originalAabSha256: string;
  originalAabSize: number;
  supportedAbis: string[];
  nativeLibraries: string[];
  screenDensities: string[];
  languages: string[];
  permissions: string[];
  requiredFeatures: string[];
  dynamicFeatureModules: string[];
  signingSummary: string;
  signingCertSha256?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ApkArtifactDoc {
  id: string;
  appId: string;
  versionId: string;
  versionName: string;
  versionCode: number;
  artifactType: ArtifactType;
  abi: ArtifactAbi;
  densities: string[];
  languages: string[];
  minSdkVersion: number;
  targetSdkVersion: number;
  fileName: string;
  fileSize: number;
  sha256: string;
  driveFileId: string;
  drivePath: string;
  localCacheKey: string;
  splits: string[];
  signatureStatus: string;
  signingCertSha256?: string;
  hasPublicMirror?: boolean;
  publicChunkCount?: number;
  createdByUid: string;
  createdAt?: unknown;
}

export interface AabUploadJobDoc {
  id: string;
  appId: string;
  appName: string;
  fileName: string;
  fileSize: number;
  sha256: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  status: 'validating' | 'uploading_aab' | 'analyzing' | 'generating_apks' | 'uploading_apks' | 'completed' | 'failed';
  driveFileId: string;
  artifactsGenerated: number;
  errorMessage: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GoogleDriveFileDoc {
  id: string;
  driveFileId: string;
  fileName: string;
  drivePath: string;
  fileRole: 'original_aab' | 'generated_apk' | 'icon' | 'screenshot';
  appId: string;
  appName: string;
  versionName: string;
  fileSize: number;
  sha256: string;
  syncStatus: 'synced' | 'missing' | 'deleted' | 'failed';
  lastVerifiedAt?: unknown;
  createdByUid: string;
  createdAt?: unknown;
}

export interface DeviceProfile {
  id?: string;
  ownerId?: string;
  deviceName: string;
  isAndroid: boolean;
  androidVersion: string;
  apiLevel: number;
  manufacturer: string;
  model: string;
  abi: AndroidAbi;
  screenDensity: string;
  screenResolution: string;
  browserInfo: string;
  locale: string;
  hardwareFeatures?: string[];
  missingFields?: ('androidVersion' | 'abi' | 'screenDensity')[];
  source: 'detected' | 'client_hints' | 'manual' | 'bundletool_spec';
  confidence: 'high' | 'partial' | 'unverified';
}

export interface VerificationReport {
  fileExists: boolean;
  sha256Verified: boolean;
  packageNameVerified: boolean;
  versionCodeVerified: boolean;
  signingCertVerified: boolean;
  splitsComplete: boolean;
  deviceCompatible: boolean;
  certificateSha256: string;
  computedSha256: string;
  packageName: string;
  versionCode: number;
  details: string[];
}

export interface PreparedPackageResult {
  compatible: boolean;
  deliveryType: 'direct_apk' | 'split_apks';
  fileName: string;
  fileSize: number;
  sha256: string;
  matchedAbi: string;
  matchedDensity: string;
  matchedLanguage: string;
  selectedSplits: string[];
  requiredModules: string[];
  sourceArtifactId: string;
  sourceArtifactSha256: string;
  extractionEngine: 'server_extract_apks' | 'client_extract_apks';
  downloadUrl?: string;
  expiresAt?: number;
  verification: VerificationReport;
}

export interface CompatibilityResult {
  compatible: boolean;
  status: 'compatible' | 'compatible_fallback' | 'incompatible' | 'needs_confirmation';
  recommendedArtifact: ApkArtifactDoc | null;
  requiredAndroidLabel: string;
  abiCompatibility: string;
  requiredComponents: string[];
  installMethod: 'direct_apk' | 'split_apks_installer' | 'none';
  explanation: string;
  warnings: string[];
  missingDeviceFields?: ('androidVersion' | 'abi' | 'screenDensity')[];
  matchedAbi?: string;
  matchedDensity?: string;
  matchedLanguage?: string;
}

export interface AabAnalysisResult {
  valid: boolean;
  sha256: string;
  fileSize: number;
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  applicationLabel: string;
  supportedAbis: string[];
  nativeLibraries: string[];
  screenDensities: string[];
  languages: string[];
  permissions: string[];
  requiredFeatures: string[];
  dynamicFeatureModules: string[];
  signingInfo: {
    signed: boolean;
    signatureFiles: string[];
    certificateSha256: string;
    schemeSummary: string;
    keyGuidance: string;
  };
  bundleMetadata: {
    hasBundleConfig: boolean;
    entryCount: number;
    metadataFiles: string[];
    modules: string[];
  };
}

export interface GeneratedArtifactSummary {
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
  signingCertSha256?: string;
  hasPublicMirror?: boolean;
  publicChunkCount?: number;
  driveFileId: string;
  drivePath: string;
}

export interface DownloadLogDoc {
  id: string;
  appId: string;
  appName: string;
  versionName: string;
  artifactName: string;
  abi: string;
  deviceModel: string;
  androidVersion: string;
  status: 'started' | 'completed' | 'failed';
  sha256: string;
  fileSize: number;
  createdByUid: string;
  createdAt?: unknown;
}

export type PublicAnalyticsEventType = 'app_view' | 'install_click' | 'download_success' | 'download_failed';

export interface PublicAnalyticsEventDoc {
  id: string;
  eventType: PublicAnalyticsEventType;
  appId: string;
  appName: string;
  appVersion: string;
  versionCode: number;
  selectedAbi: string;
  androidVersion: string;
  apiLevel: number;
  deviceModel: string;
  artifactName: string;
  sha256: string;
  fileSize: number;
  createdAt?: unknown;
}

export interface AuditLogDoc {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt?: unknown;
}

export const DEFAULT_CATEGORIES: Omit<CategoryDoc, 'createdAt'>[] = [
  { id: 'games', name: 'Games', slug: 'games', description: 'Action, strategy, puzzle, and indie Android games.', sortOrder: 1 },
  { id: 'social', name: 'Social', slug: 'social', description: 'Communities, feeds, and social networking apps.', sortOrder: 2 },
  { id: 'communication', name: 'Communication', slug: 'communication', description: 'Encrypted messaging, voice, and video clients.', sortOrder: 3 },
  { id: 'productivity', name: 'Productivity', slug: 'productivity', description: 'Notes, task workflows, and office suites.', sortOrder: 4 },
  { id: 'education', name: 'Education', slug: 'education', description: 'Languages, STEM learning, and reference tools.', sortOrder: 5 },
  { id: 'entertainment', name: 'Entertainment', slug: 'entertainment', description: 'Streaming, podcasts, comics, and media players.', sortOrder: 6 },
  { id: 'photography', name: 'Photography', slug: 'photography', description: 'RAW cameras, color grading, and photo editors.', sortOrder: 7 },
  { id: 'finance', name: 'Finance', slug: 'finance', description: 'Budgeting, banking, and expense management.', sortOrder: 8 },
  { id: 'tools', name: 'Tools', slug: 'tools', description: 'System utilities, privacy shields, and dev tools.', sortOrder: 9 },
  { id: 'lifestyle', name: 'Lifestyle', slug: 'lifestyle', description: 'Travel, wellness, weather, and daily utilities.', sortOrder: 10 },
];

export const SDK_TO_ANDROID_VERSION: Record<number, string> = {
  21: 'Android 5.0 (Lollipop)',
  22: 'Android 5.1 (Lollipop)',
  23: 'Android 6.0 (Marshmallow)',
  24: 'Android 7.0 (Nougat)',
  25: 'Android 7.1 (Nougat)',
  26: 'Android 8.0 (Oreo)',
  27: 'Android 8.1 (Oreo)',
  28: 'Android 9 (Pie)',
  29: 'Android 10',
  30: 'Android 11',
  31: 'Android 12',
  32: 'Android 12L',
  33: 'Android 13',
  34: 'Android 14',
  35: 'Android 15',
  36: 'Android 16',
};

export function sdkToAndroidLabel(sdk: number): string {
  return SDK_TO_ANDROID_VERSION[sdk] || `Android API ${sdk}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
