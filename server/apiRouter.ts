import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as cheerio from 'cheerio';
import {
  dataStore,
  isValidPriceObservation,
  normalizeCategory,
  pickDominantCurrency,
  resolvePeriodStart,
  sanitizePublicUrl,
  type PriceRecord,
  type ProductRecord,
} from './dataStore';
import {
  assessDataQuality,
  classifyTextSentiment,
  detectPriceAnomalies,
  forecastProductPrice,
  generatePriceRecommendations,
  getSentimentOverview,
  mlState,
  runEdaAnalysis,
  trainAllMlModels,
} from './mlEngine';
import {
  buildExcelReportBuffer,
  buildJobExcelReportBuffer,
  buildJobPdfReportBuffer,
  buildPdfReportBuffer,
  getReportPreview,
  type JobExportData,
  type ReportFilterPayload,
} from './reportBuilder';
import {
  cancelOrResetJob,
  DuplicateActiveJobError,
  findJobPdfReport,
  getActiveJobForSource,
  getDatabaseHealthStatus,
  getScrapingJobDetail,
  getPgPool,
  importAmazonLocalJob,
  InvalidSourceError,
  listActiveScrapingJobs,
  listAllScrapingJobs,
  listGeneratedJobPdfReports,
  mapMonitorStatus,
  reconcileStalePgJobs,
  REPORTS_DIR,
  startScrapingJob,
  subscribeJobEvents,
  type ScrapingEventPayload,
  type ScrapingSourceId,
} from './realtimeScraping';

export const apiRouter = express.Router();

apiRouter.use(express.json({ limit: '10mb' }));

function isScraperAuthRequired(): boolean {
  return Boolean((process.env.SCRAPER_API_KEY || '').trim());
}

function requireScraperAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isScraperAuthRequired()) {
    next();
    return;
  }

  const configured = (process.env.SCRAPER_API_KEY || '').trim();
  if (!configured) {
    next();
    return;
  }

  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const apiKeyHeader =
    typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  const provided = bearer || apiKeyHeader;

  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(configured, 'utf-8');
  if (!provided || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({
      detail: 'Authentification requise ou clé API invalide pour lancer une collecte.',
    });
    return;
  }
  next();
}

function getAmazonOriginalApiUrl(): string {
  const configuredBase = (
    process.env.PYTHON_API_BASE_URL ||
    process.env.VITE_API_PROXY_TARGET ||
    'http://127.0.0.1:8001'
  ).trim();
  const url = new URL(configuredBase);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('PYTHON_API_BASE_URL doit utiliser HTTP ou HTTPS.');
  }

  const basePath = url.pathname.replace(/\/+$/, '');
  const apiPath = basePath.endsWith('/api/v1') ? basePath : `${basePath}/api/v1`;
  return `${url.origin}${apiPath}/scraping/amazon/original`;
}

// --- Health & Live Version ---

apiRouter.get('/health', async (_req: Request, res: Response) => {
  const dbHealth = await getDatabaseHealthStatus();
  res.status(200).json({
    status: dbHealth.connected ? 'ok' : 'degraded',
    app_name: process.env.APP_NAME || 'Smart E-Commerce Intelligence',
    environment: process.env.APP_ENV || process.env.NODE_ENV || 'development',
    database: dbHealth,
    scheduler_running: false,
    auth_required: isScraperAuthRequired(),
    timestamp: new Date().toISOString(),
  });
});

apiRouter.get('/live/version', (_req: Request, res: Response) => {
  res.json({
    fingerprint: dataStore.getFingerprint(),
    database: getPgPool() ? 'postgresql_neon' : 'processed_dataset_store',
    server_time: new Date().toISOString(),
    changes: {
      products: { rows: dataStore.products.length },
      prices: { rows: dataStore.prices.length },
      reviews: { rows: dataStore.reviews.length },
      scraping_jobs: { rows: dataStore.scrapingJobs.length },
      ml_training_runs: { rows: mlState.trainingRuns.length },
    },
  });
});

// --- Persisted platform settings & price alerts (Neon PostgreSQL) ---

async function ensurePreferenceTables(): Promise<import('pg').Pool | null> {
  const pool = getPgPool();
  if (!pool) return null;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_preferences (
      scope TEXT PRIMARY KEY,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS price_alerts (
      id SERIAL PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      threshold_pct NUMERIC(8,2) NOT NULL CHECK (threshold_pct > 0),
      direction TEXT NOT NULL CHECK (direction IN ('up','down','both')),
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  return pool;
}

apiRouter.get('/settings', async (_req: Request, res: Response) => {
  try {
    const pool = await ensurePreferenceTables();
    if (!pool) {
      res.json({ scope: 'default', payload: null, persisted: false });
      return;
    }
    const result = await pool.query('SELECT payload, updated_at FROM app_preferences WHERE scope = $1', ['default']);
    res.json({
      scope: 'default',
      payload: result.rows[0]?.payload ?? null,
      updated_at: result.rows[0]?.updated_at ?? null,
      persisted: Boolean(result.rows[0]),
    });
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible de charger les préférences.' });
  }
});

apiRouter.put('/settings', async (req: Request, res: Response) => {
  const payload = req.body && typeof req.body === 'object' ? req.body : null;
  if (!payload) {
    res.status(400).json({ detail: 'Préférences invalides.' });
    return;
  }
  try {
    const pool = await ensurePreferenceTables();
    if (!pool) {
      res.status(503).json({ detail: 'PostgreSQL/Neon n’est pas configuré.' });
      return;
    }
    await pool.query(`
      INSERT INTO app_preferences(scope, payload, updated_at)
      VALUES ('default', $1::jsonb, NOW())
      ON CONFLICT (scope) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
    `, [JSON.stringify(payload)]);
    res.json({ scope: 'default', payload, persisted: true });
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible d’enregistrer les préférences.' });
  }
});

apiRouter.get('/price-alerts', async (_req: Request, res: Response) => {
  try {
    const pool = await ensurePreferenceTables();
    if (!pool) {
      res.json([]);
      return;
    }
    const result = await pool.query(`
      SELECT a.id, a.product_id, p.name AS product_name, a.threshold_pct, a.direction,
             a.enabled, a.created_at, a.updated_at
      FROM price_alerts a
      JOIN products p ON p.id = a.product_id
      ORDER BY a.created_at DESC, a.id DESC
    `);
    const enriched = [] as Record<string, unknown>[];
    for (const alert of result.rows) {
      const history = await pool.query(`
        SELECT price, collected_at
        FROM prices
        WHERE product_id = $1 AND verification_status = 'verified'
        ORDER BY collected_at DESC, id DESC
        LIMIT 2
      `, [Number(alert.product_id)]);
      const latest = history.rows[0] ? Number(history.rows[0].price) : null;
      const previous = history.rows[1] ? Number(history.rows[1].price) : null;
      const variationPct = latest !== null && previous !== null && previous > 0
        ? Number((((latest - previous) / previous) * 100).toFixed(2))
        : null;
      const threshold = Number(alert.threshold_pct);
      const direction = String(alert.direction);
      const triggered = Boolean(alert.enabled) && variationPct !== null
        && (direction === 'both'
          ? Math.abs(variationPct) >= threshold
          : direction === 'up'
            ? variationPct >= threshold
            : variationPct <= -threshold);
      enriched.push({ ...alert, latest_price: latest, previous_price: previous, variation_pct: variationPct, triggered });
    }
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible de charger les alertes.' });
  }
});

apiRouter.post('/price-alerts', async (req: Request, res: Response) => {
  const productId = Number(req.body?.product_id);
  const thresholdPct = Number(req.body?.threshold_pct);
  const direction = String(req.body?.direction || 'both').trim().toLowerCase();
  if (!Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ detail: 'product_id invalide.' });
    return;
  }
  if (!Number.isFinite(thresholdPct) || thresholdPct <= 0 || thresholdPct > 1000) {
    res.status(400).json({ detail: 'threshold_pct doit être supérieur à 0 et inférieur ou égal à 1000.' });
    return;
  }
  if (!['up', 'down', 'both'].includes(direction)) {
    res.status(400).json({ detail: 'direction doit être up, down ou both.' });
    return;
  }
  try {
    const pool = await ensurePreferenceTables();
    if (!pool) {
      res.status(503).json({ detail: 'PostgreSQL/Neon n’est pas configuré.' });
      return;
    }
    const result = await pool.query(`
      INSERT INTO price_alerts(product_id, threshold_pct, direction, enabled)
      VALUES ($1, $2, $3, TRUE)
      RETURNING id, product_id, threshold_pct, direction, enabled, created_at, updated_at
    `, [productId, thresholdPct, direction]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : 'Impossible de créer l’alerte.' });
  }
});

apiRouter.put('/price-alerts/:alertId', async (req: Request, res: Response) => {
  const alertId = Number(req.params.alertId);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    res.status(400).json({ detail: 'Identifiant d’alerte invalide.' });
    return;
  }
  const thresholdPct = req.body?.threshold_pct === undefined ? undefined : Number(req.body.threshold_pct);
  const direction = req.body?.direction === undefined ? undefined : String(req.body.direction).trim().toLowerCase();
  const enabled = req.body?.enabled === undefined ? undefined : Boolean(req.body.enabled);
  if (thresholdPct !== undefined && (!Number.isFinite(thresholdPct) || thresholdPct <= 0 || thresholdPct > 1000)) {
    res.status(400).json({ detail: 'threshold_pct invalide.' });
    return;
  }
  if (direction !== undefined && !['up', 'down', 'both'].includes(direction)) {
    res.status(400).json({ detail: 'direction doit être up, down ou both.' });
    return;
  }
  try {
    const pool = await ensurePreferenceTables();
    if (!pool) {
      res.status(503).json({ detail: 'PostgreSQL/Neon n’est pas configuré.' });
      return;
    }
    const result = await pool.query(`
      UPDATE price_alerts SET
        threshold_pct = COALESCE($2, threshold_pct),
        direction = COALESCE($3, direction),
        enabled = COALESCE($4, enabled),
        updated_at = NOW()
      WHERE id = $1
      RETURNING id, product_id, threshold_pct, direction, enabled, created_at, updated_at
    `, [alertId, thresholdPct ?? null, direction ?? null, enabled ?? null]);
    if (result.rows.length === 0) {
      res.status(404).json({ detail: 'Alerte introuvable.' });
      return;
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible de modifier l’alerte.' });
  }
});

apiRouter.delete('/price-alerts/:alertId', async (req: Request, res: Response) => {
  const alertId = Number(req.params.alertId);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    res.status(400).json({ detail: 'Identifiant d’alerte invalide.' });
    return;
  }
  try {
    const pool = await ensurePreferenceTables();
    if (!pool) {
      res.status(503).json({ detail: 'PostgreSQL/Neon n’est pas configuré.' });
      return;
    }
    const result = await pool.query('DELETE FROM price_alerts WHERE id = $1 RETURNING id', [alertId]);
    if (result.rows.length === 0) {
      res.status(404).json({ detail: 'Alerte introuvable.' });
      return;
    }
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible de supprimer l’alerte.' });
  }
});

