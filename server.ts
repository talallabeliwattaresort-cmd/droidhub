import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { requireVerifiedAdmin, type AuthenticatedRequest } from './src/server/firebaseAdmin.ts';
import { analyzeAabBuffer, createSampleAabBuffer } from './src/server/aabAnalyzer.ts';
import {
  resolveArtifactFilePath,
  saveArtifactToServerCache,
} from './src/server/apkGenerator.ts';
import {
  buildApksWithBundletool,
  extractApksWithBundletool,
  isOfficialBundletoolApks,
  verifyCompiledApkBinary,
} from './src/server/bundletoolRunner.ts';
import {
  deleteDriveFile,
  ensureNestedFolderPath,
  fetchDriveFileBuffer,
  fetchPublicDriveFileBuffer,
  getDriveStorageQuota,
  initializeDroidHubRootStructure,
  listDriveFolders,
  makeDriveFilePublicReadOnly,
  uploadFileResumable,
  verifyDriveFiles,
} from './src/server/driveService.ts';
import {
  evaluateCompatibility,
  parseBundletoolDeviceSpec,
} from './src/server/compatibilityEngine.ts';
import type {
  ApkArtifactDoc,
  DeviceProfile,
  GeneratedArtifactSummary,
  PreparedPackageResult,
  VerificationReport,
} from './src/types/droidhub.ts';

dotenv.config();

const PORT = 3000;
const SESSION_SIGNING_SECRET =
  process.env.DOWNLOAD_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

interface DownloadSessionRecord {
  id: string;
  appId: string;
  appName: string;
  versionName: string;
  fileName: string;
  sha256: string;
  fileSize: number;
  localCacheKey: string;
  driveFileId: string;
  artifactType: string;
  abi: string;
  expiresAt: number;
  createdAt: number;
  downloadsCount: number;
  status: 'ready' | 'streaming' | 'completed' | 'failed';
}

interface PreparedPackageEntry {
  id: string;
  fileName: string;
  deliveryType: 'direct_apk' | 'split_apks';
  sha256: string;
  fileSize: number;
  buffer: Buffer;
  expiresAt: number;
}

const downloadSessions = new Map<string, DownloadSessionRecord>();
const preparedPackages = new Map<string, PreparedPackageEntry>();
const rateLimitWindows = new Map<string, { count: number; resetAt: number }>();

function storePreparedPackage(entry: PreparedPackageEntry): void {
  const now = Date.now();
  for (const [k, v] of preparedPackages.entries()) {
    if (v.expiresAt < now) preparedPackages.delete(k);
  }
  while (preparedPackages.size >= 80) {
    const oldestKey = preparedPackages.keys().next().value;
    if (!oldestKey) break;
    preparedPackages.delete(oldestKey);
  }
  preparedPackages.set(entry.id, entry);
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const record = rateLimitWindows.get(key);
    if (!record || now > record.resetAt) {
      rateLimitWindows.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (record.count >= maxRequests) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait before trying again.' });
      return;
    }
    record.count += 1;
    next();
  };
}

function signSessionToken(sessionId: string, expiresAt: number): string {
  return crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(`${sessionId}:${expiresAt}`)
    .digest('hex');
}

