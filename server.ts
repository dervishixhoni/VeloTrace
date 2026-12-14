import 'dotenv/config';
import compression from 'compression';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiRouter } from './server/aiAnalysis.ts';
import { driveRouter } from './server/driveAuth.ts';
import { elevationRouter } from './server/elevation.ts';
import { mapsLinksRouter } from './server/mapsLinks.ts';
import { surfaceRouter } from './server/surface.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function createServer() {
  const app = express();
  // Cloud Run terminates TLS; trust X-Forwarded-Proto so req.secure and
  // req.protocol reflect the public https URL.
  app.set('trust proxy', true);
  app.use(compression());
  app.use(express.json({ limit: '128kb' }));

  app.use(elevationRouter);
  app.use(mapsLinksRouter);
  app.use(driveRouter);
  app.use(surfaceRouter);
  app.use(aiRouter);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    // Inject the Maps key at serve time so it only lives in the runtime
    // environment (Secret Manager on Cloud Run), never in the built bundle.
    const mapsKey = process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ?? '';
    const indexHtml = (
      await fs.readFile(path.join(distDir, 'index.html'), 'utf8')
    ).replace(
      '</head>',
      `<script>window.__MAPS_API_KEY__=${JSON.stringify(mapsKey).replace(/</g, '\\u003c')};</script></head>`
    );
    // Vite fingerprints the file names in assets/, so each build gets new URLs.
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        immutable: true,
        maxAge: '30d',
      })
    );
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.type('html').send(indexHtml);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr =
      process.env.DISABLE_HMR === 'true' || Boolean(process.env.APPLET_ID);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr ? { hmr: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
