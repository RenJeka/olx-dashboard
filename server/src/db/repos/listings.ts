import type { InValue } from '@libsql/client';
import { dbAll, dbGet, dbRun } from '../db.js';
import type { ListingPatch } from '../../types.js';
import { DESCRIPTION_HEAD_CHARS } from '../../constants.js';

// Білий список колонок для сортування (захист від SQL-інʼєкцій).
export const LISTING_SORTABLE = new Set(['price', 'title', 'city', 'posted_at', 'first_seen_at', 'last_seen_at']);

// Легкий рядок таблиці (docs/plans/old/listings-light-payload.md): без повного опису й галереї — вони
// найважчі у відповіді великого пошуку (пам'ять API, S14). Опис — лише початок (`description_head`),
// з якого сервіс робить фрагмент для колонки; повний опис і `photo_urls` — `/details` на вимогу.
const LISTING_COLUMNS = `id, olx_id, search_id, title, url, price, currency, city, district,
                category_id, category_type,
                photo_url, substr(description, 1, ${DESCRIPTION_HEAD_CHARS}) AS description_head,
                seller_name, contact_name, olx_status,
                status, status_source, note, pros, cons, filtered_out, miss_count,
                analysis_at, analysis_source, analysis_model, analysis_stale,
                ai_rank, ai_pick_reason, ai_ranked_at,
                ai_relevant, ai_relevant_reason, ai_relevant_at, ai_relevant_source,
                posted_at, first_seen_at, last_seen_at`;

/** Легкий рядок: колонки таблиці + `description_head` (початок опису). */
export type LightRowRaw = Record<string, unknown> & { description_head: string | null };

/** Легкі рядки пошуку; `sort` — з LISTING_SORTABLE. */
export function listLightRows(searchId: number, sort: string, order: 'ASC' | 'DESC'): Promise<LightRowRaw[]> {
  return dbAll<LightRowRaw>(
    `SELECT ${LISTING_COLUMNS}
       FROM listings
       WHERE search_id = ?
       ORDER BY ${sort} ${order}`,
    [searchId],
  );
}

export function getLightRow(id: number): Promise<LightRowRaw | undefined> {
  return dbGet<LightRowRaw>(`SELECT ${LISTING_COLUMNS} FROM listings WHERE id = ?`, [id]);
}

export async function listingExists(id: number): Promise<boolean> {
  return (await dbGet('SELECT id FROM listings WHERE id = ?', [id])) !== undefined;
}

/** Повний опис і галерея одного оголошення. */
export function getListingDetails(id: number): Promise<Record<string, unknown> | undefined> {
  return dbGet('SELECT id, description, photo_urls FROM listings WHERE id = ?', [id]);
}

/** Те саме пакетом — лише рядки цього пошуку. */
export function listListingDetails(searchId: number, ids: number[]): Promise<Record<string, unknown>[]> {
  return dbAll(
    `SELECT id, description, photo_urls FROM listings
       WHERE search_id = ? AND id IN (${ids.map(() => '?').join(', ')})`,
    [searchId, ...ids],
  );
}

/** Порція назв і описів пошуку за id > afterId (пошук в описі — без тримання всіх описів у пам'яті). */
export function listTextChunk(
  searchId: number,
  afterId: number,
  limit: number,
): Promise<{ id: number; title: string | null; description: string | null }[]> {
  return dbAll(
    `SELECT id, title, description FROM listings
       WHERE search_id = ? AND id > ? ORDER BY id LIMIT ${limit}`,
    [searchId, afterId],
  );
}

/**
 * Ручна зміна з UI (значення вже перевірені сервісом). Будь-яка зміна статусу → status_source='manual',
 * miss_count=0; ai_relevant → source='manual' (авто-прогін не перетре); olx_status — разова підказка БЕЗ
 * source-захисту (скан/verify перепише, коли побачить оголошення). Порожній patch — без запиту.
 */
export async function applyManualPatch(id: number, patch: ListingPatch): Promise<void> {
  const { status, note, pros, cons, ai_relevant, olx_status } = patch;
  const fields: string[] = [];
  const values: InValue[] = [];

  if (status !== undefined) {
    fields.push('status = ?', "status_source = 'manual'", 'miss_count = 0');
    values.push(status);
  }
  if (note !== undefined) {
    fields.push('note = ?');
    values.push(note);
  }
  if (pros !== undefined) {
    fields.push('pros = ?');
    values.push(pros);
  }
  if (cons !== undefined) {
    fields.push('cons = ?');
    values.push(cons);
  }
  if (ai_relevant !== undefined) {
    fields.push('ai_relevant = ?', "ai_relevant_source = 'manual'", "ai_relevant_at = datetime('now')");
    values.push(ai_relevant === null ? null : ai_relevant ? 1 : 0);
  }
  if (olx_status !== undefined) {
    fields.push('olx_status = ?');
    values.push(olx_status);
  }

  if (fields.length === 0) return;
  values.push(id);
  await dbRun(`UPDATE listings SET ${fields.join(', ')} WHERE id = ?`, values);
}