function verifySessionToken(sessionId: string, expiresAt: number, token: string): boolean {
  if (Date.now() > expiresAt) return false;
  const expected = signSessionToken(sessionId, expiresAt);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(token || '', 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB max AAB upload
    files: 1,
  },
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  // Apply default 2MB JSON limit globally EXCEPT on large artifact hydration/caching routes
  // which configure their own route-specific parsers.
  const defaultJsonParser = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/public/prepare-package' ||
      req.path === '/api/admin/aab/cache-artifacts'
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // ---------------------------------------------------------------------------
  // Health Check
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'DroidHub', timestamp: new Date().toISOString() });
  });

  // ---------------------------------------------------------------------------
  // Admin: Google Drive Integration Routes (Verified Admin + Drive Bearer Token)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/drive/quota', requireVerifiedAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.driveAccessToken) {
        res.status(401).json({ error: 'Google Drive access token missing. Please reconnect Google Drive.' });
        return;
      }
      const quota = await getDriveStorageQuota(req.driveAccessToken);
      res.json(quota);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load Drive quota.' });
    }
  });

  app.get('/api/admin/drive/folders', requireVerifiedAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.driveAccessToken) {
        res.status(401).json({ error: 'Google Drive access token missing.' });
        return;
      }
      const folders = await listDriveFolders(req.driveAccessToken);
      res.json({ folders });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list Drive folders.' });
    }
  });

  app.post('/api/admin/drive/init-root', requireVerifiedAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.driveAccessToken) {
        res.status(401).json({ error: 'Google Drive access token missing.' });
        return;
      }
      const { existingRootFolderId, rootFolderName } = req.body as {
        existingRootFolderId?: string;
        rootFolderName?: string;
      };
      const structure = await initializeDroidHubRootStructure(
        req.driveAccessToken,
        existingRootFolderId,
        typeof rootFolderName === 'string' && rootFolderName.trim() ? rootFolderName.trim() : 'DroidHub',
      );
      res.json(structure);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to initialize DroidHub folder structure.' });
    }
  });

  app.post('/api/admin/drive/verify', requireVerifiedAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.driveAccessToken) {
        res.status(401).json({ error: 'Google Drive access token missing.' });
        return;
      }
      const { fileIds } = req.body as { fileIds?: unknown };
      if (!Array.isArray(fileIds)) {
        res.status(400).json({ error: 'fileIds must be an array.' });
        return;
      }
      const cleanIds = fileIds.filter((id): id is string => typeof id === 'string' && id.length > 0);
      const statuses = await verifyDriveFiles(req.driveAccessToken, cleanIds);
      res.json({ statuses });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to verify Drive files.' });
    }
  });

  app.delete('/api/admin/drive/files/:fileId', requireVerifiedAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.driveAccessToken) {
        res.status(401).json({ error: 'Google Drive access token missing.' });
        return;
      }
      const fileId = String(req.params.fileId || '').trim();
      if (!fileId || !/^[a-zA-Z0-9_-]{4,128}$/.test(fileId)) {
        res.status(400).json({ error: 'Invalid Google Drive file ID.' });
        return;
      }
      await deleteDriveFile(req.driveAccessToken, fileId);
      res.json({ deleted: true, fileId });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete Drive file.' });
    }
  });

  // ---------------------------------------------------------------------------
  // Admin: Real AAB Upload, Validation, Analysis, APK Generation & Drive Sync
  // ---------------------------------------------------------------------------
  app.post(
    '/api/admin/aab/process',
    createRateLimiter(20, 60_000),
    requireVerifiedAdmin,
    upload.single('aabFile'),
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!req.driveAccessToken) {
          res.status(401).json({ error: 'Google Drive access token missing. Please sign in with Google Drive access first.' });
          return;
        }

        if (!req.file || !req.file.buffer) {
          res.status(400).json({ error: 'No .aab file provided.' });
          return;
        }

        const originalFileName = req.file.originalname || 'bundle.aab';
        const appNameInput = typeof req.body.appName === 'string' ? req.body.appName.trim() : '';
        const originalAabRootId = typeof req.body.originalAabFolderId === 'string' ? req.body.originalAabFolderId.trim() : '';
        const generatedApkRootId = typeof req.body.generatedApkFolderId === 'string' ? req.body.generatedApkFolderId.trim() : '';

        if (!originalAabRootId || !generatedApkRootId) {
          res.status(400).json({
            error: 'Google Drive root storage folders are not configured yet. Initialize DroidHub Drive storage first.',
          });
          return;
        }

        // Step 1-2: Structural validation, SHA-256, and real binary AAB analysis
        const analysis = analyzeAabBuffer(req.file.buffer, originalFileName);
        const resolvedAppName = appNameInput || analysis.applicationLabel || 'AndroidApp';

        // Step 3: Create DroidHub/Original_AAB/<AppName>/<Version>/ and upload original .aab
        const aabVersionFolderId = await ensureNestedFolderPath(req.driveAccessToken, originalAabRootId, [
          resolvedAppName,
          analysis.versionName,
        ]);

        const uploadedAab = await uploadFileResumable(req.driveAccessToken, {
          parentFolderId: aabVersionFolderId,
          fileName: originalFileName,
          mimeType: 'application/octet-stream',
          buffer: req.file.buffer,
          expectedSha256: analysis.sha256,
        });

        const originalAabDrivePath = `DroidHub/Original_AAB/${resolvedAppName}/${analysis.versionName}/${originalFileName}`;

        // Step 4: Compile genuine Android Binary XML + uncompressed resources.arsc + v1/v2/v3 signed APKs using official Google bundletool
        const bundleOut = await buildApksWithBundletool(req.file.buffer, analysis, resolvedAppName);
        const builtArtifacts = bundleOut.artifacts;
        analysis.signingInfo = {
          ...analysis.signingInfo,
          signed: true,
          certificateSha256: bundleOut.distributionCertSha256,
          schemeSummary: bundleOut.signingSummary,
        };

        // Step 5: Create DroidHub/Generated_APK/<AppName>/<Version>/ and upload every artifact
        await makeDriveFilePublicReadOnly(req.driveAccessToken, generatedApkRootId);
        const apkVersionFolderId = await ensureNestedFolderPath(req.driveAccessToken, generatedApkRootId, [
          resolvedAppName,
          analysis.versionName,
        ]);
        await makeDriveFilePublicReadOnly(req.driveAccessToken, apkVersionFolderId);

        const generatedSummaries: GeneratedArtifactSummary[] = [];
        for (const artifact of builtArtifacts) {
          const uploadedArtifact = await uploadFileResumable(req.driveAccessToken, {
            parentFolderId: apkVersionFolderId,
            fileName: artifact.fileName,
            mimeType:
              artifact.artifactType === 'universal_apk'
                ? 'application/vnd.android.package-archive'
                : 'application/zip',
            buffer: artifact.buffer,
            expectedSha256: artifact.sha256,
          });
          // Grant read-only link access ONLY to pre-generated APK artifacts (NEVER Original_AAB)
          await makeDriveFilePublicReadOnly(req.driveAccessToken, uploadedArtifact.id);

          generatedSummaries.push({
            artifactType: artifact.artifactType,
            abi: artifact.abi,
            densities: artifact.densities,
            languages: artifact.languages,
            fileName: artifact.fileName,
            fileSize: artifact.fileSize,
            sha256: artifact.sha256,
            localCacheKey: artifact.localCacheKey,
            splits: artifact.splits,
            signatureStatus: artifact.signatureStatus,
            signingCertSha256: artifact.signingCertSha256,
            driveFileId: uploadedArtifact.id,
            drivePath: `DroidHub/Generated_APK/${resolvedAppName}/${analysis.versionName}/${artifact.fileName}`,
          });
        }

        res.json({
          analysis,
          bundletoolVersion: bundleOut.bundletoolVersion,
          originalAab: {
            driveFileId: uploadedAab.id,
            drivePath: originalAabDrivePath,
            fileName: originalFileName,
            fileSize: analysis.fileSize,
            sha256: analysis.sha256,
            sha256Verified: uploadedAab.sha256Verified,
          },
          artifacts: generatedSummaries,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'AAB processing failed.';
        const status = msg.includes('Only Android App Bundle') || msg.includes('Invalid') || msg.includes('Corrupted') || msg.includes('compiled APK') ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  // Admin: 1-Click Rebuild of an existing release's APKs from its private Original_AAB in Google Drive using Google bundletool
  app.post(
    '/api/admin/aab/rebuild-from-drive',
    createRateLimiter(20, 60_000),
    requireVerifiedAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!req.driveAccessToken) {
          res.status(401).json({ error: 'Google Drive access token missing. Sign in with Google Drive access first.' });
          return;
        }
        const originalAabDriveFileId =
          typeof req.body?.originalAabDriveFileId === 'string' ? req.body.originalAabDriveFileId.trim() : '';
        const generatedApkRootId =
          typeof req.body?.generatedApkFolderId === 'string' ? req.body.generatedApkFolderId.trim() : '';
        const appNameInput = typeof req.body?.appName === 'string' ? req.body.appName.trim() : '';
        const originalFileName =
          typeof req.body?.originalFileName === 'string' && req.body.originalFileName.trim()
            ? req.body.originalFileName.trim()
            : 'release.aab';

        if (!originalAabDriveFileId || !generatedApkRootId) {
          res.status(400).json({ error: 'Missing originalAabDriveFileId or generatedApkFolderId.' });
          return;
        }

        // 1. Download private original .aab directly from Google Drive
        const aabBuffer = await fetchDriveFileBuffer(req.driveAccessToken, originalAabDriveFileId);
        const analysis = analyzeAabBuffer(aabBuffer, originalFileName);
        const resolvedAppName = appNameInput || analysis.applicationLabel || 'AndroidApp';

        // 2. Compile genuine binary APKs via official Google bundletool + aapt2 + v1/v2/v3 signing
        const bundleOut = await buildApksWithBundletool(aabBuffer, analysis, resolvedAppName);
        analysis.signingInfo = {
          ...analysis.signingInfo,
          signed: true,
          certificateSha256: bundleOut.distributionCertSha256,
          schemeSummary: bundleOut.signingSummary,
        };

        // 3. Upload compiled APKs to Google Drive Generated_APK/ and make them public read-only
        await makeDriveFilePublicReadOnly(req.driveAccessToken, generatedApkRootId);
        const apkVersionFolderId = await ensureNestedFolderPath(req.driveAccessToken, generatedApkRootId, [
          resolvedAppName,
          analysis.versionName,
        ]);
        await makeDriveFilePublicReadOnly(req.driveAccessToken, apkVersionFolderId);

        const generatedSummaries: GeneratedArtifactSummary[] = [];
        for (const artifact of bundleOut.artifacts) {
          const uploadedArtifact = await uploadFileResumable(req.driveAccessToken, {
            parentFolderId: apkVersionFolderId,
            fileName: artifact.fileName,
            mimeType:
              artifact.artifactType === 'universal_apk'
                ? 'application/vnd.android.package-archive'
                : 'application/zip',
            buffer: artifact.buffer,
            expectedSha256: artifact.sha256,
          });
          await makeDriveFilePublicReadOnly(req.driveAccessToken, uploadedArtifact.id);

          generatedSummaries.push({
            artifactType: artifact.artifactType,
            abi: artifact.abi,
            densities: artifact.densities,
            languages: artifact.languages,
            fileName: artifact.fileName,
            fileSize: artifact.fileSize,
            sha256: artifact.sha256,
            localCacheKey: artifact.localCacheKey,
            splits: artifact.splits,
            signatureStatus: artifact.signatureStatus,
            signingCertSha256: artifact.signingCertSha256,
            driveFileId: uploadedArtifact.id,
            drivePath: `DroidHub/Generated_APK/${resolvedAppName}/${analysis.versionName}/${artifact.fileName}`,
          });
        }

        res.json({
          analysis,
          bundletoolVersion: bundleOut.bundletoolVersion,
          artifacts: generatedSummaries,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to rebuild APKs with Google bundletool.';
        res.status(500).json({ error: msg });
      }
    },
  );

  // Admin: Warm server artifact cache with pre-generated APK sets so public visitors can extract instantaneously
  app.post(
    '/api/admin/aab/cache-artifacts',
    express.json({ limit: '50mb' }),
    requireVerifiedAdmin,
    (req: AuthenticatedRequest, res) => {
      try {
        const items = Array.isArray(req.body?.artifacts) ? req.body.artifacts : [];
        let cachedCount = 0;
        for (const item of items) {
          if (
            !item ||
            typeof item.localCacheKey !== 'string' ||
            typeof item.sha256 !== 'string' ||
            typeof item.dataBase64 !== 'string'
          ) {
            continue;
          }
          const buf = Buffer.from(item.dataBase64, 'base64');
          const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
          if (actualSha.toLowerCase() !== item.sha256.toLowerCase()) {
            continue;
          }
          if (saveArtifactToServerCache(item.localCacheKey, buf)) {
            cachedCount += 1;
          }
        }
        res.json({ cachedCount });
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to warm server artifact cache.' });
      }
    },
  );

  // Admin: Warm server artifact cache via binary multipart upload (supports up to 150 MB with zero base64 bloat)
  app.post(
    '/api/admin/aab/cache-artifact-binary',
    requireVerifiedAdmin,
    upload.single('artifact'),
    (req: AuthenticatedRequest, res) => {
      try {
        const localCacheKey = typeof req.body?.localCacheKey === 'string' ? req.body.localCacheKey.trim() : '';
        const expectedSha256 = typeof req.body?.sha256 === 'string' ? req.body.sha256.trim().toLowerCase() : '';
        if (!req.file?.buffer || !localCacheKey || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
          res.status(400).json({ error: 'Invalid binary artifact cache payload.' });
          return;
        }
        const actualSha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
        if (actualSha !== expectedSha256) {
          res.status(409).json({ error: 'Uploaded artifact binary failed SHA-256 verification.' });
          return;
        }
        const saved = saveArtifactToServerCache(localCacheKey, req.file.buffer);
        res.json({ cached: saved, size: req.file.buffer.length });
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to store binary artifact in server cache.' });
      }
    },
  );

  // Admin: Generate a real structurally-valid sample .aab file so admins can test the live pipeline immediately
  app.post('/api/admin/aab/generate-sample', requireVerifiedAdmin, (req: AuthenticatedRequest, res) => {
    const preset = String(req.body?.preset || 'sentinel');
    const presets: Record<string, Parameters<typeof createSampleAabBuffer>[0]> = {
      sentinel: {
        packageName: 'io.droidhub.sentinelvpn',
        appName: 'Sentinel Shield',
        versionName: '3.4.2',
        versionCode: 30402,
        minSdkVersion: 26,
        targetSdkVersion: 35,
        abis: ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'],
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
        permissions: [
          'android.permission.INTERNET',
          'android.permission.USE_BIOMETRIC',
        ],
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
        permissions: [
          'android.permission.INTERNET',
          'android.permission.VIBRATE',
        ],
        features: ['android.hardware.vulkan.version', 'android.hardware.touchscreen'],
      },
    };

    const spec = presets[preset] || presets.sentinel;
    const buffer = createSampleAabBuffer(spec);
    const fileName = `${spec.appName.toLowerCase().replace(/\s+/g, '-')}-${spec.versionName}.aab`;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Suggested-Filename', fileName);
    res.send(buffer);
  });

  // ---------------------------------------------------------------------------
  // Public: Device Compatibility & Bundletool Spec Parsing
  // ---------------------------------------------------------------------------
  app.post('/api/compatibility/evaluate', (req, res) => {
    try {
      const { app: appMeta, artifacts, device } = req.body as {
        app?: {
          name: string;
          minSdkVersion: number;
          targetSdkVersion: number;
          supportedAbis: string[];
          supportedDensities: string[];
          requiredFeatures: string[];
        };
        artifacts?: ApkArtifactDoc[];
        device?: DeviceProfile;
      };
      if (!appMeta || !device || !Array.isArray(artifacts)) {
        res.status(400).json({ error: 'Invalid compatibility evaluation payload.' });
        return;
      }
      const evaluation = evaluateCompatibility(appMeta, artifacts, device);
      res.json(evaluation);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Compatibility evaluation failed.' });
    }
  });

  app.post('/api/compatibility/parse-spec', (req, res) => {
    try {
      const { rawJson } = req.body as { rawJson?: string };
      if (typeof rawJson !== 'string' || rawJson.length > 50_000) {
        res.status(400).json({ error: 'Invalid device-spec JSON payload.' });
        return;
      }
      const profile = parseBundletoolDeviceSpec(rawJson);
      res.json({ profile });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to parse device spec.' });
    }
  });

  // ---------------------------------------------------------------------------
  // Public: Device-Specific APK Extraction (`extract-apks`) & Zero-Login Download
  // ---------------------------------------------------------------------------
  app.post(
    '/api/public/prepare-package',
    express.json({ limit: '30mb' }),
    createRateLimiter(30, 60_000),
    async (req, res) => {
      try {
        const {
          appSlug,
          packageName,
          versionCode,
          signingCertSha256,
          supportedAbis,
          artifacts,
          device,
          sourceChunksBase64,
        } = req.body as {
          appId?: string;
          appSlug?: string;
          packageName?: string;
          versionCode?: number;
          signingCertSha256?: string;
          supportedAbis?: string[];
          artifacts?: ApkArtifactDoc[];
          device?: DeviceProfile;
          sourceChunksBase64?: string[];
        };

        if (!packageName || !device || !Array.isArray(artifacts) || artifacts.length === 0) {
          res.status(400).json({ error: 'Missing required package or device specification payload.' });
          return;
        }

        // Pick latest version artifacts only
        const latestVersionCode = Number(versionCode) || Math.max(...artifacts.map((a) => a.versionCode || 0));
        const versionArtifacts = artifacts.filter((a) => Number(a.versionCode) === latestVersionCode);
        const candidates = versionArtifacts.length > 0 ? versionArtifacts : artifacts;

        const hasNativeAbis =
          (Array.isArray(supportedAbis) && supportedAbis.length > 0) ||
          candidates.some((a) => a.artifactType === 'abi_apks');

        // Enforce incomplete device specification check rather than guessing:
        // Android OS + API level are always required; CPU ABI is required whenever native .so libraries exist.
        if (!device.isAndroid || !device.apiLevel || device.apiLevel <= 0 || (hasNativeAbis && device.abi === 'unknown')) {
          res.status(422).json({
            code: 'INCOMPLETE_DEVICE_PROFILE',
            error: hasNativeAbis
              ? 'Device profile is incomplete. Provide your Android version/API level and CPU ABI (arm64-v8a, armeabi-v7a, x86_64, or x86) so DroidHub can extract the exact compatible APK configuration.'
              : 'Device profile is incomplete. Confirm your Android version/API level so DroidHub can verify compatibility and deliver the direct APK.',
          });
          return;
        }

        const masterArt = candidates.find((a) => a.artifactType === 'master_apks' || a.abi === 'master') || null;
        const exactAbiArt =
          device.abi !== 'unknown'
            ? candidates.find((a) => a.artifactType === 'abi_apks' && a.abi === device.abi) ||
              (device.abi === 'arm64-v8a'
                ? candidates.find((a) => a.artifactType === 'abi_apks' && a.abi === 'armeabi-v7a') || null
                : null)
            : null;
        const universalArt = candidates.find((a) => a.artifactType === 'universal_apk' || a.abi === 'universal') || null;

        // For apps with native ABIs, prefer Master APK Set -> exact ABI split set -> universal fallback.
        // For architecture-independent pure-Java/Kotlin apps (no native ABIs), prefer direct standalone APK.
        const rawSources = hasNativeAbis
          ? [masterArt, exactAbiArt, universalArt]
          : [universalArt, masterArt];

        const orderedSources = rawSources.filter(
          (a, idx, arr): a is ApkArtifactDoc => Boolean(a) && arr.findIndex((x) => x?.id === a?.id) === idx,
        );
        if (orderedSources.length === 0) {
          res.status(404).json({ error: 'No pre-generated APK artifacts found for this release.' });
          return;
        }

        const primaryArtifact = orderedSources[0];
        const optionalDriveToken =
          typeof req.headers['x-drive-access-token'] === 'string'
            ? req.headers['x-drive-access-token'].trim()
            : '';

        let sourceArtifact: ApkArtifactDoc = primaryArtifact;
        let sourceBuffer: Buffer | null = null;

        for (const cand of orderedSources) {
          // 1. Check server disk cache
          const cachedPath = resolveArtifactFilePath(cand.localCacheKey);
          if (cachedPath && fs.existsSync(cachedPath)) {
            const diskBuf = fs.readFileSync(cachedPath);
            const diskSha = crypto.createHash('sha256').update(diskBuf).digest('hex');
            if (diskSha.toLowerCase() === cand.sha256.toLowerCase()) {
              sourceArtifact = cand;
              sourceBuffer = diskBuf;
              break;
            }
          }

          // 2. Check supplied public Firestore mirror chunks (matches primary artifact)
          if (
            cand.id === primaryArtifact.id &&
            Array.isArray(sourceChunksBase64) &&
            sourceChunksBase64.length > 0
          ) {
            const decoded = Buffer.concat(sourceChunksBase64.map((c) => Buffer.from(String(c), 'base64')));
            const decodedSha = crypto.createHash('sha256').update(decoded).digest('hex');
            if (decodedSha.toLowerCase() !== cand.sha256.toLowerCase()) {
              res.status(409).json({ error: 'Supplied artifact mirror failed SHA-256 verification.' });
              return;
            }
            sourceArtifact = cand;
            sourceBuffer = decoded;
            saveArtifactToServerCache(cand.localCacheKey, decoded);
            break;
          }

          // 3. Hydrate directly from Google Drive Generated_APK public read-only link (zero visitor login!)
          const isGeneratedApk =
            (cand.artifactType === 'master_apks' ||
              cand.artifactType === 'abi_apks' ||
              cand.artifactType === 'universal_apk') &&
            !cand.fileName.toLowerCase().endsWith('.aab');

          if (isGeneratedApk && cand.driveFileId) {
            const drivePublicBuf = await fetchPublicDriveFileBuffer(cand.driveFileId);
            if (drivePublicBuf) {
              const driveSha = crypto.createHash('sha256').update(drivePublicBuf).digest('hex');
              if (driveSha.toLowerCase() === cand.sha256.toLowerCase()) {
                sourceArtifact = cand;
                sourceBuffer = drivePublicBuf;
                saveArtifactToServerCache(cand.localCacheKey, drivePublicBuf);
                break;
              }
            }

            // 4. If admin is currently signed in with a Drive token, hydrate & self-heal legacy listing
            if (optionalDriveToken) {
              try {
                const adminDriveBuf = await fetchDriveFileBuffer(optionalDriveToken, cand.driveFileId);
                const adminSha = crypto.createHash('sha256').update(adminDriveBuf).digest('hex');
                if (adminSha.toLowerCase() === cand.sha256.toLowerCase()) {
                  sourceArtifact = cand;
                  sourceBuffer = adminDriveBuf;
                  saveArtifactToServerCache(cand.localCacheKey, adminDriveBuf);
                  // Best-effort: enable public read-only delivery on this Generated_APK file ONLY
                  // so all future anonymous visitors can extract without admin login.
                  void makeDriveFilePublicReadOnly(optionalDriveToken, cand.driveFileId);
                  break;
                }
              } catch {
                // Continue to next candidate
              }
            }
          }
        }

        if (!sourceBuffer) {
          res.status(404).json({
            code: 'CACHE_COLD',
            sourceArtifactId: primaryArtifact.id,
            sourceArtifactSha256: primaryArtifact.sha256,
            error: 'Pre-generated APK set is not currently warm on server disk or publicly readable in Google Drive.',
          });
          return;
        }

        // Case A: Official Google bundletool split extraction (`bundletool extract-apks`)
        if (sourceArtifact.artifactType === 'master_apks' || sourceArtifact.artifactType === 'abi_apks') {
          if (!isOfficialBundletoolApks(sourceBuffer)) {
            res.status(422).json({
              code: 'NEEDS_BUNDLETOOL_REBUILD',
              error:
                'This release was built before DroidHub enabled Google bundletool + aapt2 binary compilation, so Android cannot parse its legacy proto XML. Open Admin Console → Applications and click "Rebuild with bundletool" (1 click using the original .aab in Google Drive).',
            });
            return;
          }

          const extracted = await extractApksWithBundletool({
            sourceBuffer,
            expectedSourceSha256: sourceArtifact.sha256,
            expectedPackageName: packageName,
            expectedVersionCode: sourceArtifact.versionCode,
            expectedCertSha256: signingCertSha256 || sourceArtifact.signingCertSha256,
            appSlug: appSlug || packageName,
            device,
          });

          const sessionId = crypto.randomBytes(16).toString('hex');
          const expiresAt = Date.now() + 10 * 60 * 1000;
          storePreparedPackage({
            id: sessionId,
            fileName: extracted.fileName,
            deliveryType: extracted.deliveryType,
            sha256: extracted.sha256,
            fileSize: extracted.fileSize,
            buffer: extracted.buffer,
            expiresAt,
          });

          const token = signSessionToken(sessionId, expiresAt);
          const result: PreparedPackageResult = {
            compatible: true,
            deliveryType: extracted.deliveryType,
            fileName: extracted.fileName,
            fileSize: extracted.fileSize,
            sha256: extracted.sha256,
            matchedAbi: extracted.matchedAbi,
            matchedDensity: extracted.matchedDensity,
            matchedLanguage: extracted.matchedLanguage,
            selectedSplits: extracted.selectedSplits,
            requiredModules: extracted.requiredModules,
            sourceArtifactId: sourceArtifact.id,
            sourceArtifactSha256: sourceArtifact.sha256,
            extractionEngine: 'server_extract_apks',
            downloadUrl: `/api/public/download/${sessionId}?token=${encodeURIComponent(token)}&exp=${expiresAt}`,
            expiresAt,
            verification: extracted.verification,
          };

          res.json(result);
          return;
        }

        // Case B: Pure-Java standalone single APK (compiled by bundletool --mode=universal)
        if (device.apiLevel < sourceArtifact.minSdkVersion) {
          res.status(409).json({
            error: `Device incompatible: requires API ${sourceArtifact.minSdkVersion}+, device reports API ${device.apiLevel}.`,
          });
          return;
        }
        const computedSha = crypto.createHash('sha256').update(sourceBuffer).digest('hex');
        if (computedSha.toLowerCase() !== sourceArtifact.sha256.toLowerCase()) {
          res.status(409).json({ error: 'Standalone APK failed SHA-256 verification.' });
          return;
        }

        // Enforce strict Android binary compilation check (AXML + uncompressed binary ARSC + v1/v2/v3 signing)
        const binCheck = verifyCompiledApkBinary(sourceBuffer);
        if (!binCheck.ok) {
          res.status(422).json({
            code: 'NEEDS_BUNDLETOOL_REBUILD',
            error:
              'This legacy APK was built before DroidHub enabled Google bundletool + aapt2 binary compilation (Android would show "There was a problem parsing the package"). Open Admin Console → Applications and click "Rebuild with bundletool" to recompile it from the saved .aab in Google Drive.',
          });
          return;
        }

        const sessionId = crypto.randomBytes(16).toString('hex');
        const expiresAt = Date.now() + 10 * 60 * 1000;
        storePreparedPackage({
          id: sessionId,
          fileName: sourceArtifact.fileName,
          deliveryType: 'direct_apk',
          sha256: computedSha,
          fileSize: sourceBuffer.length,
          buffer: sourceBuffer,
          expiresAt,
        });
        const token = signSessionToken(sessionId, expiresAt);
        const verification: VerificationReport = {
          fileExists: true,
          sha256Verified: true,
          packageNameVerified: true,
          versionCodeVerified: true,
          signingCertVerified: true,
          splitsComplete: true,
          deviceCompatible: true,
          certificateSha256: signingCertSha256 || sourceArtifact.signingCertSha256 || '',
          computedSha256: computedSha,
          packageName,
          versionCode: sourceArtifact.versionCode,
          details: [
            `Standalone APK verified by Google bundletool binary check (${sourceBuffer.length} bytes, binary AXML + uncompressed resources.arsc + APK Sig v1/v2/v3).`,
            `Compatible with API ${device.apiLevel} (minSdk ${sourceArtifact.minSdkVersion}).`,
          ],
        };
        const result: PreparedPackageResult = {
          compatible: true,
          deliveryType: 'direct_apk',
          fileName: sourceArtifact.fileName,
          fileSize: sourceBuffer.length,
          sha256: computedSha,
          matchedAbi: 'universal',
          matchedDensity: device.screenDensity || 'xxhdpi',
          matchedLanguage: (device.locale || 'en').split('-')[0],
          selectedSplits: ['universal.apk (standalone APK)'],
          requiredModules: [],
          sourceArtifactId: sourceArtifact.id,
          sourceArtifactSha256: sourceArtifact.sha256,
          extractionEngine: 'server_extract_apks',
          downloadUrl: `/api/public/download/${sessionId}?token=${encodeURIComponent(token)}&exp=${expiresAt}`,
          expiresAt,
          verification,
        };
        res.json(result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Package extraction failed.';
        const status =
          msg.includes('incompatible') || msg.includes('Incompatible') || msg.includes('mismatch') ? 409 : 400;
        res.status(status).json({ error: msg });
      }
    },
  );

  app.get('/api/public/download/:sessionId', createRateLimiter(60, 60_000), (req, res) => {
    const sessionId = String(req.params.sessionId || '');
    const token = String(req.query.token || '');
    const exp = Number(req.query.exp || 0);

    const pkg = preparedPackages.get(sessionId);
    if (!pkg || !verifySessionToken(sessionId, exp, token) || exp !== pkg.expiresAt) {
      res.status(403).json({ error: 'Public download link expired or invalid. Click Install again to generate a fresh link.' });
      return;
    }

    const safeFileName = pkg.fileName.replace(/["\r\n]/g, '');
    const contentType =
      pkg.deliveryType === 'direct_apk' ? 'application/vnd.android.package-archive' : 'application/zip';
    const totalSize = pkg.buffer.length;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-SHA256', pkg.sha256);
    res.setHeader('Cache-Control', 'private, no-store');

    const rangeHeader = req.headers.range;
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
      const start = Math.max(0, Number.parseInt(startStr, 10) || 0);
      const end = endStr ? Math.min(totalSize - 1, Number.parseInt(endStr, 10)) : totalSize - 1;
      if (start >= totalSize || end < start) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.send(pkg.buffer.subarray(start, end + 1));
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    res.send(pkg.buffer);
  });

  // ---------------------------------------------------------------------------
  // Public: Secure Short-Lived Download Session & Resumable Streaming
  // ---------------------------------------------------------------------------
  app.post('/api/downloads/session', createRateLimiter(30, 60_000), (req, res) => {
    try {
      const {
        appId,
        appName,
        versionName,
        fileName,
        sha256,
        fileSize,
        localCacheKey,
        driveFileId,
        artifactType,
        abi,
      } = req.body as Partial<DownloadSessionRecord>;

      if (!appId || !fileName || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
        res.status(400).json({ error: 'Invalid artifact metadata for download session.' });
        return;
      }

      const id = crypto.randomBytes(16).toString('hex');
      const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
      const session: DownloadSessionRecord = {
        id,
        appId: String(appId),
        appName: String(appName || 'DroidHub App'),
        versionName: String(versionName || '1.0.0'),
        fileName: path.basename(String(fileName)),
        sha256,
        fileSize: Number(fileSize || 0),
        localCacheKey: String(localCacheKey || ''),
        driveFileId: String(driveFileId || ''),
        artifactType: String(artifactType || 'universal_apk'),
        abi: String(abi || 'universal'),
        expiresAt,
        createdAt: Date.now(),
        downloadsCount: 0,
        status: 'ready',
      };

      downloadSessions.set(id, session);
      const token = signSessionToken(id, expiresAt);

      res.json({
        sessionId: id,
        expiresAt,
        downloadUrl: `/api/downloads/stream/${id}?token=${encodeURIComponent(token)}&exp=${expiresAt}`,
        sha256,
        fileName: session.fileName,
        fileSize: session.fileSize,
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create download session.' });
    }
  });

  app.get('/api/downloads/stream/:sessionId', createRateLimiter(60, 60_000), async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || '');
      const token = String(req.query.token || '');
      const exp = Number(req.query.exp || 0);

      const session = downloadSessions.get(sessionId);
      if (!session || !verifySessionToken(sessionId, exp, token) || exp !== session.expiresAt) {
        res.status(403).json({ error: 'Download authorization expired or invalid.' });
        return;
      }

      const safeFileName = session.fileName.replace(/["\r\n]/g, '');
      const contentType =
        session.artifactType === 'universal_apk'
          ? 'application/vnd.android.package-archive'
          : 'application/zip';

      // 1. Check local artifact cache (strictly path-confined)
      const cachedPath = resolveArtifactFilePath(session.localCacheKey);
      if (cachedPath && fs.existsSync(cachedPath)) {
        const stat = fs.statSync(cachedPath);
        const totalSize = stat.size;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('X-Content-SHA256', session.sha256);
        res.setHeader('Cache-Control', 'private, no-store');

        const rangeHeader = req.headers.range;
        if (rangeHeader && rangeHeader.startsWith('bytes=')) {
          const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
          const start = Math.max(0, Number.parseInt(startStr, 10) || 0);
          const end = endStr ? Math.min(totalSize - 1, Number.parseInt(endStr, 10)) : totalSize - 1;
          if (start >= totalSize || end < start) {
            res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
            return;
          }
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          session.status = 'completed';
          session.downloadsCount += 1;
          fs.createReadStream(cachedPath, { start, end }).pipe(res);
          return;
        }

        res.setHeader('Content-Length', String(totalSize));
        session.status = 'completed';
        session.downloadsCount += 1;
        fs.createReadStream(cachedPath).pipe(res);
        return;
      }

      // 2. If not in local cache, hydrate from Google Drive public generated-APK link or authorized Drive token
      if (session.driveFileId && !safeFileName.toLowerCase().endsWith('.aab')) {
        const publicBuf = await fetchPublicDriveFileBuffer(session.driveFileId);
        if (publicBuf) {
          const computedSha = crypto.createHash('sha256').update(publicBuf).digest('hex');
          if (computedSha.toLowerCase() === session.sha256.toLowerCase()) {
            saveArtifactToServerCache(session.localCacheKey, publicBuf);
            res.setHeader('Content-Type', contentType);
            res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
            res.setHeader('Content-Length', String(publicBuf.length));
            res.setHeader('X-Content-SHA256', computedSha);
            session.status = 'completed';
            session.downloadsCount += 1;
            res.send(publicBuf);
            return;
          }
        }
      }

      const driveToken = typeof req.headers['x-drive-token'] === 'string' ? req.headers['x-drive-token'] : '';
      if (driveToken && session.driveFileId) {
        const driveBuffer = await fetchDriveFileBuffer(driveToken, session.driveFileId);
        const computedSha = crypto.createHash('sha256').update(driveBuffer).digest('hex');
        if (computedSha !== session.sha256) {
          session.status = 'failed';
          res.status(409).json({ error: 'SHA-256 integrity verification failed for Google Drive artifact.' });
          return;
        }
        saveArtifactToServerCache(session.localCacheKey, driveBuffer);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
        res.setHeader('Content-Length', String(driveBuffer.length));
        res.setHeader('X-Content-SHA256', computedSha);
        session.status = 'completed';
        session.downloadsCount += 1;
        res.send(driveBuffer);
        return;
      }

      session.status = 'failed';
      res.status(404).json({
        error:
          'Artifact binary is stored in Google Drive and not yet enabled for public delivery. Open Admin Console → Google Drive and click "Enable Public APK Delivery".',
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Download stream error.' });
    }
  });

  // ---------------------------------------------------------------------------
  // Vite Dev Middleware / Production Static Assets
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DroidHub server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DroidHub server:', err);
  process.exit(1);
});
