import { db, dbAll, dbGet, dbRun } from '../db.js';
import type { ManualOrderList } from './manualOrder.js';

/** Рядок `searches` як є (`SELECT *`) — роути віддають його фронту без перетворень. */
export type SearchRecord = Record<string, unknown> & { id: number };

/** Колонки, які змінює PATCH /api/searches/:id (білий список — імена йдуть у SQL). */
export type SearchColumn =
  | 'name'
  | 'query'
  | 'category_id'
  | 'api_filters'
  | 'local_filters'
  | 'cron_enabled'
  | 'query_synonyms'
  | 'archived'
  | 'project_id';

export type SearchValue = string | number | null;

export interface NewSearch {
  name: string;
  query: string;
  categoryId: number | null;
  apiFilters: string;
  localFilters: string;
  cronEnabled: number;
  sortOrder: number;
  querySynonyms: string;
  archived: number;
  projectId: number | null;
}

/**
 * Ручний порядок пошуків: сусіди — лише неархівні в межах того ж проєкту (NULL — група «Без проєкту»).
 * Новий пошук стає першим серед усіх пошуків.
 */
export const SEARCH_ORDER: ManualOrderList = { table: 'searches', groupColumn: 'project_id', neighborFilter: 'archived = 0' };

export function listSearches(): Promise<SearchRecord[]> {
  return dbAll<SearchRecord>('SELECT * FROM searches ORDER BY sort_order ASC, created_at DESC, id DESC');
}

export function getSearchRecord(id: number): Promise<SearchRecord | undefined> {
  return dbGet<SearchRecord>('SELECT * FROM searches WHERE id = ?', [id]);
}

export async function searchExists(id: number): Promise<boolean> {
  return (await dbGet('SELECT id FROM searches WHERE id = ?', [id])) !== undefined;
}

/** INSERT → id нового пошуку. */
export async function insertSearch(s: NewSearch): Promise<number> {
  const info = await dbRun(
    `INSERT INTO searches (name, query, category_id, api_filters, local_filters, cron_enabled, sort_order, query_synonyms, archived, project_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      s.name,
      s.query,
      s.categoryId,
      s.apiFilters,
      s.localFilters,
      s.cronEnabled,
      s.sortOrder,
      s.querySynonyms,
      s.archived,
      s.projectId,
    ],
  );
  return Number(info.lastInsertRowid);
}

/** UPDATE переданих колонок (порожній набір — без запиту). */
export async function updateSearchColumns(id: number, columns: Partial<Record<SearchColumn, SearchValue>>): Promise<void> {
  const entries = Object.entries(columns) as [SearchColumn, SearchValue][];
  if (entries.length === 0) return;
  await dbRun(
    `UPDATE searches SET ${entries.map(([col]) => `${col} = ?`).join(', ')} WHERE id = ?`,
    [...entries.map(([, value]) => value), id],
  );
}

/** Каскадне видалення: price_history → scan_runs → listings → searches. */
export async function deleteSearchCascade(id: number): Promise<void> {
  // Чисті DELETE без проміжних рішень → batch у неявній транзакції (порядок: FK-залежні спершу).
  await db.batch(
    [
      {
        sql: `DELETE FROM price_history WHERE listing_id IN (SELECT id FROM listings WHERE search_id = ?)`,
        args: [id],
      },
      { sql: 'DELETE FROM scan_runs WHERE search_id = ?', args: [id] },
      { sql: 'DELETE FROM listings WHERE search_id = ?', args: [id] },
      { sql: 'DELETE FROM searches WHERE id = ?', args: [id] },
    ],
    'write',
  );
}

/** Кешований facet категорій OLX з останнього скану (JSON або null). */
export async function getCategoryFacet(id: number): Promise<string | null> {
  return (await dbGet<{ category_facet: string | null }>('SELECT category_facet FROM searches WHERE id = ?', [id]))
    ?.category_facet ?? null;
}

/** Поля пошуку, потрібні скану (JSON-поля — сирим текстом; розбір — у сканері). */
export interface SearchScanRow {
  id: number;
  name: string;
  query: string;
  category_id: number | null;
  api_filters: string;
  query_synonyms: string;
  base_category_id: number | null;
}

export function getSearchScanRow(id: number): Promise<SearchScanRow | undefined> {
  return dbGet<SearchScanRow>(
    'SELECT id, name, query, category_id, api_filters, query_synonyms, base_category_id FROM searches WHERE id = ?',
    [id],
  );
}

/** Кеш facet категорій OLX (JSON опцій фільтра «Категорії»). */
export async function setCategoryFacet(id: number, facetJson: string): Promise<void> {
  await dbRun('UPDATE searches SET category_facet = ? WHERE id = ?', [facetJson, id]);
}

const UPDATE_VISIBLE_TOTAL_SQL = 'UPDATE searches SET visible_total_count = ? WHERE id = ?';

/** visible_total_count з видачі OLX (single-query non-split скан). */
export async function setVisibleTotalCount(id: number, count: number): Promise<void> {
  await dbRun(UPDATE_VISIBLE_TOTAL_SQL, [count, id]);
}

/** Сирий JSON `local_filters` пошуку (undefined — пошуку немає). */
export async function getLocalFiltersText(id: number): Promise<string | undefined> {
  return (await dbGet<{ local_filters: string }>('SELECT local_filters FROM searches WHERE id = ?', [id]))
    ?.local_filters;
}
