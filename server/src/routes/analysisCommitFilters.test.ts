import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testApp } from '../test/app.js';
import { dbGet } from '../db/db.js';
import { createSearch, insertListing, resetDb } from '../test/db.js';
import { analysisRoutes } from './analysis/index.js';
import { searchesRoutes } from './searches.js';

// Замінює ручний крок 11 плану review-simplify-2026-12: збережені результати аналізу одразу
// видно і в рядках оголошень, і у варіантах «Фільтрів» (без перезапуску й повторного скану).
let app: FastifyInstance;
let searchId: number;

const listingId = async (olxId: number) =>
  (await dbGet<{ id: number }>('SELECT id FROM listings WHERE olx_id = ?', [olxId]))!.id;

beforeAll(async () => {
  app = testApp();
  await app.register(analysisRoutes);
  await app.register(searchesRoutes);
});
afterAll(() => app.close());
beforeEach(async () => {
  await resetDb();
  searchId = await createSearch();
  for (const olxId of [1, 2, 3]) await insertListing(searchId, olxId);
});

describe('збереження аналізу → варіанти фільтрів', () => {
  it('плюси й мінуси з кількох порцій потрапляють у filter-options', async () => {
    const [a, b, c] = [await listingId(1), await listingId(2), await listingId(3)];
    const commit = (mode: string, items: { id: number; criteria: string[] }[]) =>
      app.inject({ method: 'POST', url: '/api/listings/analyze/commit', payload: { mode, items } });

    // Дві порції плюсів (як робить фронтенд частинами) і одна мінусів.
    expect((await commit('pros', [{ id: a, criteria: ['камера'] }])).json()).toEqual({ updated: 1 });
    expect((await commit('pros', [{ id: b, criteria: ['екран', 'камера'] }])).json()).toEqual({ updated: 1 });
    expect((await commit('cons', [{ id: c, criteria: ['подряпини'] }])).json()).toEqual({ updated: 1 });

    const res = await app.inject({ url: `/api/searches/${searchId}/filter-options` });
    expect(res.json()).toMatchObject({ pros: ['екран', 'камера'], cons: ['подряпини'] });
  });
});