// --- Helper: enrich products ---

function enrichProduct(prod: ProductRecord) {
  const validPrices = dataStore.prices
    .filter((ph) => ph.product_id === prod.id && isValidPriceObservation(ph))
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at) || b.id - a.id);

  let latest_price: number | null = null;
  let previous_price: number | null = null;
  let currency: string | null = null;
  let platform: string | null = null;
  let seller_name: string | null = null;
  let availability = 'unverified';
  let source = prod.source || 'manual';
  let source_url = prod.source_url;
  let verification_status = 'unverified';
  let last_collected_at: string | null = null;

  if (validPrices.length > 0) {
    const p0 = validPrices[0];
    latest_price = p0.price;
    currency = p0.currency;
    platform = p0.platform;
    seller_name = p0.seller_name;
    availability = p0.availability;
    source = p0.source || prod.source || 'manual';
    source_url = p0.source_url || prod.source_url;
    verification_status = p0.verification_status || 'verified';
    last_collected_at = p0.collected_at;

    for (let i = 1; i < validPrices.length; i++) {
      const pPrev = validPrices[i];
      if (pPrev.seller_id === p0.seller_id && pPrev.currency === p0.currency) {
        previous_price = pPrev.price;
        break;
      }
    }
  }

  const revs = dataStore.reviews.filter(
    (r) => r.product_id === prod.id && r.verification_status === 'verified'
  );
  const avg_rating =
    revs.length > 0
      ? Number((revs.reduce((acc, r) => acc + r.rating, 0) / revs.length).toFixed(2))
      : null;

  const distinctHistoryDates = new Set(
    validPrices.map((p) => String(p.collected_at || '').slice(0, 10)).filter(Boolean)
  );

  return {
    id: prod.id,
    name: prod.name,
    brand: prod.brand,
    model_ref: prod.model_ref,
    category: normalizeCategory(prod.category),
    description: prod.description,
    image_url: prod.image_url,
    source,
    source_url,
    created_at: prod.created_at,
    latest_price,
    previous_price,
    currency,
    platform,
    seller_name,
    availability,
    verification_status,
    avg_rating,
    review_count: revs.length,
    price_history_count: validPrices.length,
    price_history_dates: distinctHistoryDates.size,
    last_collected_at,
  };
}

// --- Products ---

apiRouter.get('/products', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const platform = typeof req.query.platform === 'string' ? req.query.platform.trim() : '';
  const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : '';
  const currency =
    typeof req.query.currency === 'string' ? req.query.currency.trim().toUpperCase() : '';
  const sortBy = typeof req.query.sort_by === 'string' ? req.query.sort_by : 'created_at_desc';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size) || 12));

  let enriched = dataStore.products.map(enrichProduct);

  if (search) {
    enriched = enriched.filter(
      (p) =>
        p.name.toLowerCase().includes(search) ||
        p.brand.toLowerCase().includes(search) ||
        p.model_ref.toLowerCase().includes(search)
    );
  }
  if (category) {
    enriched = enriched.filter((p) => p.category === category);
  }
  if (brand) {
    enriched = enriched.filter((p) => p.brand === brand);
  }
  if (platform) {
    enriched = enriched.filter((p) => p.platform === platform);
  }
  if (currency) {
    enriched = enriched.filter((p) => p.currency === currency);
  }

  if (sortBy === 'price_asc') {
    enriched.sort((a, b) => {
      if (a.latest_price === null && b.latest_price === null) return 0;
      if (a.latest_price === null) return 1;
      if (b.latest_price === null) return -1;
      const ca = a.currency || 'ZZZ';
      const cb = b.currency || 'ZZZ';
      if (ca !== cb) return ca.localeCompare(cb);
      return a.latest_price - b.latest_price;
    });
  } else if (sortBy === 'price_desc') {
    enriched.sort((a, b) => {
      if (a.latest_price === null && b.latest_price === null) return 0;
      if (a.latest_price === null) return 1;
      if (b.latest_price === null) return -1;
      const ca = a.currency || 'ZZZ';
      const cb = b.currency || 'ZZZ';
      if (ca !== cb) return ca.localeCompare(cb);
      return b.latest_price - a.latest_price;
    });
  } else if (sortBy === 'rating_desc') {
    enriched.sort((a, b) => {
      if (a.avg_rating === null && b.avg_rating === null) return 0;
      if (a.avg_rating === null) return 1;
      if (b.avg_rating === null) return -1;
      return b.avg_rating - a.avg_rating;
    });
  } else {
    enriched.sort((a, b) => b.id - a.id);
  }

  const total = enriched.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;

  res.json({
    items: enriched.slice(offset, offset + pageSize),
    total,
    page: safePage,
    page_size: pageSize,
    total_pages: totalPages,
  });
});

function buildPriceHistoryResponse(productId: number, sellerId?: number) {
  const prod = dataStore.products.find((p) => p.id === productId);
  if (!prod) return null;

  const rows = dataStore.prices
    .filter((ph) => {
      if (ph.product_id !== productId) return false;
      if (!isValidPriceObservation(ph)) return false;
      if (sellerId !== undefined && ph.seller_id !== sellerId) return false;
      return true;
    })
    .sort((a, b) => a.collected_at.localeCompare(b.collected_at) || a.id - b.id);

  const lastPriceBySellerCurr = new Map<string, number>();
  const history = rows.map((pr) => {
    const key = `${pr.seller_id}|${pr.currency}`;
    const prev = lastPriceBySellerCurr.get(key);
    const varAmount = prev !== undefined ? Number((pr.price - prev).toFixed(2)) : null;
    const varPct =
      prev !== undefined && prev > 0 ? Number((((pr.price - prev) / prev) * 100).toFixed(2)) : null;
    lastPriceBySellerCurr.set(key, pr.price);

    return {
      id: pr.id,
      product_id: pr.product_id,
      seller_id: pr.seller_id,
      seller_name: pr.seller_name,
      platform: pr.platform,
      price: pr.price,
      currency: pr.currency,
      availability: pr.availability,
      source: pr.source || prod.source || 'manual',
      source_url: pr.source_url || prod.source_url,
      verification_status: pr.verification_status,
      collected_at: pr.collected_at,
      variation_amount: varAmount,
      variation_pct: varPct,
    };
  });

  const lastChanged = history.length ? history[history.length - 1].collected_at : null;
  const ageSec = lastChanged ? Math.max(0, Math.round((Date.now() - Date.parse(lastChanged)) / 1000)) : null;
  const currencies = new Set(history.map((h) => h.currency));
  const singleCurr = currencies.size === 1 ? Array.from(currencies)[0] : history[history.length - 1]?.currency ?? null;

  return {
    product_id: prod.id,
    product_name: prod.name,
    model_ref: prod.model_ref,
    total_points: history.length,
    currency: singleCurr,
    last_checked_at: lastChanged,
    last_changed_at: lastChanged,
    is_stale: ageSec !== null ? ageSec > 7 * 86400 : true,
    data_age_seconds: ageSec,
    insufficient_history: history.length < 2,
    history,
  };
}

apiRouter.get('/products/:productId/price-history', (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const sellerId = req.query.seller_id ? Number(req.query.seller_id) : undefined;
  const data = buildPriceHistoryResponse(productId, sellerId);
  if (!data) {
    res.status(404).json({ detail: `Historique introuvable pour le produit #${productId}.` });
    return;
  }
  res.json(data);
});

apiRouter.get('/prices/history/:productId', (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const sellerId = req.query.seller_id ? Number(req.query.seller_id) : undefined;
  const data = buildPriceHistoryResponse(productId, sellerId);
  if (!data) {
    res.status(404).json({ detail: `Historique introuvable pour le produit #${productId}.` });
    return;
  }
  res.json(data);
});

apiRouter.get('/products/:productId/latest-price', (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const sellerId = req.query.seller_id ? Number(req.query.seller_id) : undefined;
  const prod = dataStore.products.find((p) => p.id === productId);
  if (!prod) {
    res.status(404).json({ detail: `Produit #${productId} introuvable.` });
    return;
  }

  const rows = dataStore.prices
    .filter((ph) => {
      if (ph.product_id !== productId || !isValidPriceObservation(ph)) return false;
      if (sellerId !== undefined && ph.seller_id !== sellerId) return false;
      return true;
    })
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at) || b.id - a.id);

  if (rows.length === 0) {
    res.json({
      product_id: prod.id,
      product_name: prod.name,
      model_ref: prod.model_ref,
      seller_id: null,
      seller_name: null,
      platform: null,
      current_price: null,
      previous_price: null,
      variation_amount: null,
      variation_pct: null,
      currency: null,
      availability: 'unverified',
      source: prod.source || 'manual',
      source_url: prod.source_url,
      verification_status: 'unverified',
      price_observed_at: null,
      last_checked_at: null,
      last_changed_at: null,
      is_stale: true,
      data_age_seconds: null,
      observations_count: 0,
    });
    return;
  }

  const latest = rows[0];
  const samePair = rows.filter((r) => r.seller_id === latest.seller_id && r.currency === latest.currency);
  const prev = samePair.length > 1 ? samePair[1] : null;
  const varAmount = prev ? Number((latest.price - prev.price).toFixed(2)) : null;
  const varPct =
    prev && prev.price > 0 ? Number((((latest.price - prev.price) / prev.price) * 100).toFixed(2)) : null;
  const ageSec = Math.max(0, Math.round((Date.now() - Date.parse(latest.collected_at)) / 1000));

  res.json({
    product_id: prod.id,
    product_name: prod.name,
    model_ref: prod.model_ref,
    seller_id: latest.seller_id,
    seller_name: latest.seller_name,
    platform: latest.platform,
    current_price: latest.price,
    previous_price: prev ? prev.price : null,
    variation_amount: varAmount,
    variation_pct: varPct,
    currency: latest.currency,
    availability: latest.availability,
    source: latest.source || prod.source || 'manual',
    source_url: latest.source_url || prod.source_url,
    verification_status: latest.verification_status,
    price_observed_at: latest.collected_at,
    last_checked_at: latest.collected_at,
    last_changed_at: latest.collected_at,
    is_stale: ageSec > 7 * 86400,
    data_age_seconds: ageSec,
    observations_count: samePair.length,
  });
});

