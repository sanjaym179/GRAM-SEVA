import fs from 'node:fs';
import path from 'node:path';

export const DOWNLOADS_DIR = path.resolve(process.cwd(), 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

export const APK_FILENAME = 'gram-seva.apk';
export const APK_MIME_TYPE = 'application/vnd.android.package-archive';

export function getValidatedExternalApkUrl(): string | null {
  const raw = process.env.ANDROID_APK_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254'
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getLocalApkInfo(): { filePath: string; sizeBytes: number; updatedAt: string } | null {
  const resolved = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
  if (!resolved.startsWith(DOWNLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size <= 0) {
    return null;
  }
  return {
    filePath: resolved,
    sizeBytes: stat.size,
    updatedAt: stat.mtime.toISOString(),
  };
}

export interface ApkMetadata {
  available: boolean;
  source: 'local' | 'external' | 'none';
  version: string;
  appId: string;
  downloadUrl: string | null;
  directFileUrl: string | null;
  fileSizeBytes: number | null;
  updatedAt: string | null;
  mimeType: string;
}

export function getApkMetadata(): ApkMetadata {
  const version = (process.env.ANDROID_APP_VERSION || '1.0.0').trim();
  const appId = (process.env.ANDROID_APP_ID || 'in.gramseva.app').trim();
  const local = getLocalApkInfo();

  if (local) {
    return {
      available: true,
      source: 'local',
      version,
      appId,
      downloadUrl: '/api/app/download',
      directFileUrl: '/downloads/gram-seva.apk',
      fileSizeBytes: local.sizeBytes,
      updatedAt: local.updatedAt,
      mimeType: APK_MIME_TYPE,
    };
  }

  const externalUrl = getValidatedExternalApkUrl();
  if (externalUrl) {
    return {
      available: true,
      source: 'external',
      version,
      appId,
      downloadUrl: externalUrl,
      directFileUrl: externalUrl,
      fileSizeBytes: null,
      updatedAt: null,
      mimeType: APK_MIME_TYPE,
    };
  }

  return {
    available: false,
    source: 'none',
    version,
    appId,
    downloadUrl: null,
    directFileUrl: null,
    fileSizeBytes: null,
    updatedAt: null,
    mimeType: APK_MIME_TYPE,
  };
}
