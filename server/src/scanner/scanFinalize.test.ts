import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, dbGet } from '../db/db.js';
import { createSearch, insertListing, resetDb } from '../test/db.js';
import type { SearchConfig } from '../types.js';

// Хвіст скану: facet категорій і автокатегорія — best-effort; мережі немає (facet замокано). Автокатегорію рахує
// справжній categories/tree на тимчасовій БД — перевіряємо результат у searches.base_category_id.
const logWarn = vi.hoisted(() => vi.fn());
vi.mock('../logger.js', () => ({ logWarn, logError: vi.fn() }));
const facetMock = vi.hoisted(() => vi.fn());
vi.mock('../scraper/graphql/categories.js', () => ({ fetchCategoryFacet: facetMock }));

import { finalizeScanResult, refreshCategoryFacet } from './scanFinalize.js';

const FACET_BEFORE = JSON.stringify([{ id: 37, path: ['Електроніка'], olxCount: 5 }]);
let searchId: number;

beforeEach(async () => {
  await resetDb();
  searchId = await createSearch();
  await db.execute({ sql: 'UPDATE searches SET category_facet = ? WHERE id = ?', args: [FACET_BEFORE, searchId] });
  facetMock.mockReset();
  logWarn.mockClear();
});

const facetOf = async () =>
  (await dbGet<{ category_facet: string | null }>('SELECT category_facet FROM searches WHERE id = ?', [searchId]))
    ?.category_facet;

describe('refreshCategoryFacet', () => {
  it('facet не отримано (null) → category_facet без змін, без винятку', async () => {
    facetMock.mockResolvedValueOnce(null);
    await expect(refreshCategoryFacet(searchId, 'iphone')).resolves.toBeUndefined();
    expect(await facetOf()).toBe(FACET_BEFORE);
  });

  it('виняток під час оновлення → category_facet без змін, лише запис у журнал', async () => {
    facetMock.mockRejectedValueOnce(new Error('boom'));
    await expect(refreshCategoryFacet(searchId, 'iphone')).resolves.toBeUndefined();
    expect(await facetOf()).toBe(FACET_BEFORE);
    expect(logWarn).toHaveBeenCalledWith('scanner', 'category-facet', 'boom', { searchId });
  });
});

describe('finalizeScanResult — автокатегорія', () => {
  const finalize = (search: SearchConfig) =>
    finalizeScanResult({
      searchId,
      runId: 0,
      search,
      raw: [],
      rawTotal: 0,
      requestsUsed: 1,
      usedGraphql: false,
      exhausted: false,
      partial: false,
      aborted: false,
      notes: [],
      missThreshold: 2,
      skipCategoryRefresh: true,
    });
  const config = (baseCategoryId: number | null): SearchConfig => ({
    id: searchId,
    name: 'test',
    query: 'iphone 13',
    apiFilters: {},
    baseCategoryId,
  });

  /** Категорія єдиного оголошення пошуку: перерахунок, якщо відбувся, запише саме її. */
  const LISTING_CATEGORY = 37;
  const baseCategoryOf = async () =>
    (await dbGet<{ base_category_id: number | null }>('SELECT base_category_id FROM searches WHERE id = ?', [searchId]))
      ?.base_category_id;
  beforeEach(() => insertListing(searchId, 1, { category_id: LISTING_CATEGORY }));

  it('без нових оголошень і з уже визначеною автокатегорією — перерахунок пропущено', async () => {
    await finalize(config(80));
    expect(await baseCategoryOf()).toBeNull();
  });

  it('автокатегорії ще немає — перераховується навіть без нових оголошень', async () => {
    await finalize(config(null));
    expect(await baseCategoryOf()).toBe(LISTING_CATEGORY);
  });
});

describe('refreshCategoryFacet — facet отримано', () => {
  it('category_facet перезаписано опціями facet', async () => {
    facetMock.mockResolvedValueOnce([{ id: 1532, count: 12, label: 'Телефони', url: '/elektronika/telefony/q-iphone/' }]);
    await refreshCategoryFacet(searchId, 'iphone');
    expect(JSON.parse((await facetOf()) ?? '[]')).toEqual([{ id: 1532, olxCount: 12, path: ['elektronika', 'Телефони'] }]);
  });
});

describe('finalizeScanResult — запис підсумку', () => {
  it('visible_total_count пошуку і підсумок запуску (warning — ноти через «; »)', async () => {
    const run = await db.execute({
      sql: "INSERT INTO scan_runs (search_id, started_at, kind, stage, sub_done) VALUES (?, 'a', 'normal', 'x', 1)",
      args: [searchId],
    });
    const result = await finalizeScanResult({
      searchId,
      runId: Number(run.lastInsertRowid),
      search: { id: searchId, name: 'test', query: 'iphone 13', apiFilters: {}, baseCategoryId: 80 },
      raw: [],
      rawTotal: 4,
      requestsUsed: 2,
      usedGraphql: false,
      exhausted: false,
      partial: false,
      aborted: true,
      notes: ['перша'],
      missThreshold: 2,
      skipCategoryRefresh: true,
      visibleTotalCount: 321,
    });
    expect(result).toEqual({ found: 0, new_count: 0, rawFound: 4, requestsUsed: 2, disabled_count: 0, bucketsUsed: undefined, stopped: true });
    expect(await dbGet('SELECT visible_total_count FROM searches WHERE id = ?', [searchId])).toEqual({ visible_total_count: 321 });
    expect(await dbGet('SELECT found, new_count, raw_found, disabled_count, warning, error, stage, sub_done FROM scan_runs')).toEqual({
      found: 0,
      new_count: 0,
      raw_found: 4,
      disabled_count: 0,
      warning: 'Зупинено користувачем — збережено 0 оголошень; перша',
      error: null,
      stage: null,
      sub_done: null,
    });
  });
});
