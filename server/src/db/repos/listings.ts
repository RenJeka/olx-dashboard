import type { InStatement, InValue } from '@libsql/client';
import { db, dbAll, dbBatchChunked, dbGet, dbRun } from '../db.js';
import type {
  CoverageCandidate,
  CoverageMiss,
  ExistingListingFields,
  ListingPatch,
  ListingUpsertArgs,
} from '../../types.js';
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

// ── Запис результатів скану (scanner/listingWrites.ts; рішення — scraper/normalizer.ts) ───────────

// Поля наявних рядків: для злиття (COALESCE) перед filtered_out + для діфу «чи реально щось
// змінилось» (docs/plans/old/turso-write-optimization.md). Якщо у GraphQL-рядка жодне бізнес-поле
// не змінилось — повний UPSERT пропускаємо (лишається дешевий touch last_seen_at/miss_count),
// щоб не множити Turso "rows written" на 4 (таблиця + 3 індекси) за кожен незмінний рядок.
// `id` НЕ потрібен — filtered_out пишеться у тому ж UPSERT (не окремим UPDATE by id).
const SELECT_EXISTING_FIELDS =
  'olx_id, title, url, price, currency, city, district, seller_type, params, category_id, ' +
  'category_type, photo_url, photo_urls, description, seller_name, contact_name, olx_status, ' +
  'posted_at, last_refresh_at, status, status_source, filtered_out, pros, cons';

/** Розмір чанка для IN-списку (ліміт змінних SQLite — 999). */
const IN_CHUNK = 500;

/**
 * Bulk-завантаження наявних рядків (по olx_id) для злиття COALESCE-полів перед filtered_out.
 * Один запит на чанк замість N×EXISTS+SELECT — на Turso це economія мережевих round-trip.
 */
