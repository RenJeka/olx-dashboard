import {
  closeUnfinishedScanRuns,
  finishScanRunWithError,
  insertScanRun,
  updateScanProgress,
} from '../db/repos/scanRuns.js';
import { logError } from '../logger.js';
import type { ScanProgress } from '../types.js';
import { abortFlags } from './abortControl.js';
import { acquireKeepAlive } from './keepAlive.js';

/**
 * Контекст, доступний бізнес-логіці всередині `withScanRun`.
 * Lifecycle (створення запису, abort, прогрес, error-handling) керується обгорткою.
 */
export interface ScanRunContext {
  runId: number;
  shouldAbort: () => boolean;
  onProgress: (p: ScanProgress) => void;
}

// Мін. інтервал між записами прогресу в БД (поллінг фронту — 1.5 с, частіше писати немає сенсу).
const PROGRESS_WRITE_THROTTLE_MS = 1000;

/** Текст помилки скану, який обірвався разом із процесом сервера (засинання/рестарт Render). */
export const INTERRUPTED_SCAN_ERROR =
  'Скан перервано: процес сервера зупинився (засинання або рестарт). Зібране до обриву збережено.';

/**
 * Закрити скани, що лишились без finished_at після зупинки процесу (docs/plans/old/scan-keepalive.md).
 * Викликається на старті сервера (не CLI): у цей момент жоден скан цього процесу ще не йде.
 * Повертає кількість закритих.
 */
export async function closeInterruptedScanRuns(): Promise<number> {
  return closeUnfinishedScanRuns(new Date().toISOString(), INTERRUPTED_SCAN_ERROR);
}

/**
 * Обгортка lifecycle для scan_runs: створює запис, налаштовує abort/progress,
 * записує помилку при збої, прибирає прапорець abort у finally.
 *
 * Вся бізнес-логіка виконується у `body(ctx)` — обгортка гарантує коректний
 * teardown незалежно від результату.
 */
export async function withScanRun<T>(
  searchId: number,
  kind: string,
  body: (ctx: ScanRunContext) => Promise<T>,
): Promise<T> {
  abortFlags.set(searchId, false);
  const shouldAbort = (): boolean => abortFlags.get(searchId) === true;

  let runId: number;
  try {
    runId = await insertScanRun(searchId, new Date().toISOString(), kind);
  } catch (err) {
    // Запис запуску не вдався (БД недоступна) — тіло не почнеться і finally нижче не спрацює:
    // знімаємо прапорець тут, інакше isAnyScanRunning() лишався б true до рестарту процесу (B2).
    abortFlags.delete(searchId);
    throw err;
  }

  // Прогрес — best-effort: callback лишається синхронним (void), запис fire-and-forget із
  // ковтанням помилки. Деталі прогресу косметичні (поллінг scan-status раз на 1.5 с), тож
  // тротлимо записи ≥ PROGRESS_WRITE_THROTTLE_MS — інакше глибокий скан робить десятки-сотні
  // зайвих UPDATE до Turso. Фінальний стан фіксує окремий finalize-запис після завершення body.
  let lastWriteAt = 0;
  const onProgress = (p: ScanProgress): void => {
    const now = Date.now();
    if (now - lastWriteAt < PROGRESS_WRITE_THROTTLE_MS) return;
    lastWriteAt = now;
    void updateScanProgress(runId, p).catch(() => {});
  };

  // Не дати free-інстансу Render заснути посеред довгого скану.
  const releaseKeepAlive = acquireKeepAlive();

  try {
    return await body({ runId, shouldAbort, onProgress });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Центральна точка збою скану: у технічний журнал зі stack і прив'язкою до run
    // (scan_runs.error нижче зберігає лише текст — доменний підсумок).
    logError('scanner', `${kind}-scan run#${runId}`, err, { searchId, runId, kind });
    await finishScanRunWithError(runId, new Date().toISOString(), message);
    throw err;
  } finally {
    releaseKeepAlive();
    abortFlags.delete(searchId);
  }
}
