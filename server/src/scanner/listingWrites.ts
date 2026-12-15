import { invalidateCorpus } from '../cache/textCorpus.js';
import { loadExistingByOlxId, writeScannedListings } from '../db/repos/listings.js';
import { getLocalFiltersText } from '../db/repos/searches.js';
import { parseLocalFilters } from '../scraper/localFilters.js';
import { planListingWrites } from '../scraper/normalizer.js';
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