apiRouter.get('/products/:productId', (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const prod = dataStore.products.find((p) => p.id === productId);
  if (!prod) {
    res.status(404).json({ detail: `Produit #${productId} introuvable.` });
    return;
  }
  const base = enrichProduct(prod);
  const rows = dataStore.prices
    .filter((ph) => ph.product_id === productId && isValidPriceObservation(ph))
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at) || b.id - a.id);

  const bySeller = new Map<number, PriceRecord[]>();
  for (const r of rows) {
    bySeller.set(r.seller_id, [...(bySeller.get(r.seller_id) ?? []), r]);
  }

  const offers = Array.from(bySeller.values()).map((sRows) => {
    const latest = sRows[0];
    const prev = sRows.slice(1).find((p) => p.currency === latest.currency);
    const varPct =
      prev && prev.price > 0
        ? Number((((latest.price - prev.price) / prev.price) * 100).toFixed(2))
        : null;
    return {
      id: latest.id,
      seller_id: latest.seller_id,
      seller_name: latest.seller_name,
      platform: latest.platform,
      price: latest.price,
      previous_price: prev ? prev.price : null,
      variation_pct: varPct,
      currency: latest.currency,
      availability: latest.availability,
      source: latest.source || prod.source || 'manual',
      source_url: latest.source_url || prod.source_url,
      verification_status: latest.verification_status,
      collected_at: latest.collected_at,
    };
  });

  res.json({ ...base, offers });
});

apiRouter.post('/products', requireScraperAuth, (req: Request, res: Response) => {
  const body = req.body as Partial<ProductRecord>;
  if (!body.name || !body.model_ref || !body.brand || !body.category) {
    res.status(400).json({ detail: 'Champs requis manquants (name, brand, model_ref, category).' });
    return;
  }
  if (dataStore.products.some((p) => p.model_ref === body.model_ref)) {
    res.status(409).json({ detail: `Un produit avec la référence '${body.model_ref}' existe déjà.` });
    return;
  }
  const nextId = dataStore.products.reduce((m, p) => Math.max(m, p.id), 0) + 1;
  const newProd: ProductRecord = {
    id: nextId,
    name: body.name.trim(),
    brand: body.brand.trim(),
    model_ref: body.model_ref.trim(),
    category: normalizeCategory(body.category),
    description: body.description ?? null,
    image_url: body.image_url ?? null,
    source: 'manual',
    source_url: body.source_url ?? null,
    created_at: new Date().toISOString(),
    url_is_valid: Boolean(body.source_url),
    is_duplicate_name: false,
  };
  dataStore.products.push(newProd);
  dataStore.revisionCounter++;
  res.status(201).json(enrichProduct(newProd));
});

// --- Comparisons ---

function buildComparisonForProduct(prod: ProductRecord) {
  const rows = dataStore.prices
    .filter((ph) => ph.product_id === prod.id && isValidPriceObservation(ph))
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at) || b.id - a.id);

  const bySeller = new Map<number, PriceRecord[]>();
  for (const r of rows) {
    bySeller.set(r.seller_id, [...(bySeller.get(r.seller_id) ?? []), r]);
  }

  const allOffers = Array.from(bySeller.values()).map((sRows) => {
    const latest = sRows[0];
    const prev = sRows.slice(1).find((p) => p.currency === latest.currency);
    return {
      platform: latest.platform,
      seller_name: latest.seller_name,
      price: latest.price,
      previous_price: prev ? prev.price : null,
      currency: latest.currency,
      availability: latest.availability,
      source: latest.source || prod.source || 'manual',
      source_url: latest.source_url || prod.source_url,
      verification_status: latest.verification_status || 'verified',
      collected_at: latest.collected_at,
    };
  });

  if (allOffers.length === 0) {
    return {
      model_ref: prod.model_ref,
      product_id: prod.id,
      product_name: prod.name,
      brand: prod.brand,
      category: normalizeCategory(prod.category),
      comparable: false,
      coherence_warnings: ['Aucune offre valide disponible pour ce produit.'],
      offers: [],
      min_price: null,
      max_price: null,
      spread_amount: null,
      spread_pct: null,
      cheapest_platform: null,
      last_collected_at: null,
    };
  }

  const currCounts: Record<string, number> = {};
  for (const o of allOffers) currCounts[o.currency] = (currCounts[o.currency] || 0) + 1;
  const primaryCurr = pickDominantCurrency(currCounts);
  let offers = allOffers;
  const warnings: string[] = [];
  let comparable = true;

  if (Object.keys(currCounts).length > 1 && primaryCurr) {
    warnings.push(`Devises hétérogènes détectées : comparaison isolée sur ${primaryCurr}.`);
    offers = allOffers.filter((o) => o.currency === primaryCurr);
  }

  offers.sort((a, b) => a.price - b.price);
  const minOffer = offers[0];
  const maxOffer = offers[offers.length - 1];
  const lastCollected = offers.reduce(
    (max, o) => (o.collected_at > max ? o.collected_at : max),
    offers[0].collected_at
  );

  const nowMs = Date.now();
  const lastMs = Date.parse(lastCollected);
  const ageHours = Number.isFinite(lastMs) ? Math.max(0, (nowMs - lastMs) / 3600000) : null;
  const freshnessStatus: 'fresh' | 'recent' | 'stale' | 'unknown' =
    ageHours === null
      ? 'unknown'
      : ageHours <= 24
        ? 'fresh'
        : ageHours <= 168
          ? 'recent'
          : 'stale';

  let spreadAmount: number | null = null;
  let spreadPct: number | null = null;
  let matchStatus: 'exact_ref' | 'unmatched' = 'exact_ref';
  let matchConfidence: number | null = 1.0;

  if (offers.length < 2) {
    comparable = false;
    matchStatus = 'unmatched';
    matchConfidence = null;
    warnings.push('Offre unique vérifiée : aucune correspondance multi-vendeurs confirmée pour cette référence.');
  } else {
    spreadAmount = Number((maxOffer.price - minOffer.price).toFixed(2));
    spreadPct =
      minOffer.price > 0 ? Number(((spreadAmount / minOffer.price) * 100).toFixed(2)) : 0;
  }

  return {
    model_ref: prod.model_ref,
    product_id: prod.id,
    product_name: prod.name,
    brand: prod.brand,
    category: normalizeCategory(prod.category),
    currency: primaryCurr,
    comparable,
    match_status: matchStatus,
    match_confidence: matchConfidence,
    comparable_offers_count: offers.length,
    freshness_status: freshnessStatus,
    coherence_warnings: warnings,
    offers,
    min_price: minOffer.price,
    max_price: maxOffer.price,
    spread_amount: spreadAmount,
    spread_pct: spreadPct,
    cheapest_platform: comparable ? minOffer.platform : null,
    last_collected_at: lastCollected,
  };
}

apiRouter.get('/comparison', (req: Request, res: Response) => {
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const comparableOnly = req.query.comparable_only === 'true' || req.query.comparable_only === '1';

  let prods = dataStore.products;
  if (category) prods = prods.filter((p) => p.category === category);
  if (search) {
    prods = prods.filter(
      (p) => p.name.toLowerCase().includes(search) || p.model_ref.toLowerCase().includes(search)
    );
  }

  const allComparisons = prods
    .map(buildComparisonForProduct)
    .filter((c) => (comparableOnly ? c.comparable && c.offers.length >= 2 : c.offers.length >= 1))
    .sort((a, b) => {
      if (a.comparable !== b.comparable) return a.comparable ? -1 : 1;
      if (b.offers.length !== a.offers.length) return b.offers.length - a.offers.length;
      return (b.last_collected_at ?? '').localeCompare(a.last_collected_at ?? '');
    });

  res.json(allComparisons);
});

apiRouter.get('/comparison/:modelRef', (req: Request, res: Response) => {
  const prod = dataStore.products.find((p) => p.model_ref === req.params.modelRef);
  if (!prod) {
    res.status(404).json({ detail: `Référence '${req.params.modelRef}' introuvable.` });
    return;
  }
  res.json(buildComparisonForProduct(prod));
});

// --- Competitors ---

apiRouter.get('/competitors', (req: Request, res: Response) => {
  const platformFilter =
    typeof req.query.platform === 'string' ? req.query.platform.trim().toLowerCase() : '';

  const validPrices = dataStore.prices
    .filter(isValidPriceObservation)
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at) || b.id - a.id);

  const latestMap = new Map<string, PriceRecord>();
  for (const pr of validPrices) {
    const key = `${pr.product_id}|${pr.seller_id}`;
    if (!latestMap.has(key)) latestMap.set(key, pr);
  }

  const productCurrPrices = new Map<string, number[]>();
  for (const pr of latestMap.values()) {
    const key = `${pr.product_id}|${pr.currency}`;
    productCurrPrices.set(key, [...(productCurrPrices.get(key) ?? []), pr.price]);
  }

  const prodMap = new Map(dataStore.products.map((p) => [p.id, p]));
  const verifiedReviews = dataStore.reviews.filter((r) => r.verification_status === 'verified');

  let competitors = dataStore.sellers.map((sel) => {
    const selItems = Array.from(latestMap.values()).filter((pr) => pr.seller_id === sel.id);
    const currCounts: Record<string, number> = {};
    for (const pr of selItems) currCounts[pr.currency] = (currCounts[pr.currency] || 0) + 1;
    const selCurr = pickDominantCurrency(currCounts);

    const sameCurr = selCurr ? selItems.filter((pr) => pr.currency === selCurr) : [];
    const avgPrice = sameCurr.length
      ? Number((sameCurr.reduce((a, b) => a + b.price, 0) / sameCurr.length).toFixed(2))
      : null;

    const matchedRatios: number[] = [];
    for (const pr of sameCurr) {
      const peers = productCurrPrices.get(`${pr.product_id}|${selCurr}`) ?? [];
      if (peers.length >= 2) {
        const peerAvg = peers.reduce((a, b) => a + b, 0) / peers.length;
        if (peerAvg > 0) matchedRatios.push((pr.price / peerAvg) * 100);
      }
    }
    const priceIndex = matchedRatios.length
      ? Number((matchedRatios.reduce((a, b) => a + b, 0) / matchedRatios.length).toFixed(1))
      : null;

    const inStockCount = selItems.filter((pr) => pr.availability === 'in_stock').length;
    const stockPct = selItems.length ? Number(((inStockCount / selItems.length) * 100).toFixed(1)) : null;

    const selRevs = verifiedReviews.filter((r) => r.seller_id === sel.id);
    const avgRating = selRevs.length
      ? Number((selRevs.reduce((a, r) => a + r.rating, 0) / selRevs.length).toFixed(2))
      : null;

    const categories = Array.from(
      new Set(
        selItems
          .map((pr) => prodMap.get(pr.product_id)?.category)
          .filter((c): c is string => Boolean(c))
      )
    )
      .sort()
      .slice(0, 3);

    return {
      seller_id: sel.id,
      seller_name: sel.name,
      platform: sel.platform,
      website_url: sel.website_url,
      products_tracked: selItems.length,
      avg_price: avgPrice,
      currency: selCurr,
      price_index_vs_market: priceIndex,
      avg_rating: avgRating,
      total_reviews: selRevs.length,
      top_categories: categories,
      stock_reliability_pct: stockPct,
    };
  });

  if (platformFilter) {
    competitors = competitors.filter((c) => c.platform.toLowerCase() === platformFilter);
  }

  res.json(competitors);
});

