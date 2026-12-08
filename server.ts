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
const DOWNLOADS_DIR = path.resolve(process.cwd(), 'downloads');
const APK_FILENAME = 'gram-seva.apk';
const APK_MIME_TYPE = 'application/vnd.android.package-archive';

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

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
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
      });
      return;
    }

    res.json({
      available: false,
      source: 'none',
      downloadUrl: null,
      fileSizeBytes: null,
      mimeType: APK_MIME_TYPE,
    });
  });

  // Serve the official Android APK with explicit MIME type and Content-Disposition
  app.get('/downloads/gram-seva.apk', (_req: Request, res: Response) => {
    const resolved = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
    if (!resolved.startsWith(DOWNLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({
        error: 'Official Gram Seva APK file has not been placed in /downloads yet.',
      });
      return;
    }
    res.setHeader('Content-Type', APK_MIME_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${APK_FILENAME}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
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
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'service-worker.js' || base === 'manifest.json') {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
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
