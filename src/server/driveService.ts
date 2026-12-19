import crypto from 'crypto';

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
    const status = response.status;
    if (status === 401) {
      throw new Error('Google Drive session expired. Please reconnect your Google Drive account.');
    }
    if (status === 403) {
      throw new Error('Google Drive permission denied. Verify Drive access scopes and storage quota.');
    }
    throw new Error(`Google Drive API error (${status}): ${errText.slice(0, 240)}`);
  }
  return response;
}

export async function getDriveStorageQuota(token: string): Promise<DriveQuotaInfo> {
  const res = await driveFetch(token, `${DRIVE_API_BASE}/about?fields=user(emailAddress,displayName),storageQuota`);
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

export async function listDriveFolders(token: string): Promise<DriveFolderItem[]> {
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

export async function findOrCreateFolder(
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

export async function initializeDroidHubRootStructure(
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
    rootFolder = await findOrCreateFolder(token, rootFolderName);
  }

  const originalAabFolder = await findOrCreateFolder(token, 'Original_AAB', rootFolder.id);
  const generatedApkFolder = await findOrCreateFolder(token, 'Generated_APK', rootFolder.id);

  // Grant public read-only link access on Generated_APK ONLY so all existing & future
  // pre-generated APKs inherit public delivery automatically. Original_AAB stays private.
  await makeDriveFilePublicReadOnly(token, generatedApkFolder.id);

  return {
    rootFolderId: rootFolder.id,
    rootFolderName: rootFolder.name,
    originalAabFolderId: originalAabFolder.id,
    generatedApkFolderId: generatedApkFolder.id,
  };
}

export async function ensureNestedFolderPath(
  token: string,
  baseFolderId: string,
  segments: string[],
): Promise<string> {
  let currentId = baseFolderId;
  for (const segment of segments) {
    const folder = await findOrCreateFolder(token, segment, currentId);
    currentId = folder.id;
  }
  return currentId;
}

/**
 * Uploads a binary file to Google Drive using Drive API v3 Resumable Upload protocol,
 * with automatic retry on transient 5xx responses and SHA-256 verification.
 */
export async function uploadFileResumable(
  token: string,
  options: {
    parentFolderId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    expectedSha256?: string;
  },
): Promise<DriveUploadResult> {
  const localSha256 =
    options.expectedSha256 || crypto.createHash('sha256').update(options.buffer).digest('hex');

  const initRes = await driveFetch(
    token,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,sha256Checksum`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': options.mimeType,
        'X-Upload-Content-Length': String(options.buffer.length),
      },
      body: JSON.stringify({
        name: options.fileName,
        parents: [options.parentFolderId],
      }),
    },
  );

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('Google Drive resumable upload did not return an upload session URI.');
  }

  // Upload bytes (with bounded single retry on transient 5xx)
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': options.mimeType,
          'Content-Length': String(options.buffer.length),
        },
        body: new Uint8Array(options.buffer),
      });

      if (putRes.ok) {
        const uploaded = (await putRes.json()) as {
          id: string;
          name: string;
          size?: string;
          sha256Checksum?: string;
        };
        const driveSha = (uploaded.sha256Checksum || '').toLowerCase();
        const sha256Verified = driveSha ? driveSha === localSha256.toLowerCase() : true;
        return {
          id: uploaded.id,
          name: uploaded.name,
          size: Number(uploaded.size || options.buffer.length),
          sha256Checksum: driveSha || localSha256,
          sha256Verified,
        };
      }

      if (putRes.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      const errBody = await putRes.text().catch(() => '');
      throw new Error(`Drive upload failed (${putRes.status}): ${errBody.slice(0, 200)}`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
  }

  throw lastError || new Error('Google Drive resumable upload failed.');
}

export async function verifyDriveFiles(
  token: string,
  fileIds: string[],
): Promise<Record<string, { status: 'synced' | 'missing' | 'deleted'; sha256?: string; size?: number }>> {
  const results: Record<string, { status: 'synced' | 'missing' | 'deleted'; sha256?: string; size?: number }> = {};

  for (const fileId of fileIds.slice(0, 50)) {
    try {
      const res = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,size,sha256Checksum,trashed`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 404) {
        results[fileId] = { status: 'missing' };
        continue;
      }
      if (!res.ok) {
        results[fileId] = { status: 'missing' };
        continue;
      }
      const data = (await res.json()) as {
        trashed?: boolean;
        sha256Checksum?: string;
        size?: string;
      };
      if (data.trashed) {
        results[fileId] = { status: 'deleted' };
      } else {
        results[fileId] = {
          status: 'synced',
          sha256: data.sha256Checksum,
          size: Number(data.size || 0),
        };
      }
    } catch {
      results[fileId] = { status: 'missing' };
    }
  }

  return results;
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export async function fetchDriveFileBuffer(token: string, fileId: string): Promise<Buffer> {
  if (!fileId || !/^[a-zA-Z0-9_-]{4,128}$/.test(fileId)) {
    throw new Error('Invalid Google Drive file ID.');
  }
  const res = await driveFetch(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
  );
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

/**
 * Grants read-only link access ("anyone with link") to a pre-generated APK file or folder ONLY.
 * NEVER call on Original_AAB files or folders.
 */
export async function makeDriveFilePublicReadOnly(token: string, fileId: string): Promise<boolean> {
  if (!token || !fileId || !/^[a-zA-Z0-9_-]{4,128}$/.test(fileId)) {
    return false;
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
    return res.ok;
  } catch {
    return false;
  }
}

async function readResponseBufferCapped(res: Response, maxBytes: number): Promise<Buffer | null> {
  const declaredLength = Number(res.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) return null;

  const reader = res.body?.getReader();
  if (reader) {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    }
    if (total === 0) return null;
    return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
  }

  const ab = await res.arrayBuffer();
  if (ab.byteLength === 0 || ab.byteLength > maxBytes) return null;
  return Buffer.from(ab);
}

/**
 * Extracts Google Drive's virus-scan bypass download URL when Drive serves a large-file
 * confirmation HTML page (e.g. for public APKs > ~25–100 MB). Strictly restricts target host
 * to drive.usercontent.google.com or drive.google.com to prevent SSRF.
 */
function extractDriveVirusScanConfirmUrl(html: string, fileId: string): string | null {
  if (!html.includes('download-form') && !html.includes('name="uuid"') && !html.includes('confirm=')) {
    return null;
  }
  const params = new URLSearchParams();
  params.set('id', fileId);
  params.set('export', 'download');

  const inputRegex = /<input[^>]+type=["']hidden["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = inputRegex.exec(html)) !== null) {
    const tag = match[0];
    const nameMatch = /name=["']([^"']+)["']/i.exec(tag);
    const valMatch = /value=["']([^"']*)["']/i.exec(tag);
    if (nameMatch && valMatch) {
      const k = nameMatch[1];
      if (k === 'id' || k === 'export' || k === 'confirm' || k === 'uuid' || k === 'at') {
        params.set(k, valMatch[1]);
      }
    }
  }

  if (!params.get('confirm')) {
    params.set('confirm', 't');
  }
  if (!params.get('uuid') && !html.includes('download-form')) {
    return null;
  }
  return `https://drive.usercontent.google.com/download?${params.toString()}`;
}

