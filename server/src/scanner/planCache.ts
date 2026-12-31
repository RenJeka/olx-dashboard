import { randomUUID } from 'node:crypto';
import type { SplitPlan } from '../scraper/graphql/types.js';

// ── Кеш планів двофазного глибокого скану (docs/plans/old/two-phase-deep-scan.md) ──────────
// Аналітична фаза (`analyzeScan`) кладе сюди SplitPlan-и кожного варіанта запиту під одноразовим
// токеном; `runDeepScanFromPlan` забирає їх і довершує збір без повторного зондування.

export interface CachedPlan {
  searchId: number;
  plans: { query: string; plan: SplitPlan }[];
  createdAt: number;
}

/** Скільки хвилин живе закешований план аналізу (дзеркалить SCAN_PLAN_TTL_MIN у web/src/constants.ts). */
const PLAN_TTL_MIN = 30;
/** Single-user локальний застосунок — in-memory кеш планів допустимий (без Redis/БД). */
const PLAN_TTL_MS = PLAN_TTL_MIN * 60 * 1000;
const planCache = new Map<string, CachedPlan>();

/** Прибрати плани, старші за TTL. */
export function cleanupExpiredPlans(): void {
  const now = Date.now();
  for (const [token, cached] of planCache) {
    if (now - cached.createdAt > PLAN_TTL_MS) planCache.delete(token);
  }
}

/** Закешувати плани аналізу пошуку → новий одноразовий токен. */
export function cachePlans(searchId: number, plans: CachedPlan['plans']): string {
  const planToken = randomUUID();
  planCache.set(planToken, { searchId, plans, createdAt: Date.now() });
  return planToken;
}

/**
 * Забрати план під токеном (одноразово): прострочені спершу прибираються; план іншого пошуку чи
 * невідомий токен → `undefined` (кеш не чіпається).
 */
export function takeCachedPlan(planToken: string, searchId: number): CachedPlan | undefined {
  cleanupExpiredPlans();
  const cached = planCache.get(planToken);
  if (!cached || cached.searchId !== searchId) return undefined;
  planCache.delete(planToken);
  return cached;
}

/**
 * Чи ще є швидкий (in-memory) план під цим токеном — дозволяє `runDeepScanFromPlan` довершити
 * скан БЕЗ повторного зондування. Кеш втрачається при перезапуску процесу й після одноразового
 * запуску; валідність звіту для UI більше НЕ залежить від нього (див. `isAnalysisFresh`).
 */
export function isPlanCached(planToken: string): boolean {
  cleanupExpiredPlans();
  return planCache.has(planToken);
}

/**
 * Чи аналіз ще «свіжий» за часом завершення (у межах TTL) — time-based валідність звіту для UI.
 * НЕ прив'язана до in-memory кешу: звіт лишається запускним протягом TTL навіть після
 * перезапуску сервера чи закриття діалогу — `runDeepScanFromPlan` за потреби перезондує
 * (docs/plans/old/two-phase-deep-scan.md).
 */
export function isAnalysisFresh(finishedAt: string | null | undefined): boolean {
  if (!finishedAt) return false;
  const t = Date.parse(finishedAt);
  return Number.isFinite(t) && Date.now() - t < PLAN_TTL_MS;
}