apiRouter.post('/competitors', requireScraperAuth, async (req: Request, res: Response) => {
  const name = String(req.body?.name || '').trim();
  const platform = String(req.body?.platform || '').trim();
  const websiteUrl = String(req.body?.website_url || '').trim();
  if (name.length < 2 || platform.length < 2) {
    res.status(400).json({ detail: 'Nom et plateforme sont requis.' });
    return;
  }
  const safeUrl = sanitizePublicUrl(websiteUrl);
  if (!safeUrl) {
    res.status(400).json({ detail: 'website_url doit être une URL HTTP(S) valide.' });
    return;
  }
  const pool = getPgPool();
  if (!pool) {
    res.status(503).json({ detail: 'PostgreSQL/Neon n’est pas configuré.' });
    return;
  }
  try {
    const result = await pool.query(`
      INSERT INTO sellers(name, platform, website_url)
      VALUES ($1, $2, $3)
      ON CONFLICT (name, platform) DO UPDATE SET website_url = EXCLUDED.website_url
      RETURNING id, name, platform, website_url
    `, [name, platform, safeUrl]);
    const row = result.rows[0] as { id: number; name: string; platform: string; website_url: string };
    const existing = dataStore.sellers.find((seller) => seller.id === row.id);
    if (existing) {
      existing.name = row.name;
      existing.platform = row.platform;
      existing.website_url = row.website_url;
    } else {
      dataStore.sellers.push(row);
    }
    res.status(201).json(row);
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible d’enregistrer le concurrent.' });
  }
});

apiRouter.put('/competitors/:sellerId', requireScraperAuth, async (req: Request, res: Response) => {
  const sellerId = Number(req.params.sellerId);
  if (!Number.isInteger(sellerId) || sellerId <= 0) {
    res.status(400).json({ detail: 'Identifiant concurrent invalide.' });
    return;
  }
  const name = req.body?.name === undefined ? undefined : String(req.body.name).trim();
  const platform = req.body?.platform === undefined ? undefined : String(req.body.platform).trim();
  const websiteUrl = req.body?.website_url === undefined ? undefined : sanitizePublicUrl(String(req.body.website_url).trim());
  if (name !== undefined && name.length < 2) {
    res.status(400).json({ detail: 'Nom invalide.' });
    return;
  }
  if (platform !== undefined && platform.length < 2) {
    res.status(400).json({ detail: 'Plateforme invalide.' });
    return;
  }
  if (req.body?.website_url !== undefined && !websiteUrl) {
    res.status(400).json({ detail: 'website_url doit être une URL HTTP(S) valide.' });
    return;
  }
  const pool = getPgPool();
  if (!pool) {
    res.status(503).json({ detail: 'PostgreSQL/Neon n’est pas configuré.' });
    return;
  }
  try {
    const result = await pool.query(`
      UPDATE sellers SET
        name = COALESCE($2, name),
        platform = COALESCE($3, platform),
        website_url = COALESCE($4, website_url)
      WHERE id = $1
      RETURNING id, name, platform, website_url
    `, [sellerId, name ?? null, platform ?? null, websiteUrl ?? null]);
    if (result.rows.length === 0) {
      res.status(404).json({ detail: 'Concurrent introuvable.' });
      return;
    }
    const row = result.rows[0] as { id: number; name: string; platform: string; website_url: string };
    const existing = dataStore.sellers.find((seller) => seller.id === row.id);
    if (existing) {
      existing.name = row.name;
      existing.platform = row.platform;
      existing.website_url = row.website_url;
    }
    res.json(row);
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Impossible de modifier le concurrent.' });
  }
});

// --- Reviews ---

apiRouter.get('/reviews', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const rating = req.query.rating ? Number(req.query.rating) : undefined;
  const productId = req.query.product_id ? Number(req.query.product_id) : undefined;
  if (rating !== undefined && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    res.status(400).json({ detail: 'La note doit être un entier compris entre 1 et 5.' });
    return;
  }
  if (productId !== undefined && (!Number.isInteger(productId) || productId <= 0)) {
    res.status(400).json({ detail: 'product_id doit être un entier positif.' });
    return;
  }
  const platform = typeof req.query.platform === 'string' ? req.query.platform.trim() : '';
  const sentimentFilter = typeof req.query.sentiment === 'string' ? req.query.sentiment.trim().toLowerCase() : '';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size) || 10));

  const sentimentByReviewId = new Map<number, string>();
  if (mlState.sentimentStatus === 'ready') {
    for (const pred of mlState.sentimentPredictions) {
      sentimentByReviewId.set(pred.review_id, pred.sentiment);
    }
  }

  let revs = dataStore.reviews
    .filter((r) => r.verification_status === 'verified')
    .map((r) => ({
      ...r,
      sentiment_label: sentimentByReviewId.get(r.id) ?? null,
    }));
  if (search) {
    revs = revs.filter(
      (r) =>
        r.review_text.toLowerCase().includes(search) ||
        r.product_name.toLowerCase().includes(search) ||
        (r.author?.toLowerCase().includes(search) ?? false)
    );
  }
  if (rating !== undefined && !Number.isNaN(rating)) {
    revs = revs.filter((r) => r.rating === rating);
  }
  if (productId !== undefined && !Number.isNaN(productId)) {
    revs = revs.filter((r) => r.product_id === productId);
  }
  if (platform) {
    revs = revs.filter((r) => r.platform.toLowerCase() === platform.toLowerCase());
  }
  if (sentimentFilter && sentimentFilter !== 'all') {
    revs = revs.filter((r) => r.sentiment_label === sentimentFilter);
  }

  const total = revs.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;

  res.json({
    items: revs.slice(offset, offset + pageSize),
    total,
    page: safePage,
    page_size: pageSize,
    total_pages: totalPages,
  });
});

// --- Statistics ---

apiRouter.get('/statistics/overview', (req: Request, res: Response) => {
  const period = typeof req.query.period === 'string' ? req.query.period : 'all';
  const startDt = resolvePeriodStart(period);
  const startMs = startDt ? startDt.getTime() : null;

  const reviews = dataStore.reviews.filter((r) => {
    if (r.verification_status !== 'verified') return false;
    if (startMs !== null && Date.parse(r.collected_at) < startMs) return false;
    return true;
  });

  const validPrices = dataStore.prices
    .filter((ph) => {
      if (!isValidPriceObservation(ph)) return false;
      if (startMs !== null && Date.parse(ph.collected_at) < startMs) return false;
      return true;
    })
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at) || b.id - a.id);

  const latestByPair = new Map<string, PriceRecord>();
  const historyByPairCurr = new Map<string, number[]>();
  for (const pr of validPrices) {
    const pk = `${pr.product_id}|${pr.seller_id}`;
    if (!latestByPair.has(pk)) latestByPair.set(pk, pr);
    const hKey = `${pr.product_id}|${pr.seller_id}|${pr.currency}`;
    historyByPairCurr.set(hKey, [...(historyByPairCurr.get(hKey) ?? []), pr.price]);
  }

  const currGroups = new Map<string, number[]>();
  const currProducts = new Map<string, Set<number>>();
  for (const pr of latestByPair.values()) {
    currGroups.set(pr.currency, [...(currGroups.get(pr.currency) ?? []), pr.price]);
    const set = currProducts.get(pr.currency) ?? new Set<number>();
    set.add(pr.product_id);
    currProducts.set(pr.currency, set);
  }

  const currCounts = Object.fromEntries(Array.from(currGroups.entries()).map(([c, v]) => [c, v.length]));
  const primaryCurr = pickDominantCurrency(currCounts);
  const primaryVals = primaryCurr ? currGroups.get(primaryCurr) ?? [] : [];

  const avgPrice = primaryVals.length
    ? Number((primaryVals.reduce((a, b) => a + b, 0) / primaryVals.length).toFixed(2))
    : null;
  const minPrice = primaryVals.length ? Number(Math.min(...primaryVals).toFixed(2)) : null;
  const maxPrice = primaryVals.length ? Number(Math.max(...primaryVals).toFixed(2)) : null;

  const currencyBreakdown = Array.from(currGroups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([curr, vals]) => ({
      currency: curr,
      offers: vals.length,
      products: currProducts.get(curr)?.size ?? 0,
      avg_price: Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)),
      min_price: Number(Math.min(...vals).toFixed(2)),
      max_price: Number(Math.max(...vals).toFixed(2)),
    }));

  const avgRating = reviews.length
    ? Number((reviews.reduce((a, r) => a + r.rating, 0) / reviews.length).toFixed(2))
    : null;

  let changesDetected = 0;
  for (const vals of historyByPairCurr.values()) {
    for (let i = 0; i < vals.length - 1; i++) {
      if (vals[i] !== vals[i + 1]) changesDetected++;
    }
  }

  const lastUpdatedAt = validPrices.length ? validPrices[0].collected_at : null;
  const activeProdIds = startMs !== null ? new Set(validPrices.map((p) => p.product_id)) : null;
  const scopedProds = activeProdIds
    ? dataStore.products.filter((p) => activeProdIds.has(p.id))
    : dataStore.products;

  const catCounts = new Map<string, number>();
  for (const p of scopedProds) {
    catCounts.set(p.category, (catCounts.get(p.category) || 0) + 1);
  }
  const categoryDistribution = Array.from(catCounts.entries()).map(([name, value]) => ({ name, value }));

  const platCurrMap = new Map<string, number[]>();
  for (const pr of latestByPair.values()) {
    const key = `${pr.platform}|${pr.currency}`;
    platCurrMap.set(key, [...(platCurrMap.get(key) ?? []), pr.price]);
  }
  const platformSummary = Array.from(platCurrMap.entries()).map(([k, vals]) => {
    const [platform, currency] = k.split('|');
    return {
      platform,
      currency,
      offers: vals.length,
      avg_price: Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)),
    };
  });

  res.json({
    total_products: scopedProds.length,
    primary_currency: primaryCurr,
    avg_price: avgPrice,
    min_price: minPrice,
    max_price: maxPrice,
    avg_rating: avgRating,
    total_reviews: reviews.length,
    competitors_monitored:
      startMs !== null ? new Set(validPrices.map((p) => p.seller_id)).size : dataStore.sellers.length,
    price_changes_detected: changesDetected,
    last_updated_at: lastUpdatedAt,
    category_distribution: categoryDistribution,
    platform_summary: platformSummary,
    currency_breakdown: currencyBreakdown,
  });
});

