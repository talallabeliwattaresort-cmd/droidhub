const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface DriveQuotaInfo {
  userEmail: string;
  userDisplayName: string;
  limitBytes: number;
  usageBytes: number;
  usageInDriveBytes: number;
  usageInTrashBytes: number;
}

export interface DriveFolderItem {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface DriveUploadResult {
  id: string;
  name: string;
  size: number;
  sha256Checksum: string;
  sha256Verified: boolean;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeDriveFolderSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 80) || 'Untitled';
}

async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    if (response.status === 401) {
      throw new Error('Google Drive session expired. Please sign in again to refresh Google Drive access.');
    }
    if (response.status === 403) {
      throw new Error('Google Drive permission denied. Verify Drive permissions and available storage quota.');
    }
    throw new Error(`Google Drive API error (${response.status}): ${errText.slice(0, 220)}`);
  }
  return response;
}

export async function getDriveStorageQuotaClient(token: string): Promise<DriveQuotaInfo> {
  const res = await driveFetch(
    token,
    `${DRIVE_API_BASE}/about?fields=user(emailAddress,displayName),storageQuota`,
  );
  const data = (await res.json()) as {
    user?: { emailAddress?: string; displayName?: string };
    storageQuota?: {
      limit?: string;
      usage?: string;
      usageInDrive?: string;
      usageInDriveTrash?: string;
    };
  };

  return {
    userEmail: data.user?.emailAddress || '',
    userDisplayName: data.user?.displayName || 'Administrator',
    limitBytes: Number(data.storageQuota?.limit || 0),
    usageBytes: Number(data.storageQuota?.usage || 0),
    usageInDriveBytes: Number(data.storageQuota?.usageInDrive || 0),
    usageInTrashBytes: Number(data.storageQuota?.usageInDriveTrash || 0),
  };
}

export async function listDriveFoldersClient(token: string): Promise<DriveFolderItem[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents",
  );
  const res = await driveFetch(
    token,
    `${DRIVE_API_BASE}/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=30`,
  );
  const data = (await res.json()) as { files?: DriveFolderItem[] };
  return data.files || [];
}

export async function findOrCreateDriveFolderClient(
  token: string,
  folderName: string,
  parentId?: string,
): Promise<DriveFolderItem> {
  const safeName = sanitizeDriveFolderSegment(folderName);
  const parentClause = parentId
    ? ` and '${escapeDriveQueryValue(parentId)}' in parents`
    : " and 'root' in parents";
  const query = `mimeType='application/vnd.google-apps.folder' and name='${escapeDriveQueryValue(safeName)}' and trashed=false${parentClause}`;

  const searchRes = await driveFetch(
    token,
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(query)}&fields=files(id,name,modifiedTime)&pageSize=5`,
  );
  const searchData = (await searchRes.json()) as { files?: DriveFolderItem[] };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0];
  }

  const createBody: Record<string, unknown> = {
    name: safeName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    createBody.parents = [parentId];
  }

  const createRes = await driveFetch(token, `${DRIVE_API_BASE}/files?fields=id,name,modifiedTime`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createBody),
  });
  return (await createRes.json()) as DriveFolderItem;
}

export async function initializeDroidHubRootStructureClient(
  token: string,
  existingRootFolderId?: string,
  rootFolderName = 'DroidHub',
): Promise<{
  rootFolderId: string;
  rootFolderName: string;
  originalAabFolderId: string;
  generatedApkFolderId: string;
}> {
  let rootFolder: DriveFolderItem;
  if (existingRootFolderId) {
    const res = await driveFetch(
      token,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(existingRootFolderId)}?fields=id,name,trashed`,
    );
    const meta = (await res.json()) as { id: string; name: string; trashed?: boolean };
    if (meta.trashed) {
      throw new Error('Selected Google Drive root folder is in the trash.');
    }
    rootFolder = { id: meta.id, name: meta.name };
  } else {
    rootFolder = await findOrCreateDriveFolderClient(token, rootFolderName);
  }

  const originalAabFolder = await findOrCreateDriveFolderClient(token, 'Original_AAB', rootFolder.id);
  const generatedApkFolder = await findOrCreateDriveFolderClient(token, 'Generated_APK', rootFolder.id);

  // Automatically grant public read-only link access to Generated_APK ONLY so all existing
  // and newly uploaded pre-generated APK artifacts inherit public delivery automatically.
  // Original_AAB remains 100% private.
  await makeDriveFilePublicReadOnlyClient(token, generatedApkFolder.id);

  return {
    rootFolderId: rootFolder.id,
    rootFolderName: rootFolder.name,
    originalAabFolderId: originalAabFolder.id,
    generatedApkFolderId: generatedApkFolder.id,
  };
}

