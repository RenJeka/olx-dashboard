import { invalidateCorpus } from '../cache/textCorpus.js';
import {
  applyCoverageMisses,
  listCoverageCandidates,
  loadExistingByOlxId,
  writeScannedListings,
} from '../db/repos/listings.js';
import { getLocalFiltersText } from '../db/repos/searches.js';
import { parseLocalFilters } from '../scraper/localFilters.js';
import { planListingWrites } from '../scraper/normalizer.js';
import { coverageWindowFloor, decideCoverageMisses } from '../scraper/statusEngine.js';
import type { RawListing, ScanResult } from '../types.js';

// Запис результатів скану в listings: читання й запис — через db/repos, рішення — чисті функції scraper/.

/**
 * Upsert розпарсених оголошень по olx_id.
 * price_history НЕ чіпаємо (Етап 3). filtered_out рахується в JS на злитих (COALESCE)
 * значеннях і пишеться у тому ж UPSERT — без окремого read-back/UPDATE.
 *
 * Потік (мінімум мережевих round-trip для Turso):
 *   1) один bulk-SELECT наявних рядків по olx_id (чанками);
 *   2) у пам'яті: new_count + злиття COALESCE-полів + filtered_out (planListingWrites);
 *   3) UPSERT-и batch-ами (dbBatchChunked; кожен чанк — транзакція).
 * Повертає кількість знайдених і нових.
 */
export async function upsertListings(
  searchId: number,
  raw: RawListing[],
): Promise<Pick<ScanResult, 'found' | 'new_count'>> {
  if (raw.length === 0) return { found: 0, new_count: 0 };

  const localFilters = parseLocalFilters(await getLocalFiltersText(searchId));
  const existingMap = await loadExistingByOlxId(raw.map((r) => r.olxId));
  const { upserts, touchOlxIds, newCount } = planListingWrites(searchId, raw, localFilters, existingMap);

  // Кеш тексту (пошук в описі) скидається й після часткового запису; лише нові/змінені рядки (без touch)
  // можуть змінити назву чи опис.
  try {
    await writeScannedListings(upserts, touchOlxIds);
  } finally {
    if (upserts.length > 0) await invalidateCorpus(searchId, 'upsert');
  }

  return { found: raw.length, new_count: newCount };
}

/**
 * Вікно покриття (CLAUDE.md / docs/plans/old/coverage-window-fix.md). Викликається ПІСЛЯ
 * upsertListings, лише для ПОВНИХ успішних GraphQL-сканів (не fallback, не часткових).
 *
 * Вісь вікна — `last_refresh_at` (дата підняття): OLX сортує видачу за
 * last_refresh_time DESC (запити передають sort_by=created_at:desc — verified live
 * 2026-06-12, docs/olx-api.md §2), тому покритий діапазон — [refresh останнього
 * отриманого; now]. posted_at (= created_time) для цього НЕпридатний: «підняті» старі
 * оголошення йдуть угорі видачі і розтягують вікно на роки (інцидент 2026-06-12,
 * 395 хибних disable).
 *
 * windowFloor = lastRefreshAt ОСТАННЬОГО елемента fetched (низ останньої сторінки;
 * не min() — промо-вкраплення поза порядком розтягнули б вікно) — або null, якщо
 * `exhausted` (видачу вичерпано, вікно = вся видача). Немає осі (порожній fetched
 * без exhausted, не-GraphQL дані) → прохід пропускається.
 *
 * Кандидати: рядки цього search зі status != 'disabled', відсутні у `fetched`,
 * і (windowFloor IS NULL OR last_refresh_at >= windowFloor). NULL-refresh — старі рядки
 * і «хвіст» за вікном пагінації — при невичерпаній видачі в кандидати не потрапляють (їх
 * перевіряє verify); при exhausted кандидати й вони: повна видача — сама доказ (S10, 2026-10-04).
 * Їм miss_count += 1; при miss_count >= `threshold` і (status_source='auto' OR
 * status='rejected') → status='disabled', olx_status='inactive' + маркер у note
 * (прозорість причини). `threshold` залежить від глибини скану: глибокий скан бачить усю
 * видачу, тож 1 промах — достатній доказ смерті; звичайний (≤3 запити) бачить лише верхівку,
 * тож дефолт 2 як буфер проти дрижання видачі (finalizeScanResult передає deep?1:2).
 *
 * Рішення — чисті `coverageWindowFloor` / `decideCoverageMisses` (scraper/statusEngine.ts); кандидати читаються
 * одним SELECT, усі UPDATE-и пишуться ОДНИМ db.batch (атомарно) — без N round-trip на рядок (Turso).
 */
export async function applyScanStatuses(
  searchId: number,
  fetched: RawListing[],
  exhausted: boolean,
  threshold = 2,
): Promise<{ disabled_count: number }> {
  const windowFloor = coverageWindowFloor(fetched, exhausted);
  // Без осі покриття (порожня видача чи дані без refresh-дат) вердикти неможливі.
  if (windowFloor === undefined) return { disabled_count: 0 };

  const candidates = await listCoverageCandidates(
    searchId,
    fetched.map((item) => item.olxId),
    windowFloor,
  );
  const { misses, disabledCount } = decideCoverageMisses(candidates, threshold);
  await applyCoverageMisses(misses);
  return { disabled_count: disabledCount };
}
