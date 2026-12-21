import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createApiRouter, UPLOADS_DIR } from './server/routes.ts';
import { verifyAllOtpProvidersOnStartup } from './server/notificationService.ts';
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

function getValidatedExternalApkUrl(): string | null {
  const raw = process.env.ANDROID_APK_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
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

  // Check whether an official Android APK package is hosted or configured
  app.get('/api/app/apk-status', (_req: Request, res: Response) => {
    const localApkPath = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
    if (localApkPath.startsWith(DOWNLOADS_DIR + path.sep) && fs.existsSync(localApkPath)) {
      const stat = fs.statSync(localApkPath);
      if (stat.isFile() && stat.size > 0) {
        res.json({
          available: true,
          source: 'local',
          downloadUrl: '/downloads/gram-seva.apk',
          fileSizeBytes: stat.size,
          mimeType: APK_MIME_TYPE,
          packageName: ANDROID_PACKAGE_NAME,
          versionName: ANDROID_VERSION_NAME,
        });
        return;
      }
    }

    const externalUrl = getValidatedExternalApkUrl();
    if (externalUrl) {
      res.json({
        available: true,
        source: 'external',
        downloadUrl: externalUrl,
        fileSizeBytes: null,
        mimeType: APK_MIME_TYPE,
        packageName: ANDROID_PACKAGE_NAME,
        versionName: ANDROID_VERSION_NAME,
      });
      return;
    }

    res.json({
      available: false,
      source: 'none',
      downloadUrl: null,
      fileSizeBytes: null,
      mimeType: APK_MIME_TYPE,
      packageName: ANDROID_PACKAGE_NAME,
      versionName: ANDROID_VERSION_NAME,
    });
  });

  // Serve the official Android APK with explicit MIME type and Content-Disposition
  app.get('/downloads/gram-seva.apk', (_req: Request, res: Response) => {
    const resolved = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
    if (resolved.startsWith(DOWNLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved);
      if (stat.isFile() && stat.size > 0) {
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
      error: 'Official Gram Seva APK file has not been placed in /downloads yet.',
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
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Gram Seva server listening on http://0.0.0.0:${PORT}`);
    void verifyAllOtpProvidersOnStartup();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Gram Seva server:', err);
  process.exit(1);
});