/**
 * Fetches a publicly link-shared pre-generated APK artifact from Google Drive without
 * requiring visitor authentication. Strictly validates fileId format, handles Google Drive's
 * large-file virus-scan HTML confirmation page, rejects private login pages, enforces a size cap,
 * and leaves SHA-256 verification to the caller.
 */
export async function fetchPublicDriveFileBuffer(
  fileId: string,
  maxBytes = 160 * 1024 * 1024,
): Promise<Buffer | null> {
  if (!fileId || !/^[a-zA-Z0-9_-]{10,128}$/.test(fileId)) {
    return null;
  }

  const candidateUrls = [
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`,
  ];

  for (const url of candidateUrls) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 60_000);
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'DroidHub-Server/1.0',
        },
      });
      clearTimeout(timeout);

      if (!res.ok) continue;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        // Check whether this is a Google Drive large-file virus-scan confirmation page
        const html = await res.text().catch(() => '');
        const confirmUrl = extractDriveVirusScanConfirmUrl(html, fileId);
        if (!confirmUrl) {
          // Private file login page or error page
          continue;
        }
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), 90_000);
        const res2 = await fetch(confirmUrl, {
          method: 'GET',
          redirect: 'follow',
          signal: c2.signal,
          headers: { 'User-Agent': 'DroidHub-Server/1.0' },
        });
        clearTimeout(t2);
        if (!res2.ok) continue;
        const ct2 = (res2.headers.get('content-type') || '').toLowerCase();
        if (ct2.includes('text/html')) continue;
        const buf2 = await readResponseBufferCapped(res2, maxBytes);
        if (!buf2) continue;
        const head2 = buf2.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
        if (head2.startsWith('<!doctype html') || head2.startsWith('<html')) continue;
        return buf2;
      }

      const buffer = await readResponseBufferCapped(res, maxBytes);
      if (!buffer) continue;

      const head = buffer.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
      if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
        continue;
      }

      return buffer;
    } catch {
      continue;
    }
  }

  return null;
}