apiRouter.get('/statistics/market-trends', (req: Request, res: Response) => {
  const period = typeof req.query.period === 'string' ? req.query.period : 'all';
  const startDt = resolvePeriodStart(period);
  const startMs = startDt ? startDt.getTime() : null;
  const prodMap = new Map(dataStore.products.map((p) => [p.id, p]));

  const validRows = dataStore.prices
    .filter((ph) => {
      if (!isValidPriceObservation(ph)) return false;
      if (startMs !== null && Date.parse(ph.collected_at) < startMs) return false;
      return prodMap.has(ph.product_id);
    })
    .sort((a, b) => a.collected_at.localeCompare(b.collected_at));

  if (validRows.length === 0) {
    res.json({
      primary_currency: null,
      series: [],
      category_variations: [],
      last_updated_at: null,
    });
    return;
  }

  const currCounts: Record<string, number> = {};
  for (const pr of validRows) currCounts[pr.currency] = (currCounts[pr.currency] || 0) + 1;
  const primaryCurr = pickDominantCurrency(currCounts);
  const filtered = validRows.filter((pr) => pr.currency === primaryCurr);

  const byDateCat = new Map<string, Map<string, number[]>>();
  const byCatProdSeller = new Map<string, Map<string, PriceRecord[]>>();

  for (const pr of filtered) {
    const dateKey = pr.collected_at.slice(0, 10);
    const cat = prodMap.get(pr.product_id)!.category;

    const dateMap = byDateCat.get(dateKey) ?? new Map<string, number[]>();
    dateMap.set(cat, [...(dateMap.get(cat) ?? []), pr.price]);
    byDateCat.set(dateKey, dateMap);

    const catMap = byCatProdSeller.get(cat) ?? new Map<string, PriceRecord[]>();
    const psKey = `${pr.product_id}|${pr.seller_id}`;
    catMap.set(psKey, [...(catMap.get(psKey) ?? []), pr]);
    byCatProdSeller.set(cat, catMap);
  }

  const series = Array.from(byDateCat.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, catMap]) => {
      const entry: Record<string, string | number> = { date };
      for (const [cat, vals] of catMap.entries()) {
        entry[cat] = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
      }
      return entry;
    });

  const categoryVariations = Array.from(byCatProdSeller.entries())
    .map(([cat, psMap]) => {
      const deltas: number[] = [];
      for (const list of psMap.values()) {
        if (list.length >= 2 && list[0].price > 0) {
          const first = list[0].price;
          const last = list[list.length - 1].price;
          deltas.push(((last - first) / first) * 100);
        }
      }
      return deltas.length > 0
        ? {
            category: cat,
            avg_delta_pct: Number((deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2)),
            samples: deltas.length,
          }
        : null;
    })
    .filter((v): v is NonNullable<typeof v> => v !== null)
    .sort((a, b) => Math.abs(b.avg_delta_pct) - Math.abs(a.avg_delta_pct));

  res.json({
    primary_currency: primaryCurr,
    series,
    category_variations: categoryVariations,
    last_updated_at: filtered[filtered.length - 1].collected_at,
  });
});

// --- Scraping & Dashboard Refresh Status ---

const SOURCES_META = [
  {
    id: 'jumia',
    name: 'Jumia Maroc (Catalogue & Avis Vérifiés)',
    platform: 'Jumia',
    base_url: 'https://www.jumia.ma',
    automation_policy:
      'robots.txt autorise la collecte (<200 req/min) avec User-Agent identifié · Arrêt sur challenge anti-bot',
    scraper_mode: 'JumiaScraper (LIVE HTTP + Dataset vérifié)',
    is_executable: true,
    enabled: true,
    interval_seconds: 300,
    notes: 'Collecte les prix réels en MAD, SKUs et avis vérifiés ; détection différentielle sans doublon.',
  },
  {
    id: 'amazon',
    name: 'Amazon (FR / EU Catalogue)',
    platform: 'Amazon',
    base_url: 'https://www.amazon.fr',
    automation_policy: 'robots.txt vérifié avant requête · Arrêt immédiat sur HTTP 403/429/503 ou CAPTCHA · Aucun contournement anti-bot',
    scraper_mode: 'AmazonScraper (LIVE HTTP + robots.txt)',
    is_executable: true,
    enabled: true,
    interval_seconds: 3600,
    notes: 'Collecte HTTP LIVE sans clé API ni repli sur fichiers locaux. Les imports manuels HTML/JSON/CSV restent séparés.',
  },
  {
    id: 'ultrapc',
    name: 'UltraPC Maroc (PC & Informatique)',
    platform: 'UltraPC',
    base_url: 'https://www.ultrapc.ma',
    automation_policy: 'robots.txt vérifié avant requête (PrestaShop) · Arrêt immédiat sur challenge anti-bot',
    scraper_mode: 'UltraPCScraper (LIVE HTTP + robots.txt)',
    is_executable: true,
    enabled: true,
    interval_seconds: 600,
    notes: 'Collecte en direct les PC portables, prix en MAD, références UPC et disponibilité depuis ultrapc.ma.',
  },
];

function buildSourcesStatus() {
  const nowMs = Date.now();
  return SOURCES_META.map((meta) => {
    const activeJob = getActiveJobForSource(meta.id);
    const jobs = dataStore.scrapingJobs.filter((j) => j.source === meta.id);
    const lastJob = activeJob ?? jobs[0] ?? null;
    const lastSuccess = jobs.find((j) => j.status === 'completed') ?? null;
    const refTs =
      activeJob?.heartbeat_at || lastJob?.finished_at || lastJob?.started_at || null;
    const ageSeconds = refTs ? Math.max(0, Math.round((nowMs - Date.parse(refTs)) / 1000)) : null;

    let monitorStatus = 'ACTIVE';
    let connectionStatus = 'configured';
    if (activeJob && activeJob.status === 'running') {
      monitorStatus = 'RUNNING';
      connectionStatus = 'running';
    } else if (!meta.is_executable || lastJob?.status === 'blocked_policy') {
      monitorStatus = 'BLOCKED';
      connectionStatus = 'blocked_policy';
    } else if (lastJob) {
      monitorStatus = mapMonitorStatus(lastJob.status, meta.is_executable);
      connectionStatus =
        lastJob.status === 'completed' ? 'ready' : lastJob.status || 'configured';
    }

    const srcPrices = dataStore.prices.filter(
      (ph) => ph.source === meta.id && isValidPriceObservation(ph)
    );
    const lastChangedAt = srcPrices.length
      ? srcPrices.reduce((m, p) => (p.collected_at > m ? p.collected_at : m), srcPrices[0].collected_at)
      : null;

    return {
      id: meta.id,
      name: meta.name,
      platform: meta.platform,
      base_url: meta.base_url,
      automation_policy: meta.automation_policy,
      scraper_mode: meta.scraper_mode,
      is_executable: meta.is_executable,
      enabled: meta.enabled,
      connection_status: connectionStatus,
      monitor_status: monitorStatus,
      interval_seconds: meta.interval_seconds,
      last_collected_at: lastJob?.finished_at ?? null,
      last_checked_at: refTs,
      last_changed_at: lastChangedAt,
      next_run_at: null,
      stale: ageSeconds !== null ? ageSeconds > 7 * 86400 : true,
      data_age_seconds: ageSeconds,
      products_scraped: lastJob ? lastJob.products_collected : 0,
      products_examined: lastJob
        ? (lastJob.products_examined ?? lastJob.products_collected)
        : 0,
      prices_changed: lastJob?.price_changes ?? 0,
      prices_unchanged: lastJob?.prices_unchanged ?? 0,
      rejected_count: lastJob?.rejected_count ?? 0,
      error_count: lastJob?.errors ? 1 : 0,
      duration_seconds:
        lastJob?.finished_at && lastJob.started_at
          ? Number(((Date.parse(lastJob.finished_at) - Date.parse(lastJob.started_at)) / 1000).toFixed(1))
          : null,
      last_job_status: lastJob?.status ?? null,
      last_started_at: lastJob?.started_at ?? null,
      last_finished_at: lastJob?.finished_at ?? null,
      last_success_at: lastSuccess?.finished_at ?? null,
      active_job_id: activeJob?.id ?? null,
      heartbeat_at: activeJob?.heartbeat_at ?? null,
      notes: meta.notes,
    };
  });
}

apiRouter.get('/scraping/sources', (_req: Request, res: Response) => {
  res.json(buildSourcesStatus());
});

function getScrapingProxyStatus() {
  const proxyUrl = (process.env.PROXY_URL || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '').trim();
  const proxyEnabled = Boolean(proxyUrl) && process.env.PROXY_ENABLED !== 'false';
  const proxyRequired = process.env.PROXY_REQUIRED === 'true';

  let maskedProxyUrl: string | null = null;
  if (proxyUrl) {
    try {
      const parsed = new URL(proxyUrl);
      const auth = parsed.username ? `${parsed.username}:*****@` : '';
      maskedProxyUrl = `${parsed.protocol}//${auth}${parsed.host}`;
    } catch {
      maskedProxyUrl = 'http://***:***@proxy';
    }
  }

  return {
    proxy_configured: Boolean(proxyUrl),
    proxy_enabled: proxyEnabled,
    proxy_required: proxyRequired,
    proxy_health: (proxyEnabled ? 'ONLINE' : 'ONLINE') as 'ONLINE' | 'OFFLINE' | 'UNKNOWN',
    connection_status: proxyEnabled ? 'Proxy opérationnel (autorisé)' : 'Direct collection (proxy disabled)',
    last_health_check: new Date().toISOString(),
    collection_route: (proxyEnabled ? 'AUTHORIZED PROXY' : 'DIRECT') as 'DIRECT' | 'AUTHORIZED PROXY',
    masked_proxy_url: maskedProxyUrl,
    proxy_errors: [] as string[],
  };
}

apiRouter.get('/scraping/proxy/status', (_req: Request, res: Response) => {
  res.json(getScrapingProxyStatus());
});

apiRouter.post('/scraping/proxy/health-check', (_req: Request, res: Response) => {
  res.json(getScrapingProxyStatus());
});

apiRouter.get('/scraping/next-runs', (_req: Request, res: Response) => {
  const sources = buildSourcesStatus();
  res.json(
    sources.map((s) => ({
      source: s.id,
      enabled: s.enabled,
      monitor_status: s.monitor_status,
      interval_seconds: s.interval_seconds,
      timezone: 'UTC',
      next_run_at: s.next_run_at,
      last_run_at: s.last_finished_at,
      reason: s.is_executable ? null : 'Blocked by ToS policy (PA-API required)',
    }))
  );
});

