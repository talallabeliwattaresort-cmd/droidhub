import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  DEFAULT_CATEGORIES,
  type AabAnalysisResult,
  type AabUploadJobDoc,
  type ApkArtifactDoc,
  type ApplicationDoc,
  type ApplicationVersionDoc,
  type AuditLogDoc,
  type CategoryDoc,
  type DeviceProfile,
  type DownloadLogDoc,
  type GeneratedArtifactSummary,
  type GoogleDriveFileDoc,
  type PlatformSettingsDoc,
  type PublicAnalyticsEventDoc,
  type PublicAnalyticsEventType,
} from '../types/droidhub.ts';
import {
  decodeBase64ChunksToBytes,
  encodeBytesToBase64Chunks,
  sha256Hex,
} from './aabClientProcessor.ts';

function sanitizeId(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || `id_${Date.now()}`;
}

function sanitizeSlug(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || `app-${Date.now()}`;
}

function makeUniqueId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

// -----------------------------------------------------------------------------
// Categories
// -----------------------------------------------------------------------------
export async function fetchCategories(): Promise<CategoryDoc[]> {
  const path = 'categories';
  try {
    const q = query(collection(db, path), where('sortOrder', '>=', 0), orderBy('sortOrder', 'asc'), limit(30));
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_CATEGORIES;
    }
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function ensureDefaultCategories(): Promise<void> {
  const path = 'categories';
  try {
    const existing = await getDocs(query(collection(db, path), where('sortOrder', '>=', 0), limit(1)));
    if (!existing.empty) return;
    const batch = writeBatch(db);
    for (const cat of DEFAULT_CATEGORIES) {
      batch.set(doc(db, path, cat.id), {
        name: cat.name,
        slug: cat.slug,
        description: cat.description,
        sortOrder: cat.sortOrder,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createCategory(name: string, description: string, sortOrder: number): Promise<void> {
  const slug = sanitizeId(name);
  const path = `categories/${slug}`;
  try {
    await setDoc(doc(db, 'categories', slug), {
      name: name.trim().slice(0, 64),
      slug,
      description: description.trim().slice(0, 240),
      sortOrder: Math.max(0, Math.min(999, Math.round(sortOrder))),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// -----------------------------------------------------------------------------
// Platform / Google Drive Settings (Admin-only)
// -----------------------------------------------------------------------------
export async function fetchDriveSettings(): Promise<PlatformSettingsDoc | null> {
  const path = 'settings/driveConfig';
  try {
    const snap = await getDoc(doc(db, 'settings', 'driveConfig'));
    if (!snap.exists()) return null;
    return snap.data() as PlatformSettingsDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveDriveSettings(
  settings: Omit<PlatformSettingsDoc, 'updatedByUid' | 'updatedAt'>,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Administrator must be signed in.');
  const path = 'settings/driveConfig';
  try {
    await setDoc(doc(db, 'settings', 'driveConfig'), {
      rootFolderId: settings.rootFolderId.slice(0, 128),
      rootFolderName: settings.rootFolderName.slice(0, 120),
      originalAabFolderId: settings.originalAabFolderId.slice(0, 128),
      generatedApkFolderId: settings.generatedApkFolderId.slice(0, 128),
      connectedEmail: settings.connectedEmail.slice(0, 254),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// -----------------------------------------------------------------------------
// Applications (Public & Admin)
// -----------------------------------------------------------------------------
export async function fetchPublishedApplications(): Promise<ApplicationDoc[]> {
  const path = 'applications';
  try {
    const q = query(collection(db, path), where('published', '==', true), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ApplicationDoc, 'id'>) }))
      .sort((a, b) => (b.downloadCount || 0) - (a.downloadCount || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllApplicationsAdmin(): Promise<ApplicationDoc[]> {
  const path = 'applications';
  try {
    const q = query(collection(db, path), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ApplicationDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchApplicationDetail(
  appId: string,
  includeDrafts = false,
): Promise<{
  app: ApplicationDoc | null;
  versions: ApplicationVersionDoc[];
  artifacts: ApkArtifactDoc[];
}> {
  const appPath = `applications/${appId}`;
  try {
    const appSnap = await getDoc(doc(db, 'applications', appId));
    if (!appSnap.exists()) {
      return { app: null, versions: [], artifacts: [] };
    }
    const appData = { id: appSnap.id, ...(appSnap.data() as Omit<ApplicationDoc, 'id'>) };

    const versionsQuery = includeDrafts
      ? query(collection(db, 'applications', appId, 'versions'), limit(40))
      : query(
          collection(db, 'applications', appId, 'versions'),
          where('status', '==', 'published'),
          limit(40),
        );

    const artifactsQuery = includeDrafts
      ? query(collection(db, 'applications', appId, 'artifacts'), limit(80))
      : query(
          collection(db, 'applications', appId, 'artifacts'),
          where('appId', '==', appId),
          limit(80),
        );

    const [versionsSnap, artifactsSnap] = await Promise.all([
      getDocs(versionsQuery),
      getDocs(artifactsQuery),
    ]);

    const versions = versionsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ApplicationVersionDoc, 'id'>) }))
      .sort((a, b) => b.versionCode - a.versionCode);

    const artifacts = artifactsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ApkArtifactDoc, 'id'>) }))
      .sort((a, b) => b.versionCode - a.versionCode);

    return { app: appData, versions, artifacts };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, appPath);
  }
}

export async function fetchArtifactsForApp(appId: string): Promise<ApkArtifactDoc[]> {
  const path = `applications/${appId}/artifacts`;
  try {
    const q = query(collection(db, 'applications', appId, 'artifacts'), where('appId', '==', appId), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ApkArtifactDoc, 'id'>) }))
      .sort((a, b) => b.versionCode - a.versionCode);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAuditLog(
  action: string,
  targetType: string,
  targetId: string,
  summary: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) return;
  const logId = makeUniqueId('audit');
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      actorUid: user.uid,
      actorEmail: user.email.slice(0, 254),
      action: action.slice(0, 80),
      targetType: targetType.slice(0, 64),
      targetId: targetId.slice(0, 128),
      summary: summary.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

/**
 * Persists a complete processed AAB release (Application + Version + APK Artifacts + Upload Job + Drive File Registry + Audit Log) to Firestore.
 */
export async function saveProcessedReleaseToFirestore(params: {
  existingApp?: ApplicationDoc | null;
  appName: string;
  developer: string;
  categoryId: string;
  categoryName: string;
  shortDescription: string;
  description: string;
  iconUrl: string;
  screenshots: string[];
  releaseNotes: string;
  publishImmediately: boolean;
  analysis: AabAnalysisResult;
  originalAab: {
    driveFileId: string;
    drivePath: string;
    fileName: string;
    fileSize: number;
    sha256: string;
  };
  artifacts: GeneratedArtifactSummary[];
  /** Optional map of sha256 -> pre-generated APK set bytes (ONLY generated APK sets, never original .aab) for zero-login public extraction mirror */
  artifactBlobs?: Map<string, Uint8Array>;
}): Promise<{ appId: string; versionId: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Administrator sign-in required.');

  const safeName = (params.appName.trim() || params.analysis.applicationLabel || 'Android App').slice(0, 120);
  const safeDeveloper = (params.developer.trim() || 'Independent Developer').slice(0, 120);
  const safeCategoryId = sanitizeId(params.categoryId || 'tools');
  const safeCategoryName = (params.categoryName.trim() || 'Tools').slice(0, 64);
  const safeVersionName = (params.analysis.versionName || '1.0').trim().slice(0, 64) || '1.0';
  const safeVersionCode = Math.max(1, Math.round(params.analysis.versionCode || 1));
  const safeMinSdk = Math.max(1, Math.min(60, Math.round(params.analysis.minSdkVersion || 21)));
  const safeTargetSdk = Math.max(1, Math.min(60, Math.round(params.analysis.targetSdkVersion || 34)));
  const safeAppLabel = (params.analysis.applicationLabel || safeName).trim().slice(0, 120) || safeName;
  const safeAabSha256 = (params.originalAab.sha256 || '').toLowerCase().slice(0, 64);
  const safeScreenshots = params.screenshots.filter((s) => typeof s === 'string' && s.trim().length > 0).slice(0, 8);

  const appId =
    params.existingApp?.id ||
    sanitizeId(`${safeName}-${params.analysis.packageName.split('.').pop() || 'app'}`);
  const slug = sanitizeSlug(params.existingApp?.slug || safeName);
  const versionId = makeUniqueId(`v${safeVersionCode}`);
  const uploadId = makeUniqueId('upload');

  const universalOrFirst =
    params.artifacts.find((a) => a.artifactType === 'universal_apk') || params.artifacts[0];
  const latestFileSize = Math.max(0, universalOrFirst?.fileSize || params.originalAab.fileSize || 0);

  const appDocRef = doc(db, 'applications', appId);
  try {
    const existingSnap = await getDoc(appDocRef);
    if (existingSnap.exists()) {
      const prevData = existingSnap.data() as Partial<ApplicationDoc>;
      await updateDoc(appDocRef, {
        name: safeName,
        developer: safeDeveloper,
        categoryId: safeCategoryId,
        categoryName: safeCategoryName,
        shortDescription: params.shortDescription.trim().slice(0, 220),
        description: params.description.trim().slice(0, 6000),
        iconUrl: params.iconUrl.trim().slice(0, 1000),
        screenshots: safeScreenshots,
        published: params.publishImmediately ? true : Boolean(prevData.published),
        latestVersionId: versionId,
        latestVersionName: safeVersionName,
        latestVersionCode: safeVersionCode,
        latestFileSize,
        minSdkVersion: safeMinSdk,
        targetSdkVersion: safeTargetSdk,
        supportedAbis: params.analysis.supportedAbis.slice(0, 6),
        supportedDensities: params.analysis.screenDensities.slice(0, 10),
        supportedLanguages: params.analysis.languages.slice(0, 40),
        permissions: params.analysis.permissions.slice(0, 50),
        requiredFeatures: params.analysis.requiredFeatures.slice(0, 30),
        signingSummary: params.analysis.signingInfo.schemeSummary.slice(0, 240),
        signingCertSha256: (params.analysis.signingInfo.certificateSha256 || '').slice(0, 64),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(appDocRef, {
        name: safeName,
        slug,
        packageName: params.analysis.packageName.slice(0, 180),
        developer: safeDeveloper,
        categoryId: safeCategoryId,
        categoryName: safeCategoryName,
        shortDescription: params.shortDescription.trim().slice(0, 220),
        description: params.description.trim().slice(0, 6000),
        iconUrl: params.iconUrl.trim().slice(0, 1000),
        screenshots: safeScreenshots,
        published: params.publishImmediately,
        latestVersionId: versionId,
        latestVersionName: safeVersionName,
        latestVersionCode: safeVersionCode,
        latestFileSize,
        minSdkVersion: safeMinSdk,
        targetSdkVersion: safeTargetSdk,
        supportedAbis: params.analysis.supportedAbis.slice(0, 6),
        supportedDensities: params.analysis.screenDensities.slice(0, 10),
        supportedLanguages: params.analysis.languages.slice(0, 40),
        permissions: params.analysis.permissions.slice(0, 50),
        requiredFeatures: params.analysis.requiredFeatures.slice(0, 30),
        downloadCount: 0,
        signingSummary: params.analysis.signingInfo.schemeSummary.slice(0, 240),
        signingCertSha256: (params.analysis.signingInfo.certificateSha256 || '').slice(0, 64),
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `applications/${appId}`);
  }

  // Mirror ONLY the Master APK Set (or Universal APK if pure-Java with no master set) into public artifact_chunks
  // when <= 10 MB so anonymous public visitors can extract & download even without admin login or warm server disk.
  const hasMasterArtifact = params.artifacts.some((a) => a.artifactType === 'master_apks');
  const chunksToPersist: Array<{
    artifactSha256: string;
    chunks: string[];
  }> = [];

  // Save Version + Artifacts + Upload Job + Drive File Records
  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'applications', appId, 'versions', versionId), {
      appId,
      versionName: safeVersionName,
      versionCode: safeVersionCode,
      minSdkVersion: safeMinSdk,
      targetSdkVersion: safeTargetSdk,
      packageName: params.analysis.packageName.slice(0, 180),
      applicationLabel: safeAppLabel,
      releaseNotes: params.releaseNotes.trim().slice(0, 3000),
      status: params.publishImmediately ? 'published' : 'ready',
      originalAabDriveFileId: params.originalAab.driveFileId.slice(0, 128),
      originalAabDrivePath: params.originalAab.drivePath.slice(0, 300),
      originalAabSha256: safeAabSha256,
      originalAabSize: Math.max(0, params.originalAab.fileSize || 0),
      supportedAbis: params.analysis.supportedAbis.slice(0, 6),
      nativeLibraries: params.analysis.nativeLibraries.slice(0, 60),
      screenDensities: params.analysis.screenDensities.slice(0, 10),
      languages: params.analysis.languages.slice(0, 40),
      permissions: params.analysis.permissions.slice(0, 50),
      requiredFeatures: params.analysis.requiredFeatures.slice(0, 30),
      dynamicFeatureModules: params.analysis.dynamicFeatureModules.slice(0, 20),
      signingSummary: params.analysis.signingInfo.schemeSummary.slice(0, 300),
      signingCertSha256: (params.analysis.signingInfo.certificateSha256 || '').slice(0, 64),
      createdByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Track Original AAB in google_drive_files
    const aabDriveDocId = makeUniqueId('gdf_aab');
    batch.set(doc(db, 'google_drive_files', aabDriveDocId), {
      driveFileId: (params.originalAab.driveFileId || 'local').slice(0, 128),
      fileName: (params.originalAab.fileName || 'app.aab').slice(0, 180),
      drivePath: (params.originalAab.drivePath || '/DroidHub/Original_AAB').slice(0, 300),
      fileRole: 'original_aab',
      appId,
      appName: (params.appName.trim() || safeAppLabel).slice(0, 120),
      versionName: safeVersionName,
      fileSize: Math.max(0, params.originalAab.fileSize || 0),
      sha256: safeAabSha256,
      syncStatus: 'synced',
      lastVerifiedAt: serverTimestamp(),
      createdByUid: user.uid,
      createdAt: serverTimestamp(),
    });

    for (const art of params.artifacts) {
      const artifactId = makeUniqueId(`art_${art.abi}`);
      const artSha256 = (art.sha256 || '').toLowerCase().slice(0, 64);
      const shouldMirror =
        (art.artifactType === 'master_apks' || (!hasMasterArtifact && art.artifactType === 'universal_apk')) &&
        params.artifactBlobs?.has(art.sha256);

      let hasPublicMirror = false;
      let publicChunkCount = 0;
      if (shouldMirror) {
        const blobBytes = params.artifactBlobs!.get(art.sha256)!;
        if (blobBytes.byteLength > 0 && blobBytes.byteLength <= 10 * 1024 * 1024) {
          const encodedChunks = encodeBytesToBase64Chunks(blobBytes, 480_000);
          if (encodedChunks.length > 0 && encodedChunks.length <= 24) {
            hasPublicMirror = true;
            publicChunkCount = encodedChunks.length;
            chunksToPersist.push({ artifactSha256: artSha256, chunks: encodedChunks });
          }
        }
      }

      batch.set(doc(db, 'applications', appId, 'artifacts', artifactId), {
        appId,
        versionId,
        versionName: safeVersionName,
        versionCode: safeVersionCode,
        artifactType: art.artifactType,
        abi: art.abi,
        densities: art.densities.slice(0, 10),
        languages: art.languages.slice(0, 40),
        minSdkVersion: safeMinSdk,
        targetSdkVersion: safeTargetSdk,
        fileName: (art.fileName || 'package.apks').slice(0, 180),
        fileSize: Math.max(0, art.fileSize || 0),
        sha256: artSha256,
        driveFileId: (art.driveFileId || '').slice(0, 128),
        drivePath: (art.drivePath || '').slice(0, 300),
        localCacheKey: (art.localCacheKey || '').slice(0, 128),
        splits: art.splits.slice(0, 60),
        signatureStatus: (art.signatureStatus || '').slice(0, 180),
        signingCertSha256: (art.signingCertSha256 || params.analysis.signingInfo.certificateSha256 || '').slice(0, 64),
        hasPublicMirror,
        publicChunkCount,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
      });

      const artDriveDocId = makeUniqueId('gdf_apk');
      batch.set(doc(db, 'google_drive_files', artDriveDocId), {
        driveFileId: (art.driveFileId || 'local').slice(0, 128),
        fileName: (art.fileName || 'package.apks').slice(0, 180),
        drivePath: (art.drivePath || '/DroidHub/Generated_APK').slice(0, 300),
        fileRole: 'generated_apk',
        appId,
        appName: (params.appName.trim() || safeAppLabel).slice(0, 120),
        versionName: safeVersionName,
        fileSize: Math.max(0, art.fileSize || 0),
        sha256: artSha256,
        syncStatus: 'synced',
        lastVerifiedAt: serverTimestamp(),
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'aab_uploads', uploadId), {
      appId,
      appName: (params.appName.trim() || safeAppLabel).slice(0, 120),
      fileName: (params.originalAab.fileName || 'app.aab').slice(0, 180),
      fileSize: Math.max(0, params.originalAab.fileSize || 0),
      sha256: safeAabSha256,
      packageName: params.analysis.packageName.slice(0, 180),
      versionName: safeVersionName,
      versionCode: safeVersionCode,
      status: 'completed',
      driveFileId: (params.originalAab.driveFileId || '').slice(0, 128),
      artifactsGenerated: params.artifacts.length,
      errorMessage: '',
      createdByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `applications/${appId}/versions/${versionId}`);
  }

  // Persist public generated-APK chunks in safe 5-chunk mini-batches (~3.2 MB max/batch)
  // Skipping already-mirrored hashes preserves chunk immutability (allow update: if false).
  try {
    for (const item of chunksToPersist) {
      const existingSnap = await getDocs(
        query(
          collection(db, 'applications', appId, 'artifact_chunks'),
          where('artifactSha256', '==', item.artifactSha256),
          limit(1),
        ),
      );
      if (!existingSnap.empty) continue;

      const CHUNKS_PER_BATCH = 5;
      for (let start = 0; start < item.chunks.length; start += CHUNKS_PER_BATCH) {
        const chunkBatch = writeBatch(db);
        const slice = item.chunks.slice(start, start + CHUNKS_PER_BATCH);
        slice.forEach((b64, offset) => {
          const idx = start + offset;
          const chunkDocId = `${item.artifactSha256.slice(0, 24)}_c${idx}`;
          chunkBatch.set(doc(db, 'applications', appId, 'artifact_chunks', chunkDocId), {
            appId,
            artifactSha256: item.artifactSha256,
            chunkIndex: idx,
            totalChunks: item.chunks.length,
            data: b64,
            createdByUid: user.uid,
            createdAt: serverTimestamp(),
          });
        });
        await chunkBatch.commit();
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `applications/${appId}/artifact_chunks`);
  }

  await createAuditLog(
    'AAB_RELEASE_PROCESSED',
    'application',
    appId,
    `Uploaded ${params.originalAab.fileName} (v${params.analysis.versionName}), generated ${params.artifacts.length} APK artifacts in Google Drive.`,
  );

  return { appId, versionId };
}

export async function updateApplicationMetadata(
  appId: string,
  updates: Partial<
    Pick<
      ApplicationDoc,
      'name' | 'developer' | 'categoryId' | 'categoryName' | 'shortDescription' | 'description' | 'iconUrl' | 'screenshots' | 'published'
    >
  >,
): Promise<void> {
  const path = `applications/${appId}`;
  try {
    const cleanUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) cleanUpdates.name = updates.name.trim().slice(0, 120);
    if (updates.developer !== undefined) cleanUpdates.developer = updates.developer.trim().slice(0, 120);
    if (updates.categoryId !== undefined) cleanUpdates.categoryId = updates.categoryId.slice(0, 64);
    if (updates.categoryName !== undefined) cleanUpdates.categoryName = updates.categoryName.slice(0, 64);
    if (updates.shortDescription !== undefined) cleanUpdates.shortDescription = updates.shortDescription.trim().slice(0, 220);
    if (updates.description !== undefined) cleanUpdates.description = updates.description.trim().slice(0, 6000);
    if (updates.iconUrl !== undefined) cleanUpdates.iconUrl = updates.iconUrl.trim().slice(0, 1000);
    if (updates.screenshots !== undefined) cleanUpdates.screenshots = updates.screenshots.slice(0, 8);
    if (updates.published !== undefined) cleanUpdates.published = updates.published;

    await updateDoc(doc(db, 'applications', appId), cleanUpdates);

    // If publishing an application, also mark its latest version as published so public visitors can inspect version history
    if (updates.published === true) {
      const detail = await fetchApplicationDetail(appId, true);
      for (const v of detail.versions) {
        if (v.status === 'ready') {
          await updateDoc(doc(db, 'applications', appId, 'versions', v.id), {
            status: 'published',
            updatedAt: serverTimestamp(),
          });
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteApplicationRecord(appId: string, appName: string): Promise<void> {
  const path = `applications/${appId}`;
  try {
    const [versionsSnap, artifactsSnap, chunksSnap] = await Promise.all([
      getDocs(query(collection(db, 'applications', appId, 'versions'), limit(50))),
      getDocs(query(collection(db, 'applications', appId, 'artifacts'), limit(100))),
      getDocs(query(collection(db, 'applications', appId, 'artifact_chunks'), limit(100))),
    ]);
    const batch = writeBatch(db);
    versionsSnap.forEach((d) => batch.delete(d.ref));
    artifactsSnap.forEach((d) => batch.delete(d.ref));
    chunksSnap.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'applications', appId));
    await batch.commit();
    await createAuditLog('APPLICATION_DELETED', 'application', appId, `Deleted application ${appName} and associated version metadata.`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Replaces an existing application's latest-version APK artifacts in Firestore
 * after recompiling the original .aab with official Google bundletool + aapt2.
 */
export async function replaceLatestArtifactsWithBundletoolRebuild(params: {
  app: ApplicationDoc;
  analysis: AabAnalysisResult;
  artifacts: GeneratedArtifactSummary[];
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin authentication required.');

  const { app, analysis, artifacts } = params;
  const path = `applications/${app.id}/artifacts`;
  try {
    const existingArtifactsSnap = await getDocs(
      query(collection(db, 'applications', app.id, 'artifacts'), limit(100)),
    );
    const existingChunksSnap = await getDocs(
      query(collection(db, 'applications', app.id, 'artifact_chunks'), limit(100)),
    );

    const versionId = app.latestVersionId || makeUniqueId(`v${analysis.versionCode}`);
    const safeVersionName = (analysis.versionName || app.latestVersionName || '1.0.0').slice(0, 64);
    const safeVersionCode = Math.max(1, Number(analysis.versionCode || app.latestVersionCode || 1));
    const safeMinSdk = Math.min(60, Math.max(1, Number(analysis.minSdkVersion || app.minSdkVersion || 21)));
    const safeTargetSdk = Math.min(60, Math.max(1, Number(analysis.targetSdkVersion || app.targetSdkVersion || 35)));
    const primarySize =
      artifacts.find((a) => a.artifactType === 'universal_apk')?.fileSize ||
      artifacts[0]?.fileSize ||
      app.latestFileSize;

    const batch = writeBatch(db);

    // Remove legacy artifacts for this versionCode (and legacy chunks so old proto-XML mirrors are purged)
    existingArtifactsSnap.forEach((d) => {
      const data = d.data() as { versionCode?: number };
      if (!data.versionCode || Number(data.versionCode) === safeVersionCode || Number(data.versionCode) === app.latestVersionCode) {
        batch.delete(d.ref);
      }
    });
    existingChunksSnap.forEach((d) => batch.delete(d.ref));

    // Write freshly compiled Google bundletool artifacts
    for (const art of artifacts) {
      const artifactId = makeUniqueId(`art_${art.abi}`);
      const artSha256 = (art.sha256 || '').toLowerCase().slice(0, 64);
      batch.set(doc(db, 'applications', app.id, 'artifacts', artifactId), {
        appId: app.id,
        versionId,
        versionName: safeVersionName,
        versionCode: safeVersionCode,
        artifactType: art.artifactType,
        abi: art.abi,
        densities: art.densities.slice(0, 10),
        languages: art.languages.slice(0, 40),
        minSdkVersion: safeMinSdk,
        targetSdkVersion: safeTargetSdk,
        fileName: (art.fileName || 'package.apks').slice(0, 180),
        fileSize: Math.max(0, art.fileSize || 0),
        sha256: artSha256,
        driveFileId: (art.driveFileId || '').slice(0, 128),
        drivePath: (art.drivePath || '').slice(0, 300),
        localCacheKey: (art.localCacheKey || '').slice(0, 128),
        splits: art.splits.slice(0, 60),
        signatureStatus: (art.signatureStatus || '').slice(0, 180),
        signingCertSha256: (art.signingCertSha256 || analysis.signingInfo.certificateSha256 || '').slice(0, 64),
        hasPublicMirror: false,
        publicChunkCount: 0,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
      });

      const artDriveDocId = makeUniqueId('gdf_apk');
      batch.set(doc(db, 'google_drive_files', artDriveDocId), {
        driveFileId: (art.driveFileId || 'local').slice(0, 128),
        fileName: (art.fileName || 'package.apks').slice(0, 180),
        drivePath: (art.drivePath || '/DroidHub/Generated_APK').slice(0, 300),
        fileRole: 'generated_apk',
        appId: app.id,
        appName: app.name.slice(0, 120),
        versionName: safeVersionName,
        fileSize: Math.max(0, art.fileSize || 0),
        sha256: artSha256,
        syncStatus: 'synced',
        lastVerifiedAt: serverTimestamp(),
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'applications', app.id), {
      latestFileSize: Math.max(0, primarySize),
      signingSummary: (analysis.signingInfo.schemeSummary || 'Compiled by Google bundletool + aapt2').slice(0, 240),
      signingCertSha256: (analysis.signingInfo.certificateSha256 || '').slice(0, 64),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await createAuditLog(
      'BUNDLETOOL_REBUILD',
      'application',
      app.id,
      `Rebuilt ${app.name} v${safeVersionName} with Google bundletool + aapt2 (${artifacts.length} binary-compiled APKs).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Fetches and SHA-256-verifies a pre-generated public APK set from Firestore artifact_chunks.
 * Requires ZERO authentication or admin login for any published application.
 */
export async function fetchPublicArtifactBytes(
  appId: string,
  artifactSha256: string,
): Promise<{ bytes: Uint8Array; chunksBase64: string[] } | null> {
  try {
    const q = query(
      collection(db, 'applications', appId, 'artifact_chunks'),
      where('artifactSha256', '==', artifactSha256),
      limit(60),
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const rows = snap.docs
      .map((d) => d.data() as { chunkIndex: number; totalChunks: number; data: string })
      .sort((a, b) => a.chunkIndex - b.chunkIndex);

    const expectedTotal = rows[0]?.totalChunks || 0;
    if (expectedTotal <= 0 || rows.length !== expectedTotal) return null;

    const chunksBase64 = rows.map((r) => r.data);
    const bytes = decodeBase64ChunksToBytes(chunksBase64);
    const computedSha = await sha256Hex(bytes);
    if (computedSha.toLowerCase() !== artifactSha256.toLowerCase()) {
      throw new Error('Public artifact mirror failed SHA-256 verification.');
    }
    return { bytes, chunksBase64 };
  } catch (err) {
    console.warn('Public artifact chunk fetch skipped/failed:', err);
    return null;
  }
}

// -----------------------------------------------------------------------------
// Public Anonymous Analytics (No Login Required)
// -----------------------------------------------------------------------------
export async function recordPublicAnalyticsEvent(params: {
  eventType: PublicAnalyticsEventType;
  appId: string;
  appName: string;
  appVersion: string;
  versionCode: number;
  selectedAbi: string;
  androidVersion: string;
  apiLevel: number;
  deviceModel: string;
  artifactName?: string;
  sha256?: string;
  fileSize?: number;
}): Promise<void> {
  const eventId = makeUniqueId('evt');
  try {
    await setDoc(doc(db, 'public_analytics', eventId), {
      eventType: params.eventType,
      appId: params.appId.slice(0, 128),
      appName: params.appName.slice(0, 120),
      appVersion: params.appVersion.slice(0, 64),
      versionCode: Math.max(0, Math.round(params.versionCode || 0)),
      selectedAbi: (params.selectedAbi || 'unknown').slice(0, 32),
      androidVersion: (params.androidVersion || 'unknown').slice(0, 32),
      apiLevel: Math.max(0, Math.min(60, Math.round(params.apiLevel || 0))),
      deviceModel: (params.deviceModel || 'Unknown Device').slice(0, 100),
      artifactName: (params.artifactName || '').slice(0, 180),
      sha256: (params.sha256 || '').slice(0, 64),
      fileSize: Math.max(0, Math.round(params.fileSize || 0)),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Public analytics must never block browsing or downloads
  }
}

export async function fetchPublicAnalyticsAdmin(): Promise<PublicAnalyticsEventDoc[]> {
  const path = 'public_analytics';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('createdAt', 'desc'), limit(250)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PublicAnalyticsEventDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// -----------------------------------------------------------------------------
// Admin Queues, Drive File Registry, Analytics & Audit Logs
// -----------------------------------------------------------------------------
export async function fetchAabUploadsAdmin(): Promise<AabUploadJobDoc[]> {
  const path = 'aab_uploads';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('createdAt', 'desc'), limit(60)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AabUploadJobDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordFailedAabUpload(params: {
  appName: string;
  fileName: string;
  fileSize: number;
  errorMessage: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const uploadId = makeUniqueId('upload_err');
  try {
    await setDoc(doc(db, 'aab_uploads', uploadId), {
      appId: '',
      appName: params.appName.slice(0, 120) || 'Unknown',
      fileName: params.fileName.slice(0, 180),
      fileSize: Math.max(0, params.fileSize),
      sha256: '',
      packageName: '',
      versionName: '',
      versionCode: 0,
      status: 'failed',
      driveFileId: '',
      artifactsGenerated: 0,
      errorMessage: params.errorMessage.slice(0, 500),
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `aab_uploads/${uploadId}`);
  }
}

export async function fetchDriveFilesAdmin(): Promise<GoogleDriveFileDoc[]> {
  const path = 'google_drive_files';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('createdAt', 'desc'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GoogleDriveFileDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateDriveFileSyncStatus(
  docId: string,
  syncStatus: 'synced' | 'missing' | 'deleted' | 'failed',
): Promise<void> {
  const path = `google_drive_files/${docId}`;
  try {
    await updateDoc(doc(db, 'google_drive_files', docId), {
      syncStatus,
      lastVerifiedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDriveFileRegistryDoc(docId: string): Promise<void> {
  const path = `google_drive_files/${docId}`;
  try {
    await deleteDoc(doc(db, 'google_drive_files', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchDownloadLogsAdmin(): Promise<DownloadLogDoc[]> {
  const path = 'download_logs';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('createdAt', 'desc'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DownloadLogDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAuditLogsAdmin(): Promise<AuditLogDoc[]> {
  const path = 'audit_logs';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('createdAt', 'desc'), limit(80)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogDoc, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// -----------------------------------------------------------------------------
// Authenticated User Actions (Download Logs & Saved Device Profiles)
// -----------------------------------------------------------------------------
export async function recordVerifiedDownload(params: {
  app: ApplicationDoc;
  artifact: ApkArtifactDoc;
  device: DeviceProfile;
  status: 'started' | 'completed' | 'failed';
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const logId = makeUniqueId('dl');
  try {
    await setDoc(doc(db, 'download_logs', logId), {
      appId: params.app.id,
      appName: params.app.name.slice(0, 120),
      versionName: params.artifact.versionName.slice(0, 64),
      artifactName: params.artifact.fileName.slice(0, 180),
      abi: params.artifact.abi.slice(0, 32),
      deviceModel: params.device.model.slice(0, 100),
      androidVersion: params.device.androidVersion.slice(0, 32),
      status: params.status,
      sha256: params.artifact.sha256.slice(0, 64),
      fileSize: params.artifact.fileSize,
      createdByUid: user.uid,
      createdAt: serverTimestamp(),
    });

    if (params.status === 'completed') {
      await updateDoc(doc(db, 'applications', params.app.id), {
        downloadCount: (params.app.downloadCount || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `download_logs/${logId}`);
  }
}

export async function saveUserDeviceProfile(profile: DeviceProfile): Promise<string> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('Sign in with Google to save device profiles to your account.');
  const id = profile.id || makeUniqueId('dev');
  const path = `device_profiles/${id}`;
  try {
    await setDoc(doc(db, 'device_profiles', id), {
      ownerId: user.uid,
      deviceName: profile.deviceName.slice(0, 120),
      androidVersion: profile.androidVersion.slice(0, 32),
      apiLevel: Math.max(1, Math.min(60, profile.apiLevel || 34)),
      manufacturer: profile.manufacturer.slice(0, 80),
      model: profile.model.slice(0, 80),
      abi: profile.abi,
      screenDensity: profile.screenDensity.slice(0, 32),
      screenResolution: profile.screenResolution.slice(0, 32),
      source: profile.source,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchUserDeviceProfiles(): Promise<DeviceProfile[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'device_profiles';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(15));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        deviceName: String(data.deviceName || 'Saved Android Device'),
        isAndroid: true,
        androidVersion: String(data.androidVersion || '14'),
        apiLevel: Number(data.apiLevel || 34),
        manufacturer: String(data.manufacturer || 'Android'),
        model: String(data.model || 'Device'),
        abi: (data.abi as DeviceProfile['abi']) || 'arm64-v8a',
        screenDensity: String(data.screenDensity || 'xxhdpi'),
        screenResolution: String(data.screenResolution || '1080x2400'),
        browserInfo: 'Saved Profile',
        locale: navigator.language || 'en-US',
        source: (data.source as DeviceProfile['source']) || 'manual',
        confidence: data.abi === 'unknown' ? 'partial' : 'high',
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
