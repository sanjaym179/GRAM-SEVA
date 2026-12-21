import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createApiRouter, UPLOADS_DIR } from './server/routes.ts';
import { verifyAllOtpProvidersOnStartup } from './server/notificationService.ts';
import { closeMongoAtlas, initMongoAtlas } from './server/mongoService.ts';
import { logFcmStartupStatus } from './server/fcmService.ts';
import { initAdminWebSocketServer } from './server/wsHub.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const DOWNLOADS_DIR = process.env.DOWNLOADS_DIR?.trim()
  ? path.resolve(process.env.DOWNLOADS_DIR.trim())
  : path.resolve(process.cwd(), 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true, mode: 0o755 });
}
const APK_FILENAME = 'gram-seva.apk';
const APK_MIME_TYPE = 'application/vnd.android.package-archive';
const ANDROID_PACKAGE_NAME = 'in.gov.gramseva.app';
const ANDROID_VERSION_NAME = '1.0.0';

interface ExternalApkVerification {
  url: string;
  verified: boolean;
  fileSizeBytes: number | null;
  error: string | null;
  checkedAtMs: number;
}

let cachedExternalApkCheck: ExternalApkVerification | null = null;
const EXTERNAL_APK_CACHE_MS = 60_000;

function formatFileSize(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function isValidZipApkFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const header = Buffer.alloc(4);
      const bytesRead = fs.readSync(fd, header, 0, 4, 0);
      return (
        bytesRead === 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        header[2] === 0x03 &&
        header[3] === 0x04
      );
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower === '169.254.169.254' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4 = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

function getValidatedExternalApkUrl(): string | null {
  const raw = process.env.ANDROID_APK_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const allowedScheme = parsed.protocol === 'https:' || (!IS_PROD && parsed.protocol === 'http:');
    if (!allowedScheme) return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function verifyExternalApkUrl(url: string): Promise<ExternalApkVerification> {
  if (
    cachedExternalApkCheck &&
    cachedExternalApkCheck.url === url &&
    Date.now() - cachedExternalApkCheck.checkedAtMs < EXTERNAL_APK_CACHE_MS
  ) {
    return cachedExternalApkCheck;
  }

  const record = (verified: boolean, fileSizeBytes: number | null, error: string | null) => {
    const result: ExternalApkVerification = {
      url,
      verified,
      fileSizeBytes,
      error,
      checkedAtMs: Date.now(),
    };
    cachedExternalApkCheck = result;
    return result;
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (res.status === 405 || res.status === 403) {
      const rangeController = new AbortController();
      const rangeTimer = setTimeout(() => rangeController.abort(), 5000);
      res = await fetch(url, {
        method: 'GET',
        headers: { Range: 'bytes=0-3' },
        redirect: 'follow',
        signal: rangeController.signal,
      }).finally(() => clearTimeout(rangeTimer));
    }

    if (!res.ok) {
      return record(false, null, `Download URL returned HTTP ${res.status}.`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      return record(false, null, 'Configured URL returned an HTML webpage instead of an APK file.');
    }

    const contentRange = res.headers.get('content-range');
    const contentLength = res.headers.get('content-length');
    let fileSizeBytes: number | null = null;
    if (contentRange) {
      const totalMatch = contentRange.match(/\/(\d+)$/);
      if (totalMatch) fileSizeBytes = Number(totalMatch[1]);
    } else if (contentLength) {
      const parsedLen = Number(contentLength);
      if (Number.isFinite(parsedLen) && parsedLen > 0) fileSizeBytes = parsedLen;
    }

    return record(true, fileSizeBytes, null);
  } catch (err) {
    return record(
      false,
      null,
      err instanceof Error ? err.message : 'Unable to reach configured ANDROID_APK_URL.'
    );
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set<string>();
  const registerAllowedOrigin = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    try {
      allowedOrigins.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin entries
    }
  };
  registerAllowedOrigin(process.env.APP_URL);
  for (const entry of (process.env.CORS_ORIGINS || '').split(',')) {
    registerAllowedOrigin(entry);
  }

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
    const origin = req.headers.origin;
    if (origin) {
      const host = req.get('host');
      const isSameOrigin = Boolean(
        host && (origin === `https://${host}` || origin === `http://${host}`)
      );
      if (isSameOrigin || allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Verification-Token'
        );
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Serve uploaded complaint images safely with path confinement
  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const rawName = String(req.params.filename || '');
    if (!rawName || rawName.includes('/') || rawName.includes('\\')) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // Check whether an official, verified Android APK package is hosted or configured
  app.get('/api/app/apk-status', async (_req: Request, res: Response) => {
    const localApkPath = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
    if (localApkPath.startsWith(DOWNLOADS_DIR + path.sep) && fs.existsSync(localApkPath)) {
      const stat = fs.statSync(localApkPath);
      if (stat.isFile() && stat.size > 0 && isValidZipApkFile(localApkPath)) {
        res.json({
          available: true,
          verified: true,
          source: 'local',
          downloadUrl: '/downloads/gram-seva.apk',
          fileSizeBytes: stat.size,
          fileSizeFormatted: formatFileSize(stat.size),
          mimeType: APK_MIME_TYPE,
          packageName: ANDROID_PACKAGE_NAME,
          versionName: ANDROID_VERSION_NAME,
          verificationError: null,
        });
        return;
      }
    }

    const externalUrl = getValidatedExternalApkUrl();
    if (externalUrl) {
      const check = await verifyExternalApkUrl(externalUrl);
      res.json({
        available: check.verified,
        verified: check.verified,
        source: check.verified ? 'external' : 'none',
        downloadUrl: check.verified ? externalUrl : null,
        fileSizeBytes: check.fileSizeBytes,
        fileSizeFormatted: formatFileSize(check.fileSizeBytes),
        mimeType: APK_MIME_TYPE,
        packageName: ANDROID_PACKAGE_NAME,
        versionName: ANDROID_VERSION_NAME,
        verificationError: check.error,
      });
      return;
    }

    res.json({
      available: false,
      verified: false,
      source: 'none',
      downloadUrl: null,
      fileSizeBytes: null,
      fileSizeFormatted: null,
      mimeType: APK_MIME_TYPE,
      packageName: ANDROID_PACKAGE_NAME,
      versionName: ANDROID_VERSION_NAME,
      verificationError: null,
    });
  });

  // Serve the official verified Android APK with explicit MIME type and Content-Disposition
  app.get('/downloads/gram-seva.apk', (_req: Request, res: Response) => {
    const resolved = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
    if (resolved.startsWith(DOWNLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved);
      if (stat.isFile() && stat.size > 0 && isValidZipApkFile(resolved)) {
        res.sendFile(resolved, {
          headers: {
            'Content-Type': APK_MIME_TYPE,
            'Content-Disposition': `attachment; filename="${APK_FILENAME}"`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-cache',
          },
        });
        return;
      }
    }

    const externalUrl = getValidatedExternalApkUrl();
    if (externalUrl) {
      res.redirect(302, externalUrl);
      return;
    }

    res.status(404).json({
      error: 'Official verified Gram Seva APK file is not available yet.',
    });
  });

  // Mount API routes
  app.use('/api', createApiRouter());

  // Unmatched API endpoints should return 404 JSON instead of SPA HTML fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use('/@vite/client', (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET') {
        next();
        return;
      }
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];

      const chunks: Buffer[] = [];
      const origSetHeader = res.setHeader.bind(res);
      const origEnd = res.end.bind(res);

      res.setHeader = ((name: string, value: number | string | readonly string[]) => {
        const lower = name.toLowerCase();
        if (lower === 'content-length' || lower === 'etag') {
          return res;
        }
        return origSetHeader(name, value);
      }) as typeof res.setHeader;

      res.write = ((chunk: unknown) => {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return true;
      }) as typeof res.write;

      res.end = ((chunk?: unknown, ...rest: unknown[]) => {
        if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const maybeCb = typeof chunk === 'function' ? chunk : rest.find((r) => typeof r === 'function');
        const cb = typeof maybeCb === 'function' ? (maybeCb as () => void) : undefined;
        if (chunks.length === 0) {
          return origEnd(cb);
        }
        const body = Buffer.concat(chunks).toString('utf8');
        const patched = body
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled: WebSocket transport disabled */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* HMR disabled: console forwarding disabled */'
          );
        origSetHeader('Content-Length', Buffer.byteLength(patched, 'utf8'));
        return origEnd(patched, cb);
      }) as typeof res.end;

      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'service-worker.js' ||
            base === 'manifest.json'
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get(['/sw.js', '/service-worker.js'], (_req: Request, res: Response) => {
      const swPath = [path.join(distDir, 'sw.js'), path.join(distDir, 'service-worker.js')].find(
        (candidate) => fs.existsSync(candidate)
      );
      if (!swPath) {
        res.status(404).type('application/javascript').send('// Service worker not built');
        return;
      }
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(swPath);
    });
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  initAdminWebSocketServer(httpServer);

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down Gram Seva server gracefully...`);
    void closeMongoAtlas().finally(() => {
      httpServer.close(() => {
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Gram Seva server listening on http://0.0.0.0:${PORT}`);
    void initMongoAtlas();
    void logFcmStartupStatus();
    void verifyAllOtpProvidersOnStartup();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Gram Seva server:', err);
  process.exit(1);
});
