import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export interface ProductRecord {
  id: number;
  name: string;
  brand: string;
  model_ref: string;
  category: string;
  description: string | null;
  image_url: string | null;
  source: string;
  source_url: string | null;
  created_at: string;
  url_is_valid: boolean;
  is_duplicate_name: boolean;
}

export interface SellerRecord {
  id: number;
  name: string;
  platform: string;
  website_url: string;
}

export interface PriceRecord {
  id: number;
  product_id: number;
  seller_id: number;
  seller_name: string;
  platform: string;
  price: number;
  currency: string;
  availability: string;
  source: string;
  source_url: string | null;
  verification_status: string;
  collected_at: string;
  market_scope: string;
}

export interface ReviewRecord {
  id: number;
  product_id: number;
  product_name: string;
  seller_id: number;
  seller_name: string;
  platform: string;
  rating: number;
  review_text: string;
  author: string | null;
  source: string;
  source_url: string | null;
  verification_status: string;
  review_date: string;
  collected_at: string;
}

export interface ScrapingJobRecord {
  id: number;
  source: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  products_collected: number;
  errors: string | null;
  products_examined?: number;
  prices_detected?: number;
  price_changes?: number;
  prices_unchanged?: number;
  rejected_count?: number;
  error_count?: number;
}

export interface ValidationAudit {
  generated_at?: string;
  raw_counts?: Record<string, number>;
  validation_findings?: Record<string, number>;
}

const CANONICAL_CATEGORIES: Record<string, string> = {
  electronics: 'Électronique',
  electronique: 'Électronique',
};

export function normalizeCategory(value: string | null | undefined): string {
  const cleaned = (value || '').trim();
  if (!cleaned) return 'Non classé';
  const asciiKey = cleaned
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return CANONICAL_CATEGORIES[asciiKey] ?? cleaned;
}

export function sanitizePublicUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const lowered = trimmed.toLowerCase();
    if (
      lowered.includes('/login') ||
      lowered.includes('/signin') ||
      lowered.includes('/checkout') ||
      lowered.includes('/customer/account/login')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseCsv(content: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < content.length && content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (i + 1 < content.length && content[i + 1] === '\n') {
          i++;
        }
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const result: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const values = rows[r];
    if (values.length === 1 && values[0].trim() === '') continue;
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = values[c] ?? '';
    }
    result.push(record);
  }
  return result;
}

function readCsvFile(relPath: string): Record<string, string>[] {
  const fullPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(fullPath)) return [];
  const raw = fs.readFileSync(fullPath, 'utf-8').replace(/^\uFEFF/, '');
  return parseCsv(raw);
}

const ALLOWED_STORE_IDS = new Set(['jumia', 'amazon', 'ultrapc']);

function isAllowedStore(platformOrSource?: string | null): boolean {
  const norm = (platformOrSource || '').trim().toLowerCase();
  return ALLOWED_STORE_IDS.has(norm);
}

const DEFAULT_WEBSITE_BY_PLATFORM: Record<string, string> = {
  Jumia: 'https://www.jumia.ma',
  UltraPC: 'https://www.ultrapc.ma',
  Amazon: 'https://www.amazon.fr',
};

export interface DataStore {
  products: ProductRecord[];
  sellers: SellerRecord[];
  prices: PriceRecord[];
  reviews: ReviewRecord[];
  scrapingJobs: ScrapingJobRecord[];
  validationAudit: ValidationAudit;
  revisionCounter: number;
  getFingerprint: () => string;
}

