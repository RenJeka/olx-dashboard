import type { ResultSet } from '@libsql/client';
import { dbGet, dbRun } from '../db.js';
import type { LastScanResponse, ScanProgress } from '../../types.js';

/** Останній запуск будь-якого виду — для поллінгу прогресу глибокого скану. */
export function getLastScanStatus(searchId: number): Promise<Record<string, unknown> | undefined> {
  return dbGet(
    `SELECT id, started_at, finished_at, found, new_count, raw_found, error, requests_done, requests_total,
              fetch_method, kind, stage, sub_done, sub_total
       FROM scan_runs WHERE search_id = ? ORDER BY id DESC LIMIT 1`,
    [searchId],
  );
}

/** Останній збережений аналіз (kind='analyze') з планом. */
export function getLastAnalysisRun(
  searchId: number,
): Promise<{ finished_at: string | null; scan_plan: string } | undefined> {
  return dbGet<{ finished_at: string | null; scan_plan: string }>(
    `SELECT finished_at, scan_plan FROM scan_runs
       WHERE search_id = ? AND kind = 'analyze' AND scan_plan IS NOT NULL
       ORDER BY id DESC LIMIT 1`,
    [searchId],
  );
}

/** Останній не-аналітичний скан — для панелі дій. */
export function getLastScanSummary(searchId: number): Promise<NonNullable<LastScanResponse['last_scan']> | undefined> {
  return dbGet<NonNullable<LastScanResponse['last_scan']>>(
    `SELECT kind, started_at, finished_at, found, new_count, raw_found, disabled_count, error, warning
       FROM scan_runs WHERE search_id = ? AND kind != 'analyze' ORDER BY id DESC LIMIT 1`,
    [searchId],
  );
}

// ── Життєвий цикл запуску скану (scanner/scanRunLifecycle.ts, scanFinalize.ts, analyzeScan.ts, verifyScan.ts) ──

const INSERT_RUN_SQL = 'INSERT INTO scan_runs (search_id, started_at, kind) VALUES (?, ?, ?)';

/** Новий запуск → його id. */
export async function insertScanRun(searchId: number, startedAt: string, kind: string): Promise<number> {
  return Number((await dbRun(INSERT_RUN_SQL, [searchId, startedAt, kind])).lastInsertRowid);
}

// Unified SQL: `fetch_method` — через COALESCE (analyze не має його, решта scan-видів мають).
// `stage` завжди перезаписується (транзієнтний текст).
const UPDATE_PROGRESS_SQL = `UPDATE scan_runs SET
     requests_done = ?,
     requests_total = COALESCE(?, requests_total),
     fetch_method = COALESCE(?, fetch_method),
     stage = ?,
     sub_done = COALESCE(?, sub_done),
     sub_total = COALESCE(?, sub_total)
   WHERE id = ?`;

/** Прогрес запуску; відсутні `total`/`method`/`sub*` лишають попередні значення. */
export function updateScanProgress(runId: number, p: ScanProgress): Promise<ResultSet> {
  return dbRun(UPDATE_PROGRESS_SQL, [
    p.done,
    p.total ?? null,
    p.method ?? null,
    p.stage ?? null,
    p.subDone ?? null,
    p.subTotal ?? null,
    runId,
  ]);
}

const FINALIZE_ERROR_SQL = `UPDATE scan_runs SET finished_at = ?, error = ?,
     stage = NULL, sub_done = NULL, sub_total = NULL WHERE id = ?`;

/** Завершити запуск помилкою (транзієнтний прогрес прибирається). */
export async function finishScanRunWithError(runId: number, finishedAt: string, error: string): Promise<void> {
  await dbRun(FINALIZE_ERROR_SQL, [finishedAt, error, runId]);
}

const CLOSE_INTERRUPTED_SQL = `UPDATE scan_runs SET finished_at = ?, error = ?,
     stage = NULL, sub_done = NULL, sub_total = NULL WHERE finished_at IS NULL`;

/** Закрити всі незавершені запуски з помилкою → скільки закрито. */
export async function closeUnfinishedScanRuns(finishedAt: string, error: string): Promise<number> {
  return (await dbRun(CLOSE_INTERRUPTED_SQL, [finishedAt, error])).rowsAffected;
}

