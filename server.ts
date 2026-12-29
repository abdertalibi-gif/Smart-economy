import dotenv from 'dotenv';
dotenv.config({ override: true });
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { apiRouter } from './server/apiRouter';
import { hydrateStoreFromPg } from './server/dataStore';
import { trainAllMlModels } from './server/mlEngine';
import { getPgPool, reconcileStalePgJobs } from './server/realtimeScraping';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();

if (!DATABASE_URL || DATABASE_URL.toLowerCase().startsWith('sqlite')) {
  console.warn('[server] No PostgreSQL DATABASE_URL configured — operating with in-memory data store.');
} else {
  console.log('[server] PostgreSQL DATABASE_URL configured for Neon PostgreSQL persistence.');
}

async function bootstrap(): Promise<void> {
  const pool = getPgPool();
  if (pool) {
    try {
      await reconcileStalePgJobs();
      const hydrated = await hydrateStoreFromPg(pool);
      if (hydrated.products > 0 || hydrated.prices > 0) {
        console.log(
          `[server] Hydrated live store from PostgreSQL: ${hydrated.products} products, ${hydrated.prices} prices, ${hydrated.sellers} sellers, ${hydrated.reviews} reviews, ${hydrated.scrapingJobs} jobs.`
        );
      }
      trainAllMlModels();
    } catch (err) {
      console.warn('[server] Failed to hydrate store from PostgreSQL at startup:', err instanceof Error ? err.message : err);
    }
  }

  const app = express();

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use('/api/v1', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ detail: 'Route API introuvable. Utilisez le préfixe /api/v1.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] Smart E-Commerce Intelligence listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