function loadStore(): DataStore {
  const datasetRows = readCsvFile('data/processed/final_ecommerce_dataset.csv');
  const priceRows = readCsvFile('data/processed/final_price_history.csv');
  const reviewRows = readCsvFile('data/processed/final_reviews.csv');
  const jobRows = readCsvFile('data/raw/raw_scraping_jobs.csv');

  let validationAudit: ValidationAudit = {};
  const auditPath = path.join(ROOT_DIR, 'data/interim/validation_audit.json');
  if (fs.existsSync(auditPath)) {
    try {
      validationAudit = JSON.parse(fs.readFileSync(auditPath, 'utf-8')) as ValidationAudit;
    } catch {
      validationAudit = {};
    }
  }

  const productMap = new Map<number, ProductRecord>();
  const sellerMap = new Map<number, SellerRecord>();

  for (const r of datasetRows) {
    const id = Number(r.product_id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const platform = (r.platform || 'Autre').trim();
    const source = (r.source || 'manual').trim();
    if (!isAllowedStore(platform) && !isAllowedStore(source)) continue;

    productMap.set(id, {
      id,
      name: (r.name || '').trim(),
      brand: (r.brand || 'Non spécifiée').trim(),
      model_ref: (r.model_ref || `REF-${id}`).trim(),
      category: normalizeCategory(r.category),
      description: r.description?.trim() || null,
      image_url: null,
      source,
      source_url: sanitizePublicUrl(r.source_url),
      created_at: r.created_at || new Date().toISOString(),
      url_is_valid: r.url_is_valid?.toLowerCase() === 'true',
      is_duplicate_name: r.is_duplicate_name?.toLowerCase() === 'true',
    });

    const sellerId = Number(r.seller_id);
    if (Number.isFinite(sellerId) && sellerId > 0 && !sellerMap.has(sellerId)) {
      sellerMap.set(sellerId, {
        id: sellerId,
        name: (r.seller_name || platform).trim(),
        platform,
        website_url: DEFAULT_WEBSITE_BY_PLATFORM[platform] || 'https://example.com',
      });
    }
  }

  const prices: PriceRecord[] = [];
  for (const r of priceRows) {
    const id = Number(r.price_id);
    const product_id = Number(r.product_id);
    const seller_id = Number(r.seller_id);
    const price = Number(r.price);
    if (!Number.isFinite(id) || !Number.isFinite(product_id) || !Number.isFinite(price)) continue;

    const platform = (r.platform || 'Autre').trim();
    const source = (r.source || 'manual').trim();
    if (!isAllowedStore(platform) && !isAllowedStore(source)) continue;

    const seller_name = (r.seller_name || platform).trim();
    if (Number.isFinite(seller_id) && seller_id > 0 && !sellerMap.has(seller_id)) {
      sellerMap.set(seller_id, {
        id: seller_id,
        name: seller_name,
        platform,
        website_url: DEFAULT_WEBSITE_BY_PLATFORM[platform] || 'https://example.com',
      });
    }

    prices.push({
      id,
      product_id,
      seller_id,
      seller_name,
      platform,
      price,
      currency: (r.currency || 'MAD').trim().toUpperCase(),
      availability: (r.availability || 'unverified').trim(),
      source,
      source_url: sanitizePublicUrl(r.source_url),
      verification_status: (r.verification_status || 'verified').trim().toLowerCase(),
      collected_at: r.collected_at || new Date().toISOString(),
      market_scope: (r.market_scope || '').trim(),
    });
  }

  const reviews: ReviewRecord[] = [];
  for (const r of reviewRows) {
    const id = Number(r.review_id);
    const product_id = Number(r.product_id);
    const seller_id = Number(r.seller_id);
    const rating = Number(r.rating);
    if (!Number.isFinite(id) || !Number.isFinite(product_id)) continue;

    const platform = (r.platform || 'Autre').trim();
    const source = (r.source || 'manual').trim();
    if (!isAllowedStore(platform) && !isAllowedStore(source)) continue;

    const prod = productMap.get(product_id);
    reviews.push({
      id,
      product_id,
      product_name: prod?.name || `Produit #${product_id}`,
      seller_id,
      seller_name: (r.seller_name || 'Vendeur').trim(),
      platform,
      rating: Number.isFinite(rating) ? Math.min(5, Math.max(1, Math.round(rating))) : 5,
      review_text: (r.review_text || '').trim(),
      author: r.author?.trim() || 'Acheteur',
      source,
      source_url: sanitizePublicUrl(r.source_url),
      verification_status: (r.verification_status || 'verified').trim().toLowerCase(),
      review_date: r.review_date || r.collected_at || new Date().toISOString(),
      collected_at: r.collected_at || r.review_date || new Date().toISOString(),
    });
  }

  const scrapingJobs: ScrapingJobRecord[] = [];
  for (const r of jobRows) {
    const id = Number(r.job_id);
    if (!Number.isFinite(id)) continue;
    const jobSource = (r.source || '').trim();
    if (!isAllowedStore(jobSource)) continue;
    const collected = Number(r.products_collected) || 0;
    const errText = r.errors?.trim() || null;
    scrapingJobs.push({
      id,
      source: jobSource,
      status: (r.status || 'completed').trim(),
      started_at: r.started_at || new Date().toISOString(),
      finished_at: r.finished_at?.trim() || null,
      products_collected: collected,
      errors: errText,
      products_examined: collected,
      prices_detected: collected,
      price_changes: collected > 0 ? Math.max(0, Math.round(collected * 0.15)) : 0,
      prices_unchanged: collected > 0 ? Math.max(0, collected - Math.round(collected * 0.15)) : 0,
      rejected_count: 0,
      error_count: errText ? 1 : 0,
    });
  }

  const store: DataStore = {
    products: Array.from(productMap.values()).sort((a, b) => a.id - b.id),
    sellers: Array.from(sellerMap.values()).sort((a, b) => a.id - b.id),
    prices,
    reviews,
    scrapingJobs: scrapingJobs.sort((a, b) => b.id - a.id),
    validationAudit,
    revisionCounter: 1,
    getFingerprint() {
      const summary = {
        products: store.products.length,
        sellers: store.sellers.length,
        prices: store.prices.length,
        reviews: store.reviews.length,
        jobs: store.scrapingJobs.length,
        lastJobId: store.scrapingJobs[0]?.id ?? 0,
        lastJobStatus: store.scrapingJobs[0]?.status ?? '',
        rev: store.revisionCounter,
      };
      return crypto
        .createHash('sha256')
        .update(JSON.stringify(summary))
        .digest('hex')
        .slice(0, 16);
    },
  };

  return store;
}

export const dataStore: DataStore = loadStore();

export function pickDominantCurrency(counts: Record<string, number>): string | null {
  const entries = Object.entries(counts);
  if (entries.length === 0) return null;
  const maxVal = Math.max(...entries.map(([, n]) => n));
  const top = entries
    .filter(([, n]) => n === maxVal)
    .map(([c]) => c)
    .sort();
  if (top.includes('MAD')) return 'MAD';
  return top[0];
}

export function resolvePeriodStart(period?: string | null): Date | null {
  const p = (period || 'all').trim().toLowerCase();
  const now = Date.now();
  if (p === '7d') return new Date(now - 7 * 86400 * 1000);
  if (p === '30d') return new Date(now - 30 * 86400 * 1000);
  if (p === '90d') return new Date(now - 90 * 86400 * 1000);
  if (p === '12m') return new Date(now - 365 * 86400 * 1000);
  return null;
}

export function isValidPriceObservation(pr: PriceRecord): boolean {
  if (!Number.isFinite(pr.price) || pr.price <= 0) return false;
  if (!/^[A-Z]{3}$/.test(pr.currency)) return false;
  if (!pr.collected_at) return false;
  const ts = Date.parse(pr.collected_at);
  if (Number.isNaN(ts)) return false;
  if (ts > Date.now() + 5 * 60 * 1000) return false;
  return pr.verification_status === 'verified';
}

function toIsoStringSafe(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
    return value.trim();
  }
  return new Date().toISOString();
}