export async function loadExistingByOlxId(olxIds: number[]): Promise<Map<number, ExistingListingFields>> {
  const map = new Map<number, ExistingListingFields>();
  for (let i = 0; i < olxIds.length; i += IN_CHUNK) {
    const chunk = olxIds.slice(i, i + IN_CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await dbAll<ExistingListingFields & { olx_id: number }>(
      `SELECT ${SELECT_EXISTING_FIELDS} FROM listings WHERE olx_id IN (${placeholders})`,
      chunk,
    );
    for (const r of rows) map.set(r.olx_id, r);
  }
  return map;
}

// district/seller_type/params/description/seller_name/contact_name/olx_status: COALESCE
// на оновленні — якщо новий скан (HTML-fallback) не приносить ці поля (null), не затираємо
// вже зібрані GraphQL-дані.
//
// Статусна логіка (Етап 2, лише @is_graphql=1, тобто дані з GraphQL):
// - miss_count скидається в 0 — оголошення присутнє у видачі цього скану;
// - posted_at/last_refresh_at оновлюються лише з GraphQL (HTML-fallback дат не дає —
//   не затираємо ISO-дати);
// - olx_status ≠ 'active' → миттєвий disable (auto-рядки і manual 'rejected' — факт
//   зникнення сильніший за оцінку), з позначкою в note для ручної перевірки (CLAUDE.md);
// - auto-рядок, що був disabled і знову з'явився живим → auto-reactivate в 'new'.
const UPSERT_SQL = `
  INSERT INTO listings (
    olx_id, search_id, title, url, price, currency, city, district, seller_type, params,
    category_id, category_type,
    photo_url, photo_urls, description, seller_name, contact_name, olx_status, posted_at, last_refresh_at,
    last_seen_at, status, note, filtered_out
  )
  VALUES (
    @olx_id, @search_id, @title, @url, @price, @currency, @city, @district, @seller_type,
    COALESCE(@params, '{}'), @category_id, @category_type,
    @photo_url, @photo_urls, @description, @seller_name, @contact_name, @olx_status,
    @posted_at, @last_refresh_at, datetime('now'),
    CASE WHEN @is_graphql = 1 AND @olx_status_inactive = 1 THEN 'disabled' ELSE 'new' END,
    CASE WHEN @is_graphql = 1 AND @olx_status_inactive = 1 THEN @status_note ELSE '' END,
    @filtered_out
  )
  ON CONFLICT(olx_id) DO UPDATE SET
    title         = excluded.title,
    url           = excluded.url,
    price         = excluded.price,
    currency      = excluded.currency,
    city          = excluded.city,
    district      = COALESCE(excluded.district, district),
    seller_type   = COALESCE(excluded.seller_type, seller_type),
    params        = COALESCE(@params, params, '{}'),
    category_id   = COALESCE(excluded.category_id, category_id),
    category_type = COALESCE(excluded.category_type, category_type),
    photo_url     = excluded.photo_url,
    photo_urls    = COALESCE(excluded.photo_urls, photo_urls),
    description   = COALESCE(excluded.description, description),
    seller_name   = COALESCE(excluded.seller_name, seller_name),
    contact_name  = COALESCE(excluded.contact_name, contact_name),
    olx_status    = COALESCE(excluded.olx_status, olx_status),
    posted_at     = CASE WHEN @is_graphql = 1 THEN excluded.posted_at ELSE posted_at END,
    last_refresh_at = CASE WHEN @is_graphql = 1 THEN excluded.last_refresh_at ELSE last_refresh_at END,
    last_seen_at  = datetime('now'),
    miss_count    = CASE WHEN @is_graphql = 1 THEN 0 ELSE miss_count END,
    status        = CASE
                       WHEN @is_graphql = 1 AND @olx_status_inactive = 1
                            AND (status_source = 'auto' OR status = 'rejected')
                         THEN 'disabled'
                       WHEN @is_graphql = 1 AND @olx_status_inactive = 0
                            AND status_source = 'auto' AND status = 'disabled'
                         THEN 'new'
                       ELSE status
                     END,
    note          = CASE
                       WHEN @is_graphql = 1 AND @olx_status_inactive = 1
                            AND (status_source = 'auto' OR status = 'rejected')
                            AND (note IS NULL OR note NOT LIKE '%' || @status_note || '%')
                         THEN CASE WHEN note IS NULL OR note = '' THEN @status_note
                                   ELSE note || char(10) || @status_note END
                       ELSE note
                     END,
    -- A6 (LLM-аналіз): title/description змінились після аналізу → бейдж «застарілий аналіз».
    -- RHS бере СТАРІ значення рядка (до UPDATE). description-порівняння лише коли новий не NULL
    -- (HTML-fallback опису не дає — COALESCE його не змінює, не позначаємо застарілим хибно).
    analysis_stale = CASE
                       WHEN analysis_at IS NOT NULL
                            AND ( title IS NOT excluded.title
                                  OR (excluded.description IS NOT NULL
                                      AND description IS NOT excluded.description) )
                         THEN 1
                       ELSE analysis_stale
                     END,
    -- filtered_out перерахований у JS (на злитих COALESCE-значеннях) і переданий параметром.
    filtered_out  = @filtered_out
`;

// Дешевий «touch» для GraphQL-рядків без бізнес-змін: оновити лише last_seen_at + скинути
// miss_count (оголошення є у видачі). Throttle once/day — WHERE пропускає рядки, ще «свіжі»
// й уже з miss_count=0 (датою бачено сьогодні), тож для них write взагалі не виконується.
// last_seen_at без індексу (його прибрано) — це 1 table-write/рядок без index-write.
const TOUCH_PREFIX = `UPDATE listings SET last_seen_at = datetime('now'), miss_count = 0 WHERE olx_id IN (`;
const TOUCH_SUFFIX = `) AND (miss_count != 0 OR last_seen_at IS NULL OR last_seen_at < datetime('now', '-1 day'))`;

/**
 * UPSERT-и (у переданому порядку) + дешевий touch незмінних рядків — чанками (dbBatchChunked; кожен чанк —
 * транзакція): upsert по olx_id ідемпотентний, тож частково записаний скан безпечний і кращий за втрачений.
 */
export async function writeScannedListings(upserts: ListingUpsertArgs[], touchOlxIds: number[]): Promise<void> {
  // `{ ...args }` — літерал: інтерфейс ListingUpsertArgs не має індексної сигнатури InArgs.
  const statements: InStatement[] = upserts.map((args) => ({ sql: UPSERT_SQL, args: { ...args } }));
  // Дешевий touch незмінних рядків — чанками (ліміт IN). WHERE у TOUCH_SUFFIX додатково
  // відсіює рядки, ще «свіжі» за last_seen_at (throttle once/day) — для них write не виконується.
  for (let i = 0; i < touchOlxIds.length; i += IN_CHUNK) {
    const chunk = touchOlxIds.slice(i, i + IN_CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');
    statements.push({ sql: `${TOUCH_PREFIX}${placeholders}${TOUCH_SUFFIX}`, args: chunk });
  }
  await dbBatchChunked(statements);
}

/**
 * Які з переданих olx_id уже є в БД — для оцінки «~нових» у звіті аналітичної фази
 * глибокого скану (docs/plans/old/two-phase-deep-scan.md). Батч одним запитом замість N окремих.
 */
export async function selectKnownOlxIds(olxIds: number[]): Promise<Set<number>> {
  if (olxIds.length === 0) return new Set();
  const placeholders = olxIds.map(() => '?').join(', ');
  const rows = await dbAll<{ olx_id: number }>(
    `SELECT olx_id FROM listings WHERE olx_id IN (${placeholders})`,
    olxIds,
  );
  return new Set(rows.map((r) => r.olx_id));
}

// ── Вікно покриття (scanner/listingWrites.ts → applyScanStatuses; рішення — scraper/statusEngine.ts) ──

/**
 * Кандидати вікна покриття: рядки пошуку зі status != 'disabled', відсутні у видачі (`fetchedIds`), і — якщо
 * є нижня межа — з last_refresh_at ≥ windowFloor. Один SELECT.
 */
export async function listCoverageCandidates(
  searchId: number,
  fetchedIds: number[],
  windowFloor: string | null,
): Promise<CoverageCandidate[]> {
  // Динамічні WHERE (наявність windowFloor / fetchedIds) будуємо як SQL+args наперед.
  let candidatesSql: string;
  let candidatesArgs: (number | string)[];
  if (fetchedIds.length === 0) {
    candidatesSql =
      windowFloor === null
        ? `SELECT id, miss_count, status, status_source, note FROM listings
           WHERE search_id = ? AND status != 'disabled'`
        : `SELECT id, miss_count, status, status_source, note FROM listings
           WHERE search_id = ? AND status != 'disabled' AND last_refresh_at >= ?`;
    candidatesArgs = windowFloor === null ? [searchId] : [searchId, windowFloor];
  } else {
    const placeholders = fetchedIds.map(() => '?').join(',');
    candidatesSql =
      windowFloor === null
        ? `SELECT id, miss_count, status, status_source, note FROM listings
           WHERE search_id = ? AND status != 'disabled' AND olx_id NOT IN (${placeholders})`
        : `SELECT id, miss_count, status, status_source, note FROM listings
           WHERE search_id = ? AND status != 'disabled' AND olx_id NOT IN (${placeholders}) AND last_refresh_at >= ?`;
    candidatesArgs =
      windowFloor === null ? [searchId, ...fetchedIds] : [searchId, ...fetchedIds, windowFloor];
  }

  return dbAll<CoverageCandidate>(candidatesSql, candidatesArgs);
}

// Гілка «промах без disable» чіпає ЛИШЕ miss_count — status/note не змінюються, тож не
// тягнемо їх у SET (інакше перезапис індексу idx_listings_search_status на кожному інкременті).
const UPDATE_CANDIDATE_SQL = 'UPDATE listings SET miss_count = ? WHERE id = ?';
// Гілка disable додатково перезаписує olx_status='inactive' — щоб колонка «Активність» у
// таблиці була чесною (інакше лишалося б застигле 'active' від останнього скану, що бачив
// оголошення). docs/plans/old/honest-olx-status.md.
const UPDATE_DISABLED_SQL = `UPDATE listings SET miss_count = ?, status = 'disabled', note = ?, olx_status = 'inactive' WHERE id = ?`;

/**
 * Записати рішення вікна покриття ОДНИМ db.batch (атомарно, як транзакція): `miss_count + 1` неідемпотентне —
 * частковий запис і повтор подвоїли б промах (тому не dbBatchChunked). Порожній набір — без запиту.
 */
export async function applyCoverageMisses(misses: CoverageMiss[]): Promise<void> {
  const statements: { sql: string; args: InValue[] }[] = misses.map((m) =>
    m.disableNote != null
      ? { sql: UPDATE_DISABLED_SQL, args: [m.missCount, m.disableNote, m.id] }
      : { sql: UPDATE_CANDIDATE_SQL, args: [m.missCount, m.id] },
  );
  if (statements.length > 0) await db.batch(statements, 'write');
}

// ── Перерахунок filtered_out після зміни local_filters (services/refilter.ts) ───────────────────

/** Поля активних правил локальних фільтрів + поточний filtered_out. */
export interface RefilterRow {
  id: number;
  price: number | null;
  city: string | null;
  seller_name: string | null;
  pros: string | null;
  cons: string | null;
  category_id: number | null;
  filtered_out: number;
}

export function listRefilterRows(searchId: number): Promise<RefilterRow[]> {
  return dbAll<RefilterRow>(
    // Лише поля активних правил: опис/назва/params великого пошуку — десятки МБ із Turso (S16).
    'SELECT id, price, city, seller_name, pros, cons, category_id, filtered_out FROM listings WHERE search_id = ?',
    [searchId],
  );
}

/** Нові значення filtered_out — batch-ами по ≤BATCH_CHUNK (повторюваний набір, dbBatchChunked). */
export async function updateFilteredOut(changes: { id: number; filteredOut: number }[]): Promise<void> {
  await dbBatchChunked(
    changes.map((c) => ({ sql: 'UPDATE listings SET filtered_out = ? WHERE id = ?', args: [c.filteredOut, c.id] })),
  );
}
