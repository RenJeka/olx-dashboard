import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, dbGet } from '../db/db.js';
import { createSearch, gqlListing, insertListing, resetDb } from '../test/db.js';
import type { SplitPlan } from '../scraper/graphql/types.js';
import type { ScanPlan } from '../types.js';

// Характеризаційні тести аналітичної фази й кешу планів (docs/plans/refactor-clean-architecture.md, фаза 5) —
// до перенесення кешу в окремий модуль і SQL у репозиторії. Мережі немає: фетчер замокано, паузи миттєві.
vi.mock('../logger.js', () => ({ logError: vi.fn(), logWarn: vi.fn() }));
vi.mock('../scraper/graphql/categories.js', () => ({ fetchCategoryFacet: vi.fn(async () => null) }));
vi.mock('../scraper/utils.js', async (orig) => ({
  ...(await orig<typeof import('../scraper/utils.js')>()),
  interruptibleSleep: vi.fn(async () => undefined),
}));

import { graphqlFetcher } from './fetchOrchestrator.js';
import { analyzeScan, isAnalysisFresh, isPlanCached, runDeepScanFromPlan } from './index.js';

/** TTL плану (30 хв) — дзеркалить SCAN_PLAN_TTL_MIN у web/src/constants.ts. */
const TTL_MS = 30 * 60 * 1000;
let searchId: number;

// Split-план: дві цінові межі, на 0-х сторінках бакетів — оголошення 1, 2, 3.
const split: SplitPlan = {
  rootCount: 300,
  buckets: [
    { from: 0, to: 5000, count: 120, page0: [gqlListing(1), gqlListing(2)] },
    { from: 5000, to: null, count: 30, page0: [gqlListing(3)] },
  ],
  rootItems: [],
  requestsUsed: 4,
  noSplit: false,
} as unknown as SplitPlan;

beforeEach(async () => {
  await resetDb();
  searchId = await createSearch();
});
afterEach(() => vi.restoreAllMocks());

describe('isAnalysisFresh', () => {
  it.each([
    ['немає дати', null, false],
    ['невалідна дата', 'bad', false],
    ['щойно', new Date().toISOString(), true],
    ['давно', '2020-01-01T00:00:00.000Z', false],
  ])('%s → %s', (_name, finishedAt, fresh) => {
    expect(isAnalysisFresh(finishedAt)).toBe(fresh);
  });
});

describe('isPlanCached', () => {
  it('невідомий токен → false; після аналізу → true; одноразовий запуск прибирає план', async () => {
    vi.spyOn(graphqlFetcher, 'analyzeSplit').mockResolvedValue(split);
    expect(isPlanCached('nope')).toBe(false);
    const { planToken } = await analyzeScan(searchId, { deep: true });
    expect(isPlanCached(planToken)).toBe(true);

    vi.spyOn(graphqlFetcher, 'scanFromPlan').mockResolvedValue({
      listings: [gqlListing(1)],
      visibleTotalCount: 1,
      requestsUsed: 1,
      exhausted: true,
    });
    await runDeepScanFromPlan(searchId, planToken);
    expect(isPlanCached(planToken)).toBe(false);
  });

  it('план старший за TTL прибирається', async () => {
    vi.spyOn(graphqlFetcher, 'analyzeSplit').mockResolvedValue(split);
    const { planToken } = await analyzeScan(searchId, { deep: true });
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + TTL_MS + 1000);
    expect(isPlanCached(planToken)).toBe(false);
  });
});

describe('analyzeScan — звіт і збереження', () => {
  it('оцінка «~нових» за вибіркою, калібрування останнім сканом, план — у scan_runs', async () => {
    await insertListing(searchId, 2); // уже в БД → не новий
    await db.execute({
      sql: "INSERT INTO scan_runs (search_id, started_at, finished_at, kind, raw_found, found) VALUES (?, 'a', 'b', 'normal', 70, 60)",
      args: [searchId],
    });
    vi.spyOn(graphqlFetcher, 'analyzeSplit').mockResolvedValue(split);

    const report = await analyzeScan(searchId, { deep: true });

    expect(report).toMatchObject({
      totalListings: 300,
      totalBuckets: 2,
      remainingRequests: 2, // допагінація: 120 → ще 2 сторінки, 30 → жодної
      estimatedNew: 200, // 2 з 3 у вибірці нові × 300
      estimatedUnique: 300,
      lastScanRaw: 70,
      lastScanUnique: 60,
      unfilteredTotal: null,
      partial: true,
      warnings: [],
    });
    const run = await dbGet<{ kind: string; found: number; warning: string | null; scan_plan: string; stage: string | null }>(
      "SELECT kind, found, warning, scan_plan, stage FROM scan_runs WHERE kind = 'analyze'",
    );
    expect(run).toMatchObject({ kind: 'analyze', found: 0, warning: null, stage: null });
    expect(JSON.parse(run?.scan_plan ?? '{}') as ScanPlan).toEqual(report);
  });
});