const FINALIZE_SUCCESS_SQL = `UPDATE scan_runs SET finished_at = ?, found = ?, new_count = ?, raw_found = ?, disabled_count = ?, warning = ?, error = NULL,
     stage = NULL, sub_done = NULL, sub_total = NULL WHERE id = ?`;

/** Підсумок успішного (зокрема зупиненого) скану. */
export async function finishScanRun(
  runId: number,
  s: { finishedAt: string; found: number; newCount: number; rawFound: number | null; disabledCount: number; warning: string | null },
): Promise<void> {
  await dbRun(FINALIZE_SUCCESS_SQL, [s.finishedAt, s.found, s.newCount, s.rawFound, s.disabledCount, s.warning, runId]);
}

const FINALIZE_ANALYZE_SQL = `UPDATE scan_runs SET finished_at = ?, found = 0, new_count = 0, warning = ?, scan_plan = ?, error = NULL,
     stage = NULL, sub_done = NULL, sub_total = NULL WHERE id = ?`;

/** Завершити аналітичний запуск: план (JSON) зберігається для GET /last-analysis. */
export async function finishAnalyzeRun(
  runId: number,
  finishedAt: string,
  warning: string | null,
  scanPlanJson: string,
): Promise<void> {
  await dbRun(FINALIZE_ANALYZE_SQL, [finishedAt, warning, scanPlanJson, runId]);
}

/** Останній завершений не-аналітичний скан із підсумком — калібрування звіту аналізу. */
export function getLastFinishedScanCounts(
  searchId: number,
): Promise<{ raw_found: number | null; found: number | null } | undefined> {
  return dbGet<{ raw_found: number | null; found: number | null }>(
    `SELECT raw_found, found FROM scan_runs
       WHERE search_id = ? AND kind != 'analyze' AND finished_at IS NOT NULL AND found IS NOT NULL
       ORDER BY finished_at DESC LIMIT 1`,
    [searchId],
  );
}

/** Час завершення останнього збереженого аналізу (без самого плану). */
export function getLastAnalysisFinishedAt(searchId: number): Promise<{ finished_at: string | null } | undefined> {
  return dbGet<{ finished_at: string | null }>(
    `SELECT finished_at FROM scan_runs
       WHERE search_id = ? AND kind = 'analyze' AND scan_plan IS NOT NULL
       ORDER BY id DESC LIMIT 1`,
    [searchId],
  );
}

/** Старт verify-проходу: лічильник із нуля, total — кількість кандидатів. */
export async function startVerifyProgress(runId: number, total: number): Promise<void> {
  await dbRun('UPDATE scan_runs SET requests_done = 0, requests_total = ? WHERE id = ?', [total, runId]);
}

const UPDATE_VERIFY_PROGRESS_SQL = `UPDATE scan_runs SET requests_done = ?, stage = ?, sub_done = ?, sub_total = ? WHERE id = ?`;

/** Прогрес verify-проходу (пишеться після кожної проби). */
export async function updateVerifyProgress(
  runId: number,
  p: { done: number; stage: string; subDone: number | null; subTotal: number | null },
): Promise<void> {
  await dbRun(UPDATE_VERIFY_PROGRESS_SQL, [p.done, p.stage, p.subDone, p.subTotal, runId]);
}

const FINALIZE_VERIFY_SQL = `UPDATE scan_runs SET finished_at = ?, found = ?, new_count = ?, disabled_count = ?, error = ?, warning = ?,
     stage = NULL, sub_done = NULL, sub_total = NULL WHERE id = ?`;

/** Підсумок verify-проходу: found — перевірено, new_count — реактивовано. */
export async function finishVerifyRun(
  runId: number,
  s: { finishedAt: string; checked: number; reactivated: number; disabledCount: number; error: string | null; warning: string | null },
): Promise<void> {
  await dbRun(FINALIZE_VERIFY_SQL, [s.finishedAt, s.checked, s.reactivated, s.disabledCount, s.error, s.warning, runId]);
}
