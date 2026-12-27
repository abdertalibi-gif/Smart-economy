import http from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { apiRouter } from '../apiRouter';
import { getSentimentOverview } from '../mlEngine';
import { resetRuntimeScrapingForTests, setScraperTestHooks } from '../realtimeScraping';

function createTestServer(): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', 'http://localhost:3000');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  app.use('/api/v1', apiRouter);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}/api/v1` });
    });
  });
}

describe('Cross-module API audit', () => {
  let server: http.Server | null = null;
  let baseUrl = '';

  beforeEach(async () => {
    resetRuntimeScrapingForTests();
    delete process.env.DATABASE_URL;
    setScraperTestHooks({ minDelayMs: 0 });
    const srv = await createTestServer();
    server = srv.server;
    baseUrl = srv.baseUrl;
  });

  afterEach(async () => {
    resetRuntimeScrapingForTests();
    delete process.env.DATABASE_URL;
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  });

  it('clamps out-of-range product pages and returns empty search safely', async () => {
    const paginated = await fetch(`${baseUrl}/products?page=99999&page_size=12`).then((r) => r.json()) as { page: number; total_pages: number; items: unknown[] };
    expect(paginated.page).toBe(paginated.total_pages);

    const empty = await fetch(`${baseUrl}/products?search=NOT_A_REAL_PRODUCT&page=1&page_size=12`).then((r) => r.json()) as { total: number; items: unknown[] };
    expect(empty.total).toBe(0);
    expect(empty.items).toEqual([]);
  });

  it('rejects invalid review filters with 400', async () => {
    const response = await fetch(`${baseUrl}/reviews?rating=NaN`);
    expect(response.status).toBe(400);
  });

  it('keeps sentiment percentages consistent with 100 percent', () => {
    const overview = getSentimentOverview();
    const sum = Number((overview.positive_pct + overview.neutral_pct + overview.negative_pct).toFixed(1));
    expect(sum).toBe(100);
  });

  it('returns 404 for unknown product price history', async () => {
    const response = await fetch(`${baseUrl}/prices/history/999999`);
    expect(response.status).toBe(404);
  });

  it('serves comparison records with exact spread calculations', async () => {
    const response = await fetch(`${baseUrl}/comparison`);
    expect(response.status).toBe(200);
    const rows = await response.json() as Array<{ spread_amount: number | null; spread_pct: number | null; min_price: number | null; max_price: number | null }>;
    for (const row of rows) {
      if (row.min_price !== null && row.max_price !== null && row.spread_amount !== null) {
        expect(row.spread_amount).toBe(Number((row.max_price - row.min_price).toFixed(2)));
        if (row.min_price > 0) {
          expect(row.spread_pct).toBe(Number(((row.spread_amount / row.min_price) * 100).toFixed(2)));
        }
      }
    }
  });

  it('persists settings through a PostgreSQL pool', async () => {
    let settingsPayload: unknown = null;
    const fakePool = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('CREATE TABLE')) return { rows: [] };
        if (sql.includes('INSERT INTO app_preferences')) {
          settingsPayload = JSON.parse(String(params?.[0]));
          return { rows: [] };
        }
        if (sql.includes('SELECT payload')) return { rows: [{ payload: settingsPayload, updated_at: new Date().toISOString() }] };
        return { rows: [] };
      },
    } as unknown as Pool;
    process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
    setScraperTestHooks({ poolFactory: () => fakePool });

    const put = await fetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'dark', lang: 'fr', currency: 'MAD' }),
    });
    expect(put.status).toBe(200);

    const get = await fetch(`${baseUrl}/settings`);
    expect(get.status).toBe(200);
    expect(await get.json()).toMatchObject({ persisted: true, payload: { lang: 'fr', currency: 'MAD' } });
  });
});
