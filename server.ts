import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createApiRouter, UPLOADS_DIR } from './server/routes.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const DOWNLOADS_DIR = path.resolve(process.cwd(), 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

function getValidatedExternalApkUrl(): string | null {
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

function getLocalApkPath(): { filePath: string; sizeBytes: number } | null {
  const resolved = path.resolve(DOWNLOADS_DIR, 'gram-seva.apk');
  if (!resolved.startsWith(DOWNLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size <= 0) {
    return null;
  }
  return { filePath: resolved, sizeBytes: stat.size };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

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
    const localApk = getLocalApkPath();
    if (localApk) {
      res.json({
        available: true,
        source: 'local',
        downloadUrl: '/downloads/gram-seva.apk',
        fileSizeBytes: localApk.sizeBytes,
        mimeType: 'application/vnd.android.package-archive',
      });
      return;
    }

    const externalUrl = getValidatedExternalApkUrl();
    if (externalUrl) {
      res.json({
        available: true,
        source: 'external',
        downloadUrl: externalUrl,
        fileSizeBytes: null,
        mimeType: 'application/vnd.android.package-archive',
      });
      return;
    }

    res.json({
      available: false,
      source: 'none',
      downloadUrl: null,
      fileSizeBytes: null,
      mimeType: 'application/vnd.android.package-archive',
    });
  });

  // Serve the official Android APK with proper MIME type
  app.get('/downloads/gram-seva.apk', (_req: Request, res: Response) => {
    const localApk = getLocalApkPath();
    if (localApk) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="gram-seva.apk"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(localApk.filePath);
      return;
    }

    const externalUrl = getValidatedExternalApkUrl();
    if (externalUrl) {
      res.redirect(302, externalUrl);
      return;
    }

    res.status(404).json({
      error:
        'Official Gram Seva APK file has not been uploaded yet. Place gram-seva.apk in /downloads or configure ANDROID_APK_URL.',
    });
  });

  // Mount API routes
  app.use('/api', createApiRouter());

  // Global API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Gram Seva server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Gram Seva server:', err);
  process.exit(1);
});
