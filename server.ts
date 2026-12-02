import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  APK_FILENAME,
  APK_MIME_TYPE,
  getApkMetadata,
  getLocalApkInfo,
  getValidatedExternalApkUrl,
} from './server/apkConfig.ts';
import { getNotificationConfigStatus } from './server/notificationService.ts';
import { createApiRouter, UPLOADS_DIR } from './server/routes.ts';
import { initAdminWebSocketServer } from './server/wsHub.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function sendApkDownload(_req: Request, res: Response): void {
  const localApk = getLocalApkInfo();
  if (localApk) {
    res.setHeader('Content-Type', APK_MIME_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${APK_FILENAME}"`);
    res.setHeader('Content-Length', String(localApk.sizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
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
      'Official Gram Seva APK file has not been uploaded yet. Upload gram-seva.apk in Admin System Configuration, place it in /downloads, or configure ANDROID_APK_URL.',
  });
}

function logStartupEnvironmentSummary(): void {
  const notif = getNotificationConfigStatus();
  const hasServerMapsKey = Boolean(
    process.env.GOOGLE_MAPS_API_KEY?.trim() || process.env.VITE_GOOGLE_MAPS_API_KEY?.trim()
  );
  const hasBrowserMapsKey = Boolean(process.env.VITE_GOOGLE_MAPS_API_KEY?.trim());
  const apkMeta = getApkMetadata();
  const publicUrl = (
    process.env.APP_URL ||
    process.env.BACKEND_URL ||
    process.env.FRONTEND_URL ||
    `http://localhost:${PORT}`
  ).trim();

  console.log(
    `[Gram Seva Startup] mode=${IS_PROD ? 'production' : 'development'} port=${PORT} url=${publicUrl} | mapsServerKey=${hasServerMapsKey} mapsClientKey=${hasBrowserMapsKey} | sms=${notif.smsProvider}(${notif.smsConfigured}) email=${notif.emailProvider}(${notif.emailConfigured}) | apk=${apkMeta.source}(available=${apkMeta.available},v=${apkMeta.version})`
  );
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Allow Geolocation API inside same-origin context and explicitly grant self policy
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
    res.json(getApkMetadata());
  });

  // Serve the official Android APK on both /api/app/download and /downloads/gram-seva.apk
  app.get('/api/app/download', sendApkDownload);
  app.get('/downloads/gram-seva.apk', sendApkDownload);

  // Mount API routes
  app.use('/api', createApiRouter());

  // Global API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  if (!IS_PROD) {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // When HMR is disabled in reverse-proxied dev environments (like port 3000),
    // Vite's default /@vite/client still attempts a WebSocket connection to port 24678.
    // Serve a clean no-WebSocket /@vite/client ESM module implementing CSS & module helpers.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
      if (el.getAttribute('data-vite-dev-id') === id) el.remove();
    });
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  initAdminWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Gram Seva server listening on http://0.0.0.0:${PORT}`);
    logStartupEnvironmentSummary();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Gram Seva server:', err);
  process.exit(1);
});
