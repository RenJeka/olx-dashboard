import { listRefilterRows, updateFilteredOut } from '../db/repos/listings.js';
import { getLocalFiltersText } from '../db/repos/searches.js';
import { evaluateFilteredOut, parseLocalFilters } from '../scraper/localFilters.js';

/**
 * Ретроактивний перерахунок `filtered_out` для всіх рядків пошуку після зміни `local_filters`
 * (business-rules.md → filtered_out). Рішення рахуються в JS (правила — scraper/localFilters.ts); пишуться лише
 * рядки, у яких значення змінилось, batch-ами (dbBatchChunked) — великий пошук не впирається в ліміт payload
 * Turso і не витрачає write на незмінні рядки (S16).
 */
export async function recomputeFilteredOut(
  searchId: number,
): Promise<{ filtered_out_count: number; changed: number }> {
  const localFilters = parseLocalFilters(await getLocalFiltersText(searchId));
  const rows = await listRefilterRows(searchId);

  let filteredOutCount = 0;
  const changes: { id: number; filteredOut: number }[] = [];
  for (const row of rows) {
    const filteredOut = evaluateFilteredOut(localFilters, row) ? 1 : 0;
    filteredOutCount += filteredOut;
    if (filteredOut !== row.filtered_out) changes.push({ id: row.id, filteredOut });
  }
  await updateFilteredOut(changes);
  return { filtered_out_count: filteredOutCount, changed: changes.length };
}