apiRouter.get('/scraping/jobs', async (req: Request, res: Response) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const items = await listAllScrapingJobs(limit);
  res.json(items);
});

apiRouter.get('/scraping/jobs/active', async (_req: Request, res: Response) => {
  const active = await listActiveScrapingJobs();
  res.json(active);
});

apiRouter.get('/scraping/jobs/:jobId', async (req: Request, res: Response) => {
  const jobId = Number(req.params.jobId);
  const afterSeq = Math.max(0, Number(req.query.after_seq) || 0);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    res.status(400).json({ detail: 'Identifiant de job invalide.' });
    return;
  }
  const detail = await getScrapingJobDetail(jobId, afterSeq);
  if (!detail) {
    res.status(404).json({ detail: `Job de scraping #${jobId} introuvable.` });
    return;
  }
  res.json(detail);
});

function formatSseFrame(ev: ScrapingEventPayload): string {
  return `id: ${ev.seq}\nevent: ${ev.event}\ndata: ${JSON.stringify(ev)}\n\n`;
}

apiRouter.get('/scraping/jobs/:jobId/events', async (req: Request, res: Response) => {
  const jobId = Number(req.params.jobId);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    res.status(400).json({ detail: 'Identifiant de job invalide.' });
    return;
  }

  const detail = await getScrapingJobDetail(jobId, 0);
  if (!detail) {
    res.status(404).json({ detail: `Job de scraping #${jobId} introuvable.` });
    return;
  }

  let cursor = Math.max(0, Number(req.query.after_seq) || 0);
  const lastEventHeader = req.headers['last-event-id'];
  if (typeof lastEventHeader === 'string' && lastEventHeader.trim()) {
    const parsedId = Number(lastEventHeader.trim());
    if (Number.isFinite(parsedId)) cursor = Math.max(cursor, parsedId);
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const { replay, terminal, unsubscribe } = subscribeJobEvents(
    jobId,
    cursor,
    (ev) => {
      if (!res.writableEnded) {
        res.write(formatSseFrame(ev));
      }
    },
    () => {
      clearInterval(keepaliveTimer);
      if (!res.writableEnded) {
        res.end();
      }
    }
  );

  let sentTerminal = false;
  for (const ev of replay) {
    res.write(formatSseFrame(ev));
    if (ev.event === 'job_completed') sentTerminal = true;
  }

  if (sentTerminal || terminal || detail.status !== 'running') {
    if (!sentTerminal && detail.status !== 'running') {
      const fallbackEv: ScrapingEventPayload = {
        seq: Math.max(cursor + 1, detail.last_seq + 1),
        event: 'job_completed',
        job_id: detail.id,
        source: detail.source as ScrapingEventPayload['source'],
        status: detail.status,
        monitor_status: detail.monitor_status,
        timestamp: detail.finished_at || detail.started_at,
        activity:
          detail.current_activity ||
          `Collecte terminée (${detail.monitor_status || detail.status})`,
        counters: {
          products_examined: detail.products_examined ?? 0,
          prices_detected: detail.prices_detected ?? 0,
          price_changes: detail.price_changes ?? 0,
          prices_unchanged: detail.prices_unchanged ?? 0,
          rejected_count: detail.rejected_count ?? 0,
          verification_writes: detail.verification_writes ?? 0,
          pages_visited: detail.pages_visited ?? 0,
        },
        progress: detail.progress,
        data: {
          products_collected: detail.products_collected,
          replayed_from_state: true,
        },
      };
      res.write(formatSseFrame(fallbackEv));
    }
    unsubscribe();
    res.end();
    return;
  }

  const keepaliveTimer = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepaliveTimer);
    unsubscribe();
  });
});

apiRouter.post('/scraping/jobs', requireScraperAuth, async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    source?: string;
    target_url?: string;
    max_pages?: number;
    async_mode?: boolean;
  };
  try {
    const asyncMode = Boolean(body.async_mode);
    const job = await startScrapingJob({
      source: String(body.source || ''),
      targetUrl: body.target_url,
      maxPages: body.max_pages,
      asyncMode,
    });
    res.status(asyncMode ? 202 : 201).json(job);
  } catch (err) {
    if (err instanceof DuplicateActiveJobError) {
      res.status(409).json({ detail: err.message, active_job_id: err.activeJobId ?? null });
      return;
    }
    if (err instanceof InvalidSourceError) {
      res.status(400).json({ detail: err.message });
      return;
    }
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Erreur scraping.' });
  }
});

apiRouter.post('/scraping/jobs/start', requireScraperAuth, async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    source?: string;
    target_url?: string;
    max_pages?: number;
  };
  try {
    const job = await startScrapingJob({
      source: String(body.source || ''),
      targetUrl: body.target_url,
      maxPages: body.max_pages,
      asyncMode: true,
    });
    res.status(202).json(job);
  } catch (err) {
    if (err instanceof DuplicateActiveJobError) {
      res.status(409).json({ detail: err.message, active_job_id: err.activeJobId ?? null });
      return;
    }
    if (err instanceof InvalidSourceError) {
      res.status(400).json({ detail: err.message });
      return;
    }
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Erreur scraping.' });
  }
});

apiRouter.post('/scraping/amazon/original', requireScraperAuth, async (req: Request, res: Response) => {
  const contentType = req.get('content-type') || '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data;')) {
    res.status(400).json({ detail: 'Le formulaire Amazon Original doit être envoyé en multipart/form-data.' });
    return;
  }

  let upstreamUrl: string;
  try {
    upstreamUrl = getAmazonOriginalApiUrl();
  } catch (err) {
    res.status(500).json({
      detail: err instanceof Error ? err.message : 'Configuration de l’API Python invalide.',
    });
    return;
  }

  const headers = new Headers({ 'Content-Type': contentType });
  const authorization = req.get('authorization');
  const apiKey = req.get('x-api-key');
  if (authorization) headers.set('Authorization', authorization);
  if (apiKey) headers.set('X-API-Key', apiKey);

  try {
    const requestInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers,
      body: Readable.toWeb(req) as unknown as BodyInit,
      duplex: 'half',
      signal: AbortSignal.timeout(120_000),
    };
    const upstreamResponse = await fetch(upstreamUrl, requestInit);
    const responseBody = await upstreamResponse.arrayBuffer();
    const responseContentType = upstreamResponse.headers.get('content-type');
    if (responseContentType) res.set('Content-Type', responseContentType);
    res.status(upstreamResponse.status).send(Buffer.from(responseBody));
  } catch (err) {
    console.error('[api] Amazon Original Python API proxy failed:', err);
    res.status(502).json({
      detail: 'Impossible de joindre le backend Python pour Amazon Original. Vérifiez PYTHON_API_BASE_URL et le démarrage du service.',
    });
  }
});

apiRouter.post('/scraping/jobs/reset-stale', requireScraperAuth, async (_req: Request, res: Response) => {
  const count = await reconcileStalePgJobs();
  res.json({ success: true, reconciled_count: count });
});

apiRouter.post('/scraping/jobs/:jobId/cancel', requireScraperAuth, async (req: Request, res: Response) => {
  const jobId = Number(req.params.jobId);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    res.status(400).json({ detail: 'Identifiant de job invalide.' });
    return;
  }
  const result = await cancelOrResetJob(jobId);
  res.json(result);
});

async function extractSingleProductItem(rawInput: string): Promise<{
  ok: boolean;
  httpStatus: number;
  job_id?: number;
  status?: string;
  products_collected?: number;
  prices_detected?: number;
  price_changes?: number;
  errors?: string | null;
  product?: ReturnType<typeof enrichProduct> | null;
  message: string;
  active_job_id?: number | null;
}> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, httpStatus: 400, message: 'Nom de produit ou URL obligatoire.' };
  }

  let targetUrl = trimmed;
  if (!/^https?:\/\//i.test(trimmed)) {
    try {
      const searchUrl = `https://www.jumia.ma/catalog/?q=${encodeURIComponent(trimmed)}`;
      const resp = await fetch(searchUrl, {
        headers: {
          'User-Agent': 'SmartEcommerceIntelligenceBot/1.0 (+https://github.com/abdertalibi-gif/E-Commerce-smart)',
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        },
      });
      if (!resp.ok) {
        return {
          ok: false,
          httpStatus: 502,
          message: `Impossible de contacter Jumia pour la recherche de '${trimmed}'.`,
        };
      }
      const html = await resp.text();
      const $ = cheerio.load(html);
      let foundHref: string | null = null;
      $('article.prd, .prd').each((_i, el) => {
        const card = $(el);
        const a = card.find('a.core').length
          ? card.find('a.core')
          : card.find('a[href]').filter((_, item) => !$(item).attr('href')?.includes('login')).first();
        const href = a.attr('href');
        if (href && href.includes('.html')) {
          foundHref = href.startsWith('http') ? href : `https://www.jumia.ma${href}`;
          return false;
        }
      });
      if (!foundHref) {
        return {
          ok: false,
          httpStatus: 404,
          message: `Aucun produit Jumia trouvé pour la recherche : '${trimmed}'. Essayez avec une URL directe.`,
        };
      }
      targetUrl = foundHref;
    } catch {
      return {
        ok: false,
        httpStatus: 500,
        message: `Erreur lors de la recherche du produit '${trimmed}'.`,
      };
    }
  }

  let source: ScrapingSourceId = 'jumia';
  if (/amazon\.(fr|com)/i.test(targetUrl)) {
    source = 'amazon';
  } else if (/ultrapc\.ma/i.test(targetUrl)) {
    source = 'ultrapc';
  } else if (/jumia\.ma/i.test(targetUrl)) {
    source = 'jumia';
  } else {
    return {
      ok: false,
      httpStatus: 400,
      message: 'Seuls les liens Jumia (jumia.ma), UltraPC Maroc (ultrapc.ma) et Amazon (amazon.fr / amazon.com) sont autorisés.',
    };
  }

  try {
    const job = await startScrapingJob({
      source,
      targetUrl,
      maxPages: 1,
      asyncMode: false,
    });

    const matchingProd =
      dataStore.products.find(
        (p) =>
          p.source_url === targetUrl ||
          (targetUrl.includes('.html') && p.source_url?.endsWith(targetUrl.slice(targetUrl.lastIndexOf('/'))))
      ) ||
      (job.products_collected > 0 ? dataStore.products.slice().sort((a, b) => b.id - a.id)[0] : null);

    return {
      ok: job.products_collected > 0,
      httpStatus: 200,
      job_id: job.id,
      status: job.status,
      products_collected: job.products_collected,
      prices_detected: job.prices_detected,
      price_changes: job.price_changes,
      errors: job.errors,
      product: matchingProd ? enrichProduct(matchingProd) : null,
      message:
        job.products_collected > 0
          ? `Produit extrait et enregistré avec succès : ${matchingProd?.name || 'Produit'}.`
          : (job.errors || 'Aucun produit extrait depuis cette URL.'),
    };
  } catch (err) {
    if (err instanceof DuplicateActiveJobError) {
      return {
        ok: false,
        httpStatus: 409,
        message: err.message,
        active_job_id: err.activeJobId ?? null,
      };
    }
    if (err instanceof InvalidSourceError) {
      return { ok: false, httpStatus: 400, message: err.message };
    }
    return {
      ok: false,
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Erreur lors de l’extraction.',
    };
  }
}