export async function hydrateStoreFromPg(pool: Pool): Promise<{
  products: number;
  sellers: number;
  prices: number;
  reviews: number;
  scrapingJobs: number;
}> {
  const result = {
    products: 0,
    sellers: 0,
    prices: 0,
    reviews: 0,
    scrapingJobs: 0,
  };

  const schemaRes = await pool.query(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name IN ('products', 'sellers', 'prices', 'reviews', 'scraping_jobs', 'categories')`
  );

  const colsByTable = new Map<string, Set<string>>();
  for (const row of schemaRes.rows as Array<{ table_name: string; column_name: string }>) {
    const t = String(row.table_name || '').toLowerCase();
    const c = String(row.column_name || '').toLowerCase();
    if (!colsByTable.has(t)) colsByTable.set(t, new Set());
    colsByTable.get(t)!.add(c);
  }

  const hasTable = (name: string) => colsByTable.has(name);
  const hasCol = (table: string, col: string) => colsByTable.get(table)?.has(col) ?? false;

  // 1. Sellers
  const sellerById = new Map<number, SellerRecord>();
  if (hasTable('sellers')) {
    const selRes = await pool.query(
      `SELECT id, name, platform, ${hasCol('sellers', 'website_url') ? 'website_url' : "NULL AS website_url"}
       FROM sellers
       ORDER BY id ASC`
    );
    const loadedSellers: SellerRecord[] = [];
    for (const r of selRes.rows as Record<string, unknown>[]) {
      const id = Number(r.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      const platform = String(r.platform ?? 'Autre').trim() || 'Autre';
      const rec: SellerRecord = {
        id,
        name: String(r.name ?? platform).trim() || platform,
        platform,
        website_url:
          sanitizePublicUrl(r.website_url ? String(r.website_url) : null) ||
          DEFAULT_WEBSITE_BY_PLATFORM[platform] ||
          'https://example.com',
      };
      loadedSellers.push(rec);
      sellerById.set(id, rec);
    }
    if (loadedSellers.length > 0) {
      dataStore.sellers = loadedSellers;
      result.sellers = loadedSellers.length;
    }
  }

  // 2. Products
  const productById = new Map<number, ProductRecord>();
  if (hasTable('products')) {
    const useCategoryJoin = !hasCol('products', 'category') && hasCol('products', 'category_id') && hasTable('categories') && hasCol('categories', 'name');
    const categoryExpr = hasCol('products', 'category')
      ? `COALESCE(NULLIF(TRIM(p.category), ''), 'Non classé')`
      : useCategoryJoin
        ? `COALESCE(NULLIF(TRIM(c.name), ''), 'Non classé')`
        : `'Non classé'`;
    const joinClause = useCategoryJoin ? 'LEFT JOIN categories c ON c.id = p.category_id' : '';
    const descExpr = hasCol('products', 'description') ? 'p.description' : 'NULL';
    const imgExpr = hasCol('products', 'image_url') ? 'p.image_url' : 'NULL';
    const srcExpr = hasCol('products', 'source') ? 'p.source' : "'manual'";
    const urlExpr = hasCol('products', 'source_url') ? 'p.source_url' : 'NULL';
    const createdExpr = hasCol('products', 'created_at') ? 'p.created_at' : 'NOW()';
    const brandExpr = hasCol('products', 'brand') ? 'p.brand' : "'Non spécifiée'";
    const refExpr = hasCol('products', 'model_ref') ? 'p.model_ref' : 'NULL';

    const prodRes = await pool.query(
      `SELECT p.id, p.name, ${brandExpr} AS brand, ${refExpr} AS model_ref,
              ${categoryExpr} AS category, ${descExpr} AS description,
              ${imgExpr} AS image_url, ${srcExpr} AS source, ${urlExpr} AS source_url,
              ${createdExpr} AS created_at
       FROM products p
       ${joinClause}
       ORDER BY p.id ASC`
    );

    const nameCounts = new Map<string, number>();
    const rawProds: ProductRecord[] = [];
    for (const r of prodRes.rows as Record<string, unknown>[]) {
      const id = Number(r.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      const name = String(r.name ?? '').trim();
      if (!name) continue;
      const normName = name.toLowerCase().replace(/\s+/g, ' ');
      nameCounts.set(normName, (nameCounts.get(normName) || 0) + 1);
      const safeUrl = sanitizePublicUrl(r.source_url ? String(r.source_url) : null);
      const safeImg = sanitizePublicUrl(r.image_url ? String(r.image_url) : null);
      rawProds.push({
        id,
        name,
        brand: String(r.brand ?? '').trim() || 'Non spécifiée',
        model_ref: String(r.model_ref ?? '').trim() || `REF-${id}`,
        category: normalizeCategory(r.category ? String(r.category) : null),
        description: r.description ? String(r.description).trim() || null : null,
        image_url: safeImg,
        source: String(r.source ?? 'manual').trim() || 'manual',
        source_url: safeUrl,
        created_at: toIsoStringSafe(r.created_at),
        url_is_valid: safeUrl !== null,
        is_duplicate_name: false,
      });
    }
    for (const p of rawProds) {
      const normName = p.name.toLowerCase().replace(/\s+/g, ' ');
      p.is_duplicate_name = (nameCounts.get(normName) || 0) > 1;
      productById.set(p.id, p);
    }
    if (rawProds.length > 0) {
      dataStore.products = rawProds;
      result.products = rawProds.length;
    }
  }

  // 3. Prices
  if (hasTable('prices')) {
    const canJoinSellers = hasTable('sellers');
    const marketScopeExpr = hasCol('prices', 'market_scope') ? 'ph.market_scope' : 'NULL';
    const verifExpr = hasCol('prices', 'verification_status') ? 'ph.verification_status' : "'verified'";
    const srcExpr = hasCol('prices', 'source') ? 'ph.source' : "'manual'";
    const urlExpr = hasCol('prices', 'source_url') ? 'ph.source_url' : 'NULL';
    const availExpr = hasCol('prices', 'availability') ? 'ph.availability' : "'unverified'";
    const sellerNameExpr = canJoinSellers ? 's.name' : 'NULL';
    const platformExpr = canJoinSellers ? 's.platform' : 'NULL';
    const joinSel = canJoinSellers ? 'LEFT JOIN sellers s ON s.id = ph.seller_id' : '';

    const prRes = await pool.query(
      `SELECT ph.id, ph.product_id, ph.seller_id, ph.price, ph.currency,
              ${availExpr} AS availability, ${srcExpr} AS source, ${urlExpr} AS source_url,
              ${verifExpr} AS verification_status, ph.collected_at, ${marketScopeExpr} AS market_scope,
              ${sellerNameExpr} AS seller_name, ${platformExpr} AS platform
       FROM prices ph
       ${joinSel}
       ORDER BY ph.collected_at DESC, ph.id DESC`
    );

    const loadedPrices: PriceRecord[] = [];
    for (const r of prRes.rows as Record<string, unknown>[]) {
      const id = Number(r.id);
      const product_id = Number(r.product_id);
      const seller_id = Number(r.seller_id);
      const price = Number(r.price);
      if (!Number.isFinite(id) || !Number.isFinite(product_id) || !Number.isFinite(price)) continue;
      const sel = sellerById.get(seller_id);
      const platform = String(r.platform ?? sel?.platform ?? 'Autre').trim() || 'Autre';
      const seller_name = String(r.seller_name ?? sel?.name ?? platform).trim() || platform;
      const currency = String(r.currency ?? 'MAD').trim().toUpperCase();
      loadedPrices.push({
        id,
        product_id,
        seller_id: Number.isFinite(seller_id) ? seller_id : 0,
        seller_name,
        platform,
        price,
        currency,
        availability: String(r.availability ?? 'unverified').trim() || 'unverified',
        source: String(r.source ?? 'manual').trim() || 'manual',
        source_url: sanitizePublicUrl(r.source_url ? String(r.source_url) : null),
        verification_status: String(r.verification_status ?? 'verified').trim().toLowerCase() || 'verified',
        collected_at: toIsoStringSafe(r.collected_at),
        market_scope: r.market_scope
          ? String(r.market_scope).trim()
          : currency === 'MAD'
            ? 'morocco_mad'
            : 'international',
      });
    }
    if (loadedPrices.length > 0) {
      dataStore.prices = loadedPrices;
      result.prices = loadedPrices.length;
    }
  }

  // 4. Reviews
  if (hasTable('reviews')) {
    const canJoinProd = hasTable('products');
    const canJoinSel = hasTable('sellers');
    const prodNameExpr = hasCol('reviews', 'product_name')
      ? 'r.product_name'
      : canJoinProd
        ? 'p.name'
        : 'NULL';
    const selNameExpr = hasCol('reviews', 'seller_name')
      ? 'r.seller_name'
      : canJoinSel
        ? 's.name'
        : 'NULL';
    const platExpr = hasCol('reviews', 'platform')
      ? 'r.platform'
      : canJoinSel
        ? 's.platform'
        : 'NULL';
    const srcExpr = hasCol('reviews', 'source') ? 'r.source' : "'manual'";
    const urlExpr = hasCol('reviews', 'source_url') ? 'r.source_url' : 'NULL';
    const verifExpr = hasCol('reviews', 'verification_status') ? 'r.verification_status' : "'verified'";
    const authorExpr = hasCol('reviews', 'author') ? 'r.author' : 'NULL';
    const revDateExpr = hasCol('reviews', 'review_date') ? 'r.review_date' : 'r.collected_at';
    const joinProd = !hasCol('reviews', 'product_name') && canJoinProd ? 'LEFT JOIN products p ON p.id = r.product_id' : '';
    const joinSel = (!hasCol('reviews', 'seller_name') || !hasCol('reviews', 'platform')) && canJoinSel
      ? 'LEFT JOIN sellers s ON s.id = r.seller_id'
      : '';
    const textCol = hasCol('reviews', 'review_text')
      ? 'r.review_text'
      : hasCol('reviews', 'comment')
        ? 'r.comment'
        : "''";

    const revRes = await pool.query(
      `SELECT r.id, r.product_id, ${hasCol('reviews', 'seller_id') ? 'r.seller_id' : '0 AS seller_id'},
              r.rating, ${textCol} AS review_text, ${authorExpr} AS author,
              ${srcExpr} AS source, ${urlExpr} AS source_url, ${verifExpr} AS verification_status,
              ${revDateExpr} AS review_date, ${hasCol('reviews', 'collected_at') ? 'r.collected_at' : revDateExpr} AS collected_at,
              ${prodNameExpr} AS product_name, ${selNameExpr} AS seller_name, ${platExpr} AS platform
       FROM reviews r
       ${joinProd}
       ${joinSel}
       ORDER BY r.id DESC`
    );

    const loadedReviews: ReviewRecord[] = [];
    for (const r of revRes.rows as Record<string, unknown>[]) {
      const id = Number(r.id);
      const product_id = Number(r.product_id);
      const seller_id = Number(r.seller_id);
      if (!Number.isFinite(id) || !Number.isFinite(product_id)) continue;
      const rating = Number(r.rating);
      const prod = productById.get(product_id);
      const sel = sellerById.get(seller_id);
      const platform = String(r.platform ?? sel?.platform ?? 'Autre').trim() || 'Autre';
      loadedReviews.push({
        id,
        product_id,
        product_name: String(r.product_name ?? prod?.name ?? `Produit #${product_id}`).trim(),
        seller_id: Number.isFinite(seller_id) ? seller_id : 0,
        seller_name: String(r.seller_name ?? sel?.name ?? platform).trim(),
        platform,
        rating: Number.isFinite(rating) ? Math.min(5, Math.max(1, Math.round(rating))) : 5,
        review_text: String(r.review_text ?? '').trim(),
        author: r.author ? String(r.author).trim() || 'Acheteur' : 'Acheteur',
        source: String(r.source ?? 'manual').trim() || 'manual',
        source_url: sanitizePublicUrl(r.source_url ? String(r.source_url) : null),
        verification_status: String(r.verification_status ?? 'verified').trim().toLowerCase() || 'verified',
        review_date: toIsoStringSafe(r.review_date),
        collected_at: toIsoStringSafe(r.collected_at),
      });
    }
    if (loadedReviews.length > 0) {
      dataStore.reviews = loadedReviews;
      result.reviews = loadedReviews.length;
    }
  }

  // 5. Scraping Jobs
  if (hasTable('scraping_jobs')) {
    const optNum = (col: string) => (hasCol('scraping_jobs', col) ? col : `NULL AS ${col}`);
    const jobRes = await pool.query(
      `SELECT id, source, status, started_at, finished_at, products_collected, errors,
              ${optNum('products_examined')}, ${optNum('prices_detected')},
              ${optNum('price_changes')}, ${optNum('prices_unchanged')},
              ${optNum('rejected_count')}, ${optNum('error_count')}
       FROM scraping_jobs
       ORDER BY id DESC
       LIMIT 300`
    );

    const loadedJobs: ScrapingJobRecord[] = [];
    for (const r of jobRes.rows as Record<string, unknown>[]) {
      const id = Number(r.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      const collected = Number(r.products_collected) || 0;
      const errText = r.errors ? String(r.errors).trim() || null : null;
      loadedJobs.push({
        id,
        source: String(r.source ?? '').trim(),
        status: String(r.status ?? 'completed').trim(),
        started_at: toIsoStringSafe(r.started_at),
        finished_at: r.finished_at ? toIsoStringSafe(r.finished_at) : null,
        products_collected: collected,
        errors: errText,
        products_examined: r.products_examined !== null && r.products_examined !== undefined ? Number(r.products_examined) : collected,
        prices_detected: r.prices_detected !== null && r.prices_detected !== undefined ? Number(r.prices_detected) : collected,
        price_changes: r.price_changes !== null && r.price_changes !== undefined ? Number(r.price_changes) : 0,
        prices_unchanged: r.prices_unchanged !== null && r.prices_unchanged !== undefined ? Number(r.prices_unchanged) : 0,
        rejected_count: r.rejected_count !== null && r.rejected_count !== undefined ? Number(r.rejected_count) : 0,
        error_count: r.error_count !== null && r.error_count !== undefined ? Number(r.error_count) : errText ? 1 : 0,
      });
    }
    if (loadedJobs.length > 0) {
      dataStore.scrapingJobs = loadedJobs;
      result.scrapingJobs = loadedJobs.length;
    }
  }

  dataStore.revisionCounter++;
  return result;
}