/** Непорожні `params` оголошень пошуку (JSON-рядки) — для конструктора діапазонів. */
export function listListingParams(searchId: number): Promise<{ params: string }[]> {
  return dbAll<{ params: string }>(
    "SELECT params FROM listings WHERE search_id = ? AND params IS NOT NULL AND params != '{}'",
    [searchId],
  );
}

/** Поля для варіантів фільтрів «Місто»/«Продавець»/«Плюси»/«Мінуси» — одним проходом по рядках пошуку. */
export function listFilterSourceRows(
  searchId: number,
): Promise<{ city: string | null; seller_name: string | null; pros: string | null; cons: string | null }[]> {
  return dbAll('SELECT city, seller_name, pros, cons FROM listings WHERE search_id = ?', [searchId]);
}

// ── Verify-прохід (scanner/verifyScan.ts, docs/plans/old/verify-pass.md) ────────────────────

// P1 (живість): давно не бачені auto-рядки або manual-rejected — включно зі status='disabled'
// (auto), щоб дати шанс на реактивацію. ORDER BY last_seen_at ASC — найдавніші спершу.
export const P1_CONDITION = `
  url IS NOT NULL
  AND last_seen_at < datetime('now', '-3 days')
  AND (status_source = 'auto' OR status = 'rejected')
`;

// P2 (дозаповнення): рядки без опису, що ще активні — не в P1 (NOT (P1_CONDITION)).
// ORDER BY posted_at DESC — свіжі цінніші.
export const P2_CONDITION = `
  url IS NOT NULL
  AND description IS NULL
  AND status != 'disabled'
  AND NOT (${P1_CONDITION})
`;

/** Кандидат verify-проходу. */
export interface VerifyCandidateRow {
  id: number;
  olx_id: number;
  url: string;
  status: string;
  status_source: string;
  note: string;
  description: string | null;
  seller_name: string | null;
}

/** Фаза verify: `liveness` — P1 (живість), `backfill` — P2 (дозаповнення опису). */
export type VerifyPhase = 'liveness' | 'backfill';

const VERIFY_COLUMNS = 'id, olx_id, url, status, status_source, note, description, seller_name';

/** Кандидати однієї фази (≤ limit) у порядку фази. */
export function listVerifyCandidates(searchId: number, phase: VerifyPhase, limit: number): Promise<VerifyCandidateRow[]> {
  return dbAll<VerifyCandidateRow>(
    phase === 'liveness'
      ? `SELECT ${VERIFY_COLUMNS} FROM listings WHERE search_id = ? AND ${P1_CONDITION} ORDER BY last_seen_at ASC LIMIT ?`
      : `SELECT ${VERIFY_COLUMNS} FROM listings WHERE search_id = ? AND ${P2_CONDITION} ORDER BY posted_at DESC LIMIT ?`,
    [searchId, limit],
  );
}

/** Кількість кандидатів однієї фази. */
export async function countVerifyCandidatesOf(searchId: number, phase: VerifyPhase): Promise<number> {
  const row = await dbGet<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM listings WHERE search_id = ? AND ${phase === 'liveness' ? P1_CONDITION : P2_CONDITION}`,
    [searchId],
  );
  return row?.cnt ?? 0;
}

// dead → olx_status='removed' (підтверджено прямою пробою 410/404 — точніше за coverage 'inactive').
const UPDATE_DEAD_SQL = `UPDATE listings SET status = 'disabled', note = ?, olx_status = 'removed' WHERE id = ?`;

/** Проба підтвердила зникнення: auto-disable з причиною в note. */
export async function markListingDead(id: number, note: string): Promise<void> {
  await dbRun(UPDATE_DEAD_SQL, [note, id]);
}

// alive: при реактивації (disabled→new) сторінка живою підтверджена (200+опис) → olx_status='active';
// без реактивації olx_status не чіпаємо (probe — HTML, сирого статусу OLX не дає).
const UPDATE_ALIVE_SQL = `
  UPDATE listings SET
    last_seen_at = datetime('now'),
    miss_count = 0,
    status = @status,
    olx_status = CASE WHEN @reactivate = 1 THEN 'active' ELSE olx_status END,
    description = COALESCE(description, @description),
    seller_name = COALESCE(seller_name, @seller_name)
  WHERE id = @id
`;

/** Проба підтвердила живість: бачено зараз, статус (можлива реактивація), дозаповнення опису/продавця. */
export async function markListingAlive(a: {
  id: number;
  status: string;
  reactivate: boolean;
  description: string | null;
  sellerName: string | null;
}): Promise<void> {
  await dbRun(UPDATE_ALIVE_SQL, {
    id: a.id,
    status: a.status,
    reactivate: a.reactivate ? 1 : 0,
    description: a.description,
    seller_name: a.sellerName,
  });
}