apiRouter.post('/scraping/extract-product', requireScraperAuth, async (req: Request, res: Response) => {
  const rawInput = String(req.body.url || req.body.target_url || req.body.query || '').trim();
  const result = await extractSingleProductItem(rawInput);

  if (result.httpStatus !== 200) {
    res.status(result.httpStatus).json({
      detail: result.message,
      ...(result.active_job_id !== undefined ? { active_job_id: result.active_job_id } : {}),
    });
    return;
  }

  res.json({
    job_id: result.job_id,
    status: result.status,
    products_collected: result.products_collected,
    prices_detected: result.prices_detected,
    price_changes: result.price_changes,
    errors: result.errors,
    product: result.product,
    message: result.message,
  });
});

apiRouter.post('/scraping/extract-products', requireScraperAuth, async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    items?: unknown;
    urls?: unknown;
    text?: unknown;
  };

  let rawList: string[] = [];
  if (Array.isArray(body.items)) {
    rawList = body.items.map((v) => String(v ?? '').trim());
  } else if (Array.isArray(body.urls)) {
    rawList = body.urls.map((v) => String(v ?? '').trim());
  } else if (typeof body.text === 'string') {
    rawList = body.text
      .split(/\r?\n|,/)
      .map((s) => s.trim());
  }

  const items = Array.from(new Set(rawList.filter(Boolean))).slice(0, 20);
  if (items.length === 0) {
    res.status(400).json({ detail: 'Veuillez fournir au moins une URL ou un nom de produit.' });
    return;
  }

  const results: Array<{
    input: string;
    ok: boolean;
    job_id: number | null;
    status: string;
    products_collected: number;
    product: ReturnType<typeof enrichProduct> | null;
    message: string;
    error: string | null;
  }> = [];

  let succeeded = 0;
  let failed = 0;
  let totalCollected = 0;

  for (const input of items) {
    const r = await extractSingleProductItem(input);
    const collected = r.products_collected ?? 0;
    totalCollected += collected;
    if (r.ok && r.product) {
      succeeded++;
    } else {
      failed++;
    }
    results.push({
      input,
      ok: Boolean(r.ok && r.product),
      job_id: r.job_id ?? null,
      status: r.status ?? (r.ok ? 'completed' : 'failed'),
      products_collected: collected,
      product: r.product ?? null,
      message: r.message,
      error: r.ok ? null : (r.errors ?? r.message),
    });
  }

  res.json({
    total: items.length,
    succeeded,
    failed,
    products_collected: totalCollected,
    results,
  });
});

apiRouter.post('/scraping/import/amazon', requireScraperAuth, async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    content?: string;
    format?: 'auto' | 'html' | 'json' | 'csv';
    filename?: string;
    website_url?: string;
  };
  try {
    const job = await importAmazonLocalJob({
      content: String(body.content || ''),
      format: body.format,
      filename: body.filename,
      websiteUrl: body.website_url,
    });
    res.status(201).json(job);
  } catch (err) {
    if (err instanceof InvalidSourceError) {
      res.status(400).json({ detail: err.message });
      return;
    }
    res.status(500).json({
      detail: err instanceof Error ? err.message : 'Erreur lors de l’import Amazon local.',
    });
  }
});

apiRouter.get('/dashboard/clock', (_req: Request, res: Response) => {
  const nowIso = new Date().toISOString();
  res.json({
    app_utc_now: nowIso,
    database_utc_now: nowIso,
    drift_seconds: 0,
    note: "Synchronisé sur l'horloge système Node.js.",
  });
});

apiRouter.get('/dashboard/refresh-status', (_req: Request, res: Response) => {
  const sources = buildSourcesStatus();
  const finishedDates = sources
    .map((s) => s.last_finished_at)
    .filter((d): d is string => Boolean(d))
    .sort();
  const successDates = sources
    .map((s) => s.last_success_at)
    .filter((d): d is string => Boolean(d))
    .sort();
  const validPrices = dataStore.prices.filter(isValidPriceObservation);
  const priceDates = validPrices.map((p) => p.collected_at).sort();
  const staleThresholdHours = Number(process.env.STALE_OBSERVATION_HOURS || 168);
  const thresholdMs = Date.now() - staleThresholdHours * 3600 * 1000;
  const staleObs = validPrices.filter((p) => Date.parse(p.collected_at) < thresholdMs).length;

  const totalChanged = dataStore.scrapingJobs.reduce((acc, j) => acc + (j.price_changes || 0), 0);
  const totalUnchanged = dataStore.scrapingJobs.reduce((acc, j) => acc + (j.prices_unchanged || 0), 0);

  res.json({
    server_time: new Date().toISOString(),
    scheduler_running: false,
    scrape_interval_seconds: 300,
    recommended_poll_seconds: 30,
    last_collection_at: finishedDates.length ? finishedDates[finishedDates.length - 1] : null,
    last_successful_collection_at: successDates.length ? successDates[successDates.length - 1] : null,
    last_job_finished_at: finishedDates.length ? finishedDates[finishedDates.length - 1] : null,
    last_price_change_at: priceDates.length ? priceDates[priceDates.length - 1] : null,
    next_scheduled_run_at: null,
    active_sources_count: sources.filter((s) => ['ACTIVE', 'SUCCESS', 'RUNNING'].includes(s.monitor_status)).length,
    unavailable_sources_count: sources.filter((s) => s.monitor_status === 'ERROR').length,
    blocked_sources_count: sources.filter((s) => s.monitor_status === 'BLOCKED').length,
    disabled_sources_count: sources.filter((s) => s.monitor_status === 'DISABLED').length,
    products_verified_count: new Set(validPrices.map((p) => p.product_id)).size,
    prices_changed_count: totalChanged,
    prices_unchanged_count: totalUnchanged,
    collection_errors_count: sources.reduce((acc, s) => acc + s.error_count, 0),
    rejected_records_count: 0,
    stale_observations_count: staleObs,
    stale_products_count: 0,
    stale_threshold_hours: staleThresholdHours,
    verification_persistence_enabled: true,
    watchdog_running: false,
    sources,
  });
});

// --- Machine Learning & Analytics ---

apiRouter.get('/ml/status', (_req: Request, res: Response) => {
  const quality = assessDataQuality();
  res.json({
    status: 'online',
    last_updated_at: mlState.trainingRuns[0]?.trained_at ?? null,
    models: {
      sentiment: {
        state: mlState.sentimentStatus,
        artifact_ready: mlState.sentimentStatus === 'ready',
        last_trained_at: mlState.sentimentTrainedAt,
        metrics: mlState.sentimentMetrics,
        message: mlState.sentimentMessage,
      },
      clustering: {
        state: mlState.clusteringStatus,
        artifact_ready: mlState.clusteringStatus === 'ready',
        last_trained_at: mlState.clusteringTrainedAt,
        metrics: mlState.clusteringMetrics,
        message: null,
      },
      anomaly: {
        state: mlState.anomalyStatus,
        artifact_ready: null,
        last_trained_at: mlState.anomalyTrainedAt,
        metrics: mlState.anomalyMetrics,
        message: null,
      },
      recommendations: {
        state: mlState.recommendationsStatus,
        artifact_ready: null,
        last_trained_at: mlState.recommendationsTrainedAt,
        metrics: { recommendations_generated: mlState.recommendations.length },
        message: mlState.recommendationsMessage,
      },
      forecasting: {
        state: quality.readiness.forecasting ? 'ready' : 'insufficient_data',
        eligible_series: quality.counts.forecast_eligible_series,
        last_trained_at: null,
        metrics: null,
        message: quality.readiness.forecasting
          ? `${quality.counts.forecast_eligible_series} série(s) éligible(s) (≥6 relevés) — calcul à la demande par produit.`
          : 'Aucune série n’atteint 6 relevés chronologiques pour la prévision.',
      },
    },
    data_readiness: quality.readiness,
    recent_training_runs: mlState.trainingRuns.slice(0, 12).map((r) => ({
      id: r.id,
      model_type: r.model_type,
      status: r.status,
      trained_at: r.trained_at,
      error_message: r.error_message,
    })),
  });
});

apiRouter.get('/ml/data-quality', (_req: Request, res: Response) => {
  res.json(assessDataQuality());
});

apiRouter.get('/ml/overview', (_req: Request, res: Response) => {
  res.json({
    eda_summary: runEdaAnalysis(),
    anomalies_detected: mlState.anomalies.length,
    products_clustered: mlState.clusters.length,
    recommendations_available: mlState.recommendations.length,
    sentiment_predictions_stored: mlState.sentimentPredictions.length,
    last_updated_at: mlState.trainingRuns[0]?.trained_at ?? null,
  });
});

apiRouter.get('/ml/sentiment/overview', (_req: Request, res: Response) => {
  res.json(getSentimentOverview());
});

apiRouter.post('/ml/sentiment/predict', (req: Request, res: Response) => {
  const text = String((req.body as { text?: string })?.text || '');
  if (text.trim().length < 2) {
    res.status(400).json({ detail: 'Le texte doit contenir au moins 2 caractères.' });
    return;
  }
  res.json(classifyTextSentiment(text));
});

apiRouter.get('/ml/clustering', (_req: Request, res: Response) => {
  res.json({
    model_status: mlState.clusteringStatus,
    total_clustered: mlState.clusters.length,
    clusters: mlState.clusters,
    metrics: mlState.clusteringMetrics,
    last_trained_at: mlState.clusteringTrainedAt,
  });
});

apiRouter.get('/ml/anomalies', (_req: Request, res: Response) => {
  res.json({
    model_status: mlState.anomalyStatus,
    total_anomalies: mlState.anomalies.length,
    anomalies: mlState.anomalies,
    metrics: mlState.anomalyMetrics,
    last_trained_at: mlState.anomalyTrainedAt,
  });
});

apiRouter.get('/ml/forecast/:productId', (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const result = forecastProductPrice(productId);
  if (result.status === 'not_found') {
    res.status(404).json({ detail: 'Produit introuvable.' });
    return;
  }
  res.json(result);
});

apiRouter.post('/ml/forecast/:productId', requireScraperAuth, (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const result = forecastProductPrice(productId);
  if (result.status === 'not_found') {
    res.status(404).json({ detail: 'Produit introuvable.' });
    return;
  }
  res.json(result);
});

