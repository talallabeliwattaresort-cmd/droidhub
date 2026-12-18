import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { requireVerifiedAdmin, type AuthenticatedRequest } from './src/server/firebaseAdmin.ts';
import { analyzeAabBuffer, createSampleAabBuffer } from './src/server/aabAnalyzer.ts';
import { generateArtifactsFromAab, resolveArtifactFilePath } from './src/server/apkGenerator.ts';
import {
  deleteDriveFile,
  ensureNestedFolderPath,
  fetchDriveFileBuffer,
  getDriveStorageQuota,
  initializeDroidHubRootStructure,
  listDriveFolders,
  uploadFileResumable,
  verifyDriveFiles,
} from './src/server/driveService.ts';
import {
  evaluateCompatibility,
  parseBundletoolDeviceSpec,
} from './src/server/compatibilityEngine.ts';
import type { ApkArtifactDoc, DeviceProfile, GeneratedArtifactSummary } from './src/types/droidhub.ts';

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

const downloadSessions = new Map<string, DownloadSessionRecord>();
const rateLimitWindows = new Map<string, { count: number; resetAt: number }>();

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
  app.use(express.json({ limit: '2mb' }));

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

        // Step 4: Generate Universal APK + ABI-targeted Split APKS artifacts
        const builtArtifacts = generateArtifactsFromAab(req.file.buffer, analysis, resolvedAppName);

        // Step 5: Create DroidHub/Generated_APK/<AppName>/<Version>/ and upload every artifact
        const apkVersionFolderId = await ensureNestedFolderPath(req.driveAccessToken, generatedApkRootId, [
          resolvedAppName,
          analysis.versionName,
        ]);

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
            driveFileId: uploadedArtifact.id,
            drivePath: `DroidHub/Generated_APK/${resolvedAppName}/${analysis.versionName}/${artifact.fileName}`,
          });
        }

        res.json({
          analysis,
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

      // 2. If not in local cache, allow streaming directly from private Google Drive if an authorized Drive token is supplied
      const driveToken = typeof req.headers['x-drive-token'] === 'string' ? req.headers['x-drive-token'] : '';
      if (driveToken && session.driveFileId) {
        const driveBuffer = await fetchDriveFileBuffer(driveToken, session.driveFileId);
        const computedSha = crypto.createHash('sha256').update(driveBuffer).digest('hex');
        if (computedSha !== session.sha256) {
          session.status = 'failed';
          res.status(409).json({ error: 'SHA-256 integrity verification failed for Google Drive artifact.' });
          return;
        }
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
          'Artifact binary is stored in private Google Drive and not currently warm in the server edge cache. Sign in as administrator to re-hydrate cache or re-upload the AAB.',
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