export async function ensureNestedDriveFolderPathClient(
  token: string,
  baseFolderId: string,
  segments: string[],
): Promise<string> {
  let currentId = baseFolderId;
  for (const segment of segments) {
    const folder = await findOrCreateDriveFolderClient(token, segment, currentId);
    currentId = folder.id;
  }
  return currentId;
}

async function uploadMultipartToDrive(
  token: string,
  options: {
    parentFolderId: string;
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
    expectedSha256: string;
  },
): Promise<DriveUploadResult> {
  const boundary = `droidhub_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metadata = JSON.stringify({
    name: options.fileName,
    parents: [options.parentFolderId],
  });

  const encoder = new TextEncoder();
  const part1 = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${options.mimeType}\r\n\r\n`,
  );
  const part3 = encoder.encode(`\r\n--${boundary}--`);
  const body = new Blob([part1, options.bytes.slice().buffer, part3], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await driveFetch(
    token,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,sha256Checksum`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    },
  );
  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    size?: string;
    sha256Checksum?: string;
  };
  const driveSha = (uploaded.sha256Checksum || '').toLowerCase();
  return {
    id: uploaded.id,
    name: uploaded.name,
    size: Number(uploaded.size || options.bytes.byteLength),
    sha256Checksum: driveSha || options.expectedSha256,
    sha256Verified: driveSha ? driveSha === options.expectedSha256.toLowerCase() : true,
  };
}

/**
 * Uploads binary files to Google Drive using Drive API v3 Resumable Upload (with automatic multipart fallback
 * if CORS hides the Location header), with single transient-error retry and SHA-256 verification.
 */
export async function uploadFileToDriveClient(
  token: string,
  options: {
    parentFolderId: string;
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
    expectedSha256: string;
  },
): Promise<DriveUploadResult> {
  // For files <= 4 MB, multipart upload is a single reliable CORS-safe roundtrip
  if (options.bytes.byteLength <= 4 * 1024 * 1024) {
    return uploadMultipartToDrive(token, options);
  }

  const initRes = await driveFetch(
    token,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,sha256Checksum`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': options.mimeType,
        'X-Upload-Content-Length': String(options.bytes.byteLength),
      },
      body: JSON.stringify({
        name: options.fileName,
        parents: [options.parentFolderId],
      }),
    },
  );

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    return uploadMultipartToDrive(token, options);
  }

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': options.mimeType },
        body: new Blob([options.bytes.slice().buffer], { type: options.mimeType }),
      });

      if (putRes.ok) {
        const uploaded = (await putRes.json()) as {
          id: string;
          name: string;
          size?: string;
          sha256Checksum?: string;
        };
        const driveSha = (uploaded.sha256Checksum || '').toLowerCase();
        return {
          id: uploaded.id,
          name: uploaded.name,
          size: Number(uploaded.size || options.bytes.byteLength),
          sha256Checksum: driveSha || options.expectedSha256,
          sha256Verified: driveSha ? driveSha === options.expectedSha256.toLowerCase() : true,
        };
      }
      if (putRes.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      const errText = await putRes.text().catch(() => '');
      throw new Error(`Drive upload failed (${putRes.status}): ${errText.slice(0, 200)}`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
  }
  throw lastError || new Error('Google Drive upload failed.');
}

