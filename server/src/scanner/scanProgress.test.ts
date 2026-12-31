import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db.js';
import { createSearch, gqlListing, resetDb } from '../test/db.js';
import type { SplitPlan } from '../scraper/graphql/types.js';
import type { FetchOptions, FetchSearchResult, ScanProgress, SearchConfig } from '../types.js';

// Характеризаційні тести прогресу (docs/plans/refactor-clean-architecture.md, фаза 5): `stage` / `subDone` /
// `total`, які бачить UI під час звичайного скану з синонімами, аналізу й глибокого скану за планом. Прогрес
// перехоплюємо замість `withScanRun` (без тротлінгу запису в БД); фетчери замокані, паузи миттєві й однакові.
const progress = vi.hoisted(() => [] as ScanProgress[]);
vi.mock('./scanRunLifecycle.js', () => ({
  withScanRun: <T>(_searchId: number, _kind: string, body: (ctx: unknown) => Promise<T>) =>
    body({ runId: 0, shouldAbort: () => false, onProgress: (p: ScanProgress) => progress.push(p) }),
}));
vi.mock('../logger.js', () => ({ logError: vi.fn(), logWarn: vi.fn() }));
vi.mock('../scraper/graphql/categories.js', () => ({ fetchCategoryFacet: vi.fn(async () => null) }));
vi.mock('../scraper/utils.js', async (orig) => ({
  ...(await orig<typeof import('../scraper/utils.js')>()),
  interruptibleSleep: vi.fn(async () => undefined),
  randomDelayMs: () => 4200,
}));

import { graphqlFetcher } from './fetchOrchestrator.js';
import { analyzeScan, runDeepScanFromPlan } from './analyzeScan.js';
import { runScan } from './runScan.js';

const MAIN = 'iphone 13';
const SYNONYM = 'айфон 13';
let searchId: number;

/** Фетчер: два кроки прогресу (без total і з total), далі видача з requestsUsed = 3. */
async function emitting(_search: SearchConfig, a?: unknown, b?: unknown): Promise<FetchSearchResult> {
  const options = ((b ?? a) as FetchOptions | undefined) ?? {};
  options.onProgress?.({ done: 0, stage: 'зондування' });
  options.onProgress?.({ done: 1, total: 4, stage: 'сторінка 1', subDone: 1, subTotal: 2 });
  return { listings: [gqlListing(1)], visibleTotalCount: 10, requestsUsed: 3, exhausted: false };
}

beforeEach(async () => {
  await resetDb();
  searchId = await createSearch();
  await db.execute({ sql: 'UPDATE searches SET query_synonyms = ? WHERE id = ?', args: [JSON.stringify([SYNONYM]), searchId] });
  progress.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe('прогрес звичайного скану з синонімами', () => {
  it('кумулятивні done/total, етап «Синонім …», пауза між синонімами', async () => {
    vi.spyOn(graphqlFetcher, 'fetchSearch').mockImplementation(emitting);
    await runScan(searchId);
    expect(progress).toEqual([
      { done: 0, total: undefined, method: 'GraphQL', stage: `Синонім «${MAIN}» (1/2) · зондування`, subDone: 1, subTotal: 2 },
      { done: 1, total: 4, method: 'GraphQL', stage: `Синонім «${MAIN}» (1/2) · сторінка 1`, subDone: 1, subTotal: 2 },
      { done: 3, stage: 'Пауза між синонімами ~4с', subDone: 1, subTotal: 2 },
      { done: 3, total: 4, method: 'GraphQL', stage: `Синонім «${SYNONYM}» (2/2) · зондування`, subDone: 2, subTotal: 2 },
      { done: 4, total: 7, method: 'GraphQL', stage: `Синонім «${SYNONYM}» (2/2) · сторінка 1`, subDone: 2, subTotal: 2 },
    ]);
  });
});

describe('прогрес аналізу й глибокого скану за планом', () => {
  const plan = (requestsUsed: number): SplitPlan => ({ rootCount: 80, buckets: [], rootItems: [], requestsUsed, noSplit: true });

  it('аналіз: етап «Аналіз …», пауза між варіантами', async () => {
    vi.spyOn(graphqlFetcher, 'analyzeSplit').mockImplementation(async (_s, options) => {
      options?.onProgress?.({ done: 1, stage: 'межі' });
      options?.onProgress?.({ done: 2 });
      return plan(2);
    });
    await analyzeScan(searchId, { deep: true });
    expect(progress).toEqual([
      { done: 1, stage: `Аналіз «${MAIN}» (1/2) · межі`, subDone: 1, subTotal: 2 },
      { done: 2, stage: `Аналіз «${MAIN}» (1/2)`, subDone: 1, subTotal: 2 },
      { done: 2, stage: 'Пауза між варіантами ~4с', subDone: 1, subTotal: 2 },
      { done: 3, stage: `Аналіз «${SYNONYM}» (2/2) · межі`, subDone: 2, subTotal: 2 },
      { done: 4, stage: `Аналіз «${SYNONYM}» (2/2)`, subDone: 2, subTotal: 2 },
    ]);
  });

  it('за планом із синонімами: наперед порахований total, «Підготовка…», етап «Синонім …»', async () => {
    vi.spyOn(graphqlFetcher, 'analyzeSplit').mockResolvedValue(plan(1));
    const { planToken } = await analyzeScan(searchId, { deep: true });
    progress.length = 0;
    vi.spyOn(graphqlFetcher, 'scanFromPlan').mockImplementation(emitting);

    await runDeepScanFromPlan(searchId, planToken);
    expect(progress).toEqual([
      { done: 0, total: 4, subTotal: 2, stage: 'Підготовка…' },
      { done: 0, total: 4, method: 'GraphQL', stage: `Синонім «${MAIN}» (1/2) · зондування`, subDone: 1, subTotal: 2 },
      { done: 1, total: 4, method: 'GraphQL', stage: `Синонім «${MAIN}» (1/2) · сторінка 1`, subDone: 1, subTotal: 2 },
      { done: 3, stage: 'Пауза між синонімами ~4с', subDone: 1, subTotal: 2 },
      { done: 3, total: 4, method: 'GraphQL', stage: `Синонім «${SYNONYM}» (2/2) · зондування`, subDone: 2, subTotal: 2 },
      { done: 4, total: 4, method: 'GraphQL', stage: `Синонім «${SYNONYM}» (2/2) · сторінка 1`, subDone: 2, subTotal: 2 },
    ]);
  });

  it('за планом без синонімів: етап і sub-лічильники фетчера без змін', async () => {
    await db.execute({ sql: "UPDATE searches SET query_synonyms = '[]' WHERE id = ?", args: [searchId] });
    vi.spyOn(graphqlFetcher, 'analyzeSplit').mockResolvedValue(plan(1));
    const { planToken } = await analyzeScan(searchId, { deep: true });
    progress.length = 0;
    vi.spyOn(graphqlFetcher, 'scanFromPlan').mockImplementation(emitting);

    await runDeepScanFromPlan(searchId, planToken);
    expect(progress).toEqual([
      { done: 0, total: 2, subTotal: 1, stage: 'Підготовка…' },
      { done: 0, total: 2, method: 'GraphQL', stage: 'зондування', subDone: undefined, subTotal: undefined },
      { done: 1, total: 2, method: 'GraphQL', stage: 'сторінка 1', subDone: 1, subTotal: 2 },
    ]);
  });
});