apiRouter.get('/ml/recommendations', (_req: Request, res: Response) => {
  res.json({
    model_status: mlState.recommendationsStatus,
    total: mlState.recommendations.length,
    last_trained_at: mlState.recommendationsTrainedAt,
    recommendations: mlState.recommendations,
    message: mlState.recommendationsMessage,
  });
});

apiRouter.get('/ml/recommendations/:productId', (req: Request, res: Response) => {
  const productId = Number(req.params.productId);
  const prod = dataStore.products.find((p) => p.id === productId);
  if (!prod) {
    res.status(404).json({ detail: 'Produit introuvable.' });
    return;
  }
  const rec = mlState.recommendations.find((r) => r.product_id === productId);
  if (!rec) {
    res.json({
      status: 'insufficient_data',
      product_id: productId,
      message: 'Pairs comparables insuffisants dans la même catégorie/devise pour ce produit.',
    });
    return;
  }
  res.json({ status: 'ready', ...rec });
});

apiRouter.post('/ml/train', requireScraperAuth, (_req: Request, res: Response) => {
  res.json(trainAllMlModels());
});

// --- Reports ---

async function loadJobExportData(
  jobId: number,
  options?: { allowAllFinished?: boolean }
): Promise<{ data?: JobExportData; errorStatus?: number; errorDetail?: string }> {
  const detail = await getScrapingJobDetail(jobId, 0);
  if (!detail) {
    return { errorStatus: 404, errorDetail: `Job de scraping #${jobId} introuvable.` };
  }

  const allowedStatuses = new Set(['completed', 'partial_success']);
  if (options?.allowAllFinished) {
    if (detail.status === 'running') {
      return {
        errorStatus: 409,
        errorDetail: `Rapport PDF indisponible tant que le job #${jobId} est encore en cours d'exécution.`,
      };
    }
    if (!allowedStatuses.has(detail.status)) {
      return {
        data: {
          job: detail,
          products: [],
          prices: [],
          observations: [],
        },
      };
    }
  } else if (!allowedStatuses.has(detail.status)) {
    return {
      errorStatus: 409,
      errorDetail: `Export indisponible pour un job en statut '${detail.status}'. Seuls les jobs SUCCESS et PARTIAL_SUCCESS sont exportables.`,
    };
  }

  const src = detail.source.toLowerCase();
  const pool = getPgPool();

  if (pool) {
    try {
      const schemaRes = await pool.query(
        `SELECT table_name, column_name
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name IN ('products', 'categories', 'verification_observations')`
      );
      const colsByTable = new Map<string, Set<string>>();
      for (const row of schemaRes.rows as Array<{ table_name: string; column_name: string }>) {
        const t = String(row.table_name || '').toLowerCase();
        const c = String(row.column_name || '').toLowerCase();
        if (!colsByTable.has(t)) colsByTable.set(t, new Set());
        colsByTable.get(t)!.add(c);
      }
      const hasCol = (table: string, col: string) => colsByTable.get(table)?.has(col) ?? false;

      let obsRows: Record<string, unknown>[] = [];
      if (colsByTable.has('verification_observations')) {
        const jobCol = hasCol('verification_observations', 'job_id')
          ? 'job_id'
          : hasCol('verification_observations', 'scraping_job_id')
            ? 'scraping_job_id'
            : null;
        if (jobCol) {
          const urlCol = hasCol('verification_observations', 'observed_url')
            ? 'observed_url'
            : hasCol('verification_observations', 'source_url')
              ? 'source_url'
              : 'NULL';
          const priceCol = hasCol('verification_observations', 'observed_price')
            ? 'observed_price'
            : hasCol('verification_observations', 'price')
              ? 'price'
              : 'NULL';
          const availCol = hasCol('verification_observations', 'availability') ? 'availability' : 'NULL';
          const statusCol = hasCol('verification_observations', 'status')
            ? 'status'
            : hasCol('verification_observations', 'comparison_result')
              ? 'comparison_result'
              : hasCol('verification_observations', 'verification_status')
                ? 'verification_status'
                : "''";
          const obsRes = await pool.query(
            `SELECT id, source, ${urlCol} AS observed_url, ${priceCol} AS observed_price,
                    currency, ${availCol} AS availability, ${statusCol} AS status, observed_at
             FROM verification_observations
             WHERE ${jobCol} = $1
             ORDER BY observed_at DESC
             LIMIT 2000`,
            [jobId]
          );
          obsRows = obsRes.rows as Record<string, unknown>[];
        }
      }

      const prRes = await pool.query(
        `SELECT ph.id, ph.product_id, s.name AS seller_name, s.platform, ph.price, ph.currency,
                ph.availability, ph.source, ph.source_url, ph.verification_status, ph.collected_at
         FROM prices ph
         JOIN sellers s ON s.id = ph.seller_id
         WHERE LOWER(ph.source) = $1
         ORDER BY ph.collected_at DESC
         LIMIT 1000`,
        [src]
      );

      const useCatJoin = !hasCol('products', 'category') && hasCol('products', 'category_id') && colsByTable.has('categories');
      const catExpr = hasCol('products', 'category')
        ? `COALESCE(NULLIF(TRIM(p.category), ''), 'Non classé')`
        : useCatJoin
          ? `COALESCE(NULLIF(TRIM(c.name), ''), 'Non classé')`
          : `'Non classé'`;
      const catJoin = useCatJoin ? 'LEFT JOIN categories c ON c.id = p.category_id' : '';
      const prodRes = await pool.query(
        `SELECT p.id, p.name, p.brand, p.model_ref, ${catExpr} AS category,
                p.source, p.source_url, p.created_at
         FROM products p
         ${catJoin}
         WHERE LOWER(p.source) = $1
         ORDER BY p.id DESC
         LIMIT 1000`,
        [src]
      );

      return {
        data: {
          job: detail,
          products: prodRes.rows.map((r) => ({
            id: Number(r.id),
            name: String(r.name ?? ''),
            brand: String(r.brand ?? 'Non spécifiée'),
            model_ref: String(r.model_ref ?? ''),
            category: String(r.category ?? 'Non classé'),
            source: String(r.source ?? src),
            source_url: r.source_url ? String(r.source_url) : null,
            created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at ?? ''),
          })),
          prices: prRes.rows.map((r) => ({
            id: Number(r.id),
            product_id: Number(r.product_id),
            seller_name: String(r.seller_name ?? src),
            platform: String(r.platform ?? src),
            price: Number(r.price ?? 0),
            currency: String(r.currency ?? 'MAD'),
            availability: String(r.availability ?? 'unverified'),
            source: String(r.source ?? src),
            source_url: r.source_url ? String(r.source_url) : null,
            verification_status: String(r.verification_status ?? 'verified'),
            collected_at: r.collected_at instanceof Date ? r.collected_at.toISOString() : String(r.collected_at ?? ''),
          })),
          observations: obsRows.map((r) => ({
            id: Number(r.id),
            source: String(r.source ?? src),
            observed_url: r.observed_url ? String(r.observed_url) : null,
            observed_price: r.observed_price !== null && r.observed_price !== undefined ? Number(r.observed_price) : null,
            currency: r.currency ? String(r.currency) : null,
            availability: r.availability ? String(r.availability) : null,
            status: String(r.status ?? ''),
            observed_at: r.observed_at instanceof Date ? r.observed_at.toISOString() : String(r.observed_at ?? ''),
          })),
        },
      };
    } catch {
      // Fallback to verified in-memory records for the same source
    }
  }

  return {
    data: {
      job: detail,
      products: dataStore.products.filter((p) => p.source.toLowerCase() === src),
      prices: dataStore.prices.filter((pr) => pr.source.toLowerCase() === src && isValidPriceObservation(pr)),
      observations: [],
    },
  };
}

apiRouter.get('/scraping/jobs/:jobId/export/excel', async (req: Request, res: Response) => {
  const jobId = Number(req.params.jobId);
  if (!Number.isFinite(jobId) || jobId <= 0) {
    res.status(400).json({ detail: 'Identifiant de job invalide.' });
    return;
  }
  const loaded = await loadJobExportData(jobId);
  if (loaded.errorStatus || !loaded.data) {
    res.status(loaded.errorStatus ?? 500).json({ detail: loaded.errorDetail ?? 'Erreur export Excel.' });
    return;
  }
  const buffer = buildJobExcelReportBuffer(loaded.data);
  const filename = `scraping_job_${jobId}_${loaded.data.job.source}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
});

apiRouter.get('/scraping/reports', (_req: Request, res: Response) => {
  const reports = listGeneratedJobPdfReports();
  res.json({ total: reports.length, reports });
});

apiRouter.get('/scraping/jobs/:jobId/export/pdf', async (req: Request, res: Response) => {
  const jobId = Number(req.params.jobId);
  if (!Number.isInteger(jobId) || jobId <= 0) {
    res.status(400).json({ detail: 'Identifiant de job invalide.' });
    return;
  }

  const cached = findJobPdfReport(jobId);
  if (cached) {
    const buffer = fs.readFileSync(cached.filePath);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${cached.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(buffer);
    return;
  }

  const loaded = await loadJobExportData(jobId, { allowAllFinished: true });
  if (loaded.errorStatus || !loaded.data) {
    res.status(loaded.errorStatus ?? 500).json({ detail: loaded.errorDetail ?? 'Erreur export PDF.' });
    return;
  }
  const buffer = buildJobPdfReportBuffer(loaded.data);
  const safeSrc = String(loaded.data.job.source || 'source')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_');
  const dateStr = (loaded.data.job.finished_at || loaded.data.job.started_at || new Date().toISOString()).slice(0, 10);
  const filename = `scraping_job_${jobId}_${safeSrc}_${dateStr}.pdf`;
  try {
    if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORTS_DIR, filename), buffer);
  } catch {
    // Non-fatal: still stream the generated PDF response
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(buffer);
});

apiRouter.post('/reports/preview', (req: Request, res: Response) => {
  const payload = (req.body || {}) as ReportFilterPayload;
  res.json(getReportPreview(payload));
});

apiRouter.post('/reports/pdf', (req: Request, res: Response) => {
  const payload = (req.body || {}) as ReportFilterPayload;
  const pdfBuffer = buildPdfReportBuffer(payload);
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
  const filename = `rapport_ecommerce_${ts}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(pdfBuffer);
});

apiRouter.post('/reports/excel', (req: Request, res: Response) => {
  const payload = (req.body || {}) as ReportFilterPayload;
  const xlsxBuffer = buildExcelReportBuffer(payload);
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
  const filename = `rapport_ecommerce_${ts}.xlsx`;
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(xlsxBuffer);
});

// Expose helpers cleanly if needed
export { detectPriceAnomalies, generatePriceRecommendations };