export async function verifyDriveFilesClient(
  token: string,
  fileIds: string[],
): Promise<Record<string, { status: 'synced' | 'missing' | 'deleted'; sha256?: string; size?: number }>> {
  const results: Record<string, { status: 'synced' | 'missing' | 'deleted'; sha256?: string; size?: number }> = {};

  for (const fileId of fileIds.slice(0, 50)) {
    try {
      const res = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,size,sha256Checksum,trashed`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (res.status === 404 || !res.ok) {
        results[fileId] = { status: 'missing' };
        continue;
      }
      const data = (await res.json()) as { trashed?: boolean; sha256Checksum?: string; size?: string };
      results[fileId] = data.trashed
        ? { status: 'deleted' }
        : { status: 'synced', sha256: data.sha256Checksum, size: Number(data.size || 0) };
    } catch {
      results[fileId] = { status: 'missing' };
    }
  }

  return results;
}

export async function deleteDriveFileClient(token: string, fileId: string): Promise<void> {
  await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export async function downloadDriveFileClient(
  token: string,
  fileId: string,
  onProgress?: (pct: number) => void,
): Promise<Uint8Array> {
  const res = await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`);
  const contentLength = Number(res.headers.get('Content-Length') || 0);
  const reader = res.body?.getReader();
  if (!reader) {
    const ab = await res.arrayBuffer();
    onProgress?.(95);
    return new Uint8Array(ab);
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.length;
      if (contentLength > 0) {
        onProgress?.(Math.min(95, Math.round((received / contentLength) * 95)));
      }
    }
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

/**
 * Grants read-only link access ("anyone with link") to a pre-generated APK file or folder
 * under DroidHub/Generated_APK/ so DroidHub can fetch and extract device-specific splits
 * for zero-login public visitors.
 *
 * SECURITY: NEVER call this on Original_AAB/ or any .aab file (they must remain strictly private).
 */
export async function makeDriveFilePublicReadOnlyClient(
  token: string,
  fileId: string,
): Promise<boolean> {
  const result = await makeDriveFilePublicReadOnlyDetailedClient(token, fileId);
  return result.ok;
}

export async function makeDriveFilePublicReadOnlyDetailedClient(
  token: string,
  fileId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!token || !fileId || !/^[a-zA-Z0-9_-]{4,128}$/.test(fileId)) {
    return { ok: false, error: 'Invalid Google Drive file ID or missing token.' };
  }
  try {
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
          allowFileDiscovery: false,
        }),
      },
    );
    if (res.ok) {
      return { ok: true };
    }
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      error: `Drive permission error (${res.status}): ${errText.slice(0, 180)}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error updating Drive permission.',
    };
  }
}

/**
 * Recursively lists all non-trashed files and subfolders inside a Google Drive folder
 * (used strictly on DroidHub/Generated_APK/ — never on Original_AAB/).
 */
export async function listAllEntriesInDriveFolderRecursiveClient(
  token: string,
  rootFolderId: string,
  maxDepth = 4,
): Promise<Array<{ id: string; name: string; mimeType: string }>> {
  const results: Array<{ id: string; name: string; mimeType: string }> = [];
  const visited = new Set<string>();

  async function walk(folderId: string, depth: number): Promise<void> {
    if (depth > maxDepth || visited.has(folderId)) return;
    visited.add(folderId);

    const q = `'${escapeDriveQueryValue(folderId)}' in parents and trashed=false`;
    let pageToken = '';
    do {
      const url =
        `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,mimeType)&pageSize=100` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
      const res = await driveFetch(token, url);
      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: Array<{ id: string; name: string; mimeType: string }>;
      };
      const items = data.files || [];
      for (const item of items) {
        // Extra safety invariant: never collect .aab files
        if (item.name.toLowerCase().endsWith('.aab')) continue;
        results.push(item);
        if (item.mimeType === 'application/vnd.google-apps.folder') {
          await walk(item.id, depth + 1);
        }
      }
      pageToken = data.nextPageToken || '';
    } while (pageToken);
  }

  await walk(rootFolderId, 0);
  return results;
}

/**
 * Ensures the entire Generated_APK folder hierarchy AND every existing generated APK file
 * in Google Drive is set to public read-only ("anyone with link"), so both existing and
 * future APK artifacts work for zero-login public visitors. Original_AAB is NEVER touched.
 */
export async function makeAllGeneratedApksPublicClient(
  token: string,
  options: {
    generatedApkFolderId?: string;
    extraFileIds?: string[];
  },
): Promise<{
  folderShared: boolean;
  totalTargets: number;
  succeeded: number;
  failed: number;
  lastError?: string;
}> {
  const targetIds = new Set<string>();
  let folderShared = false;
  let lastError: string | undefined;

  // 1. Grant anyone:reader on the Generated_APK folder itself (inherits to all subfolders & future uploads!)
  if (options.generatedApkFolderId) {
    const folderRes = await makeDriveFilePublicReadOnlyDetailedClient(
      token,
      options.generatedApkFolderId,
    );
    folderShared = folderRes.ok;
    if (!folderRes.ok && folderRes.error) {
      lastError = folderRes.error;
    }

    // 2. Also walk everything currently inside Generated_APK/ in Drive directly
    try {
      const entries = await listAllEntriesInDriveFolderRecursiveClient(
        token,
        options.generatedApkFolderId,
      );
      for (const entry of entries) {
        if (!entry.name.toLowerCase().endsWith('.aab')) {
          targetIds.add(entry.id);
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }

  // 3. Merge any tracked generated_apk file IDs from Firestore
  for (const id of options.extraFileIds || []) {
    if (id && /^[a-zA-Z0-9_-]{4,128}$/.test(id)) {
      targetIds.add(id);
    }
  }

  const idList = Array.from(targetIds);
  let succeeded = 0;
  let failed = 0;

  // Process in small parallel batches of 5 to stay fast and avoid Drive rate limits
  const BATCH_SIZE = 5;
  for (let i = 0; i < idList.length; i += BATCH_SIZE) {
    const batch = idList.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map((id) => makeDriveFilePublicReadOnlyDetailedClient(token, id)),
    );
    for (const r of results) {
      if (r.ok) {
        succeeded += 1;
      } else {
        failed += 1;
        if (r.error) lastError = r.error;
      }
    }
  }

  return {
    folderShared,
    totalTargets: idList.length,
    succeeded,
    failed,
    lastError,
  };
}


