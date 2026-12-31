import {
  countVerifyCandidatesOf,
  listVerifyCandidates,
  markListingAlive,
  markListingDead,
  type VerifyCandidateRow,
} from '../db/repos/listings.js';
import { searchExists } from '../db/repos/searches.js';
import { finishVerifyRun, startVerifyProgress, updateVerifyProgress } from '../db/repos/scanRuns.js';
import { probeListingPage } from '../scraper/verifier.js';
import { interruptibleSleep, randomDelayMs } from '../scraper/utils.js';
import {
  BATCH_PAUSE_MIN_MS,
  BATCH_PAUSE_MAX_MS,
  MIN_DELAY_MS,
  MAX_DELAY_MS,
} from '../scraper/constants.js';
import type { VerifyResult } from '../types.js';
import { withScanRun } from './scanRunLifecycle.js';
import { scanSearchNotFoundMessage } from './searchLoader.js';
import { NotFoundError } from '../errors.js';

/** Сторінок за один verify-прохід (P1+P2 разом) — той самий порядок, що DEEP_SAFETY_CAP. */
const VERIFY_PAGE_CAP = 50;
/** Розмір батчу — як у фетчерах (graphql/fetcher.ts, olxFetcher.ts). */
const VERIFY_BATCH_SIZE = 3;
/**
 * Скільки `403` поспіль зупиняють прохід: OLX (CloudFront) блокує HTML-сторінки з Node
 * (docs/olx-api.md §6, з 2026-10-03) — решта запитів марна (docs/plans/old/verify-403-guard.md, обхід — P-005).
 */
export const VERIFY_BLOCK_STREAK = VERIFY_BATCH_SIZE;
export const VERIFY_BLOCKED_ERROR =
  `OLX блокує сторінки оголошень (HTTP 403) — перевірку зупинено після ${VERIFY_BLOCK_STREAK} спроб, ` +
  'статуси не змінено. Обхід — P-005 (docs/parking.md).';

/**
 * Кандидати verify-проходу (≤ cap, P1 спершу). Реалізація — `docs/plans/old/verify-pass.md` групи B1.
 * `p1Count` — межа фаз (P1 живість / P2 дозаповнення) для прогресу (docs/plans/old/scan-progress-detail.md).
 */
async function loadVerifyCandidates(
  searchId: number,
  cap: number,
): Promise<{ candidates: VerifyCandidateRow[]; p1Count: number }> {
  const p1 = await listVerifyCandidates(searchId, 'liveness', cap);

  if (p1.length >= cap) return { candidates: p1, p1Count: p1.length };

  const p2 = await listVerifyCandidates(searchId, 'backfill', cap - p1.length);

  return { candidates: [...p1, ...p2], p1Count: p1.length };
}

/** Загальна кількість кандидатів verify-проходу (P1+P2, без перетину) — для /stats. */
export async function countVerifyCandidates(searchId: number): Promise<number> {
  const p1 = await countVerifyCandidatesOf(searchId, 'liveness');
  const p2 = await countVerifyCandidatesOf(searchId, 'backfill');
  return p1 + p2;
}

/** Дописує marker у note, якщо його ще немає (ідемпотентність — патерн normalizer.ts). */
function appendVerifyNote(note: string, marker: string): string {
  if (note.includes(marker)) return note;
  return note === '' ? marker : `${note}\n${marker}`;
}

/**
 * Verify-прохід (Етап 2 A3, `docs/plans/old/verify-pass.md`): пряма перевірка сторінок
 * оголошень — живість (P1, давно не бачені) + дозаповнення description/seller_name
 * для рядків за межами вікна пагінації GraphQL (P2). До VERIFY_PAGE_CAP сторінок,
 * батчі по VERIFY_BATCH_SIZE з паузами (як глибокий скан). Прогрес — через
 * scan_runs.requests_done/requests_total (поллінг GET /scan-status).
 *
 * Маркери (docs/olx-api.md §3.4, верифіковано live 2026-06-12): 404|410 → dead;
 * 200 + `ad_description` → alive; інше → unknown (статус не змінюється).
 * `403` VERIFY_BLOCK_STREAK разів поспіль → прохід зупиняється з VERIFY_BLOCKED_ERROR.
 */
export async function runVerify(searchId: number): Promise<VerifyResult> {
  if (!(await searchExists(searchId))) {
    throw new NotFoundError(scanSearchNotFoundMessage(searchId));
  }

  return withScanRun(searchId, 'verify', async (ctx) => {
    const { candidates, p1Count } = await loadVerifyCandidates(searchId, VERIFY_PAGE_CAP);
    const total = candidates.length;
    const p2Count = total - p1Count;
    // Сегментована смуга прогресу має сенс лише коли ОБИДВІ фази мають кандидатів — інакше
    // прохід однофазний і sub_total лишаємо NULL (docs/plans/old/scan-progress-detail.md).
    const hasTwoPhases = p1Count > 0 && p2Count > 0;
    await startVerifyProgress(ctx.runId, total);

    const result: VerifyResult = {
      checked: 0,
      alive: 0,
      dead: 0,
      unknown: 0,
      reactivated: 0,
      disabled_count: 0,
      backfilled: 0,
    };
    const unknownIssues: string[] = [];
    let aborted = false;
    let streak403 = 0;
    let blocked = false;

    for (let i = 0; i < candidates.length; i++) {
      if (ctx.shouldAbort()) {
        aborted = true;
        break;
      }
      const candidate = candidates[i] as VerifyCandidateRow;
      const probe = await probeListingPage(candidate.url);
      result.checked++;
      streak403 = probe.httpStatus === 403 ? streak403 + 1 : 0;

      if (probe.verdict === 'dead') {
        result.dead++;
        if (candidate.status_source === 'auto' || candidate.status === 'rejected') {
          const marker = `auto-disabled: verify http=${probe.httpStatus}`;
          await markListingDead(candidate.id, appendVerifyNote(candidate.note, marker));
          result.disabled_count++;
        }
      } else if (probe.verdict === 'alive') {
        result.alive++;
        const reactivate = candidate.status === 'disabled' && candidate.status_source === 'auto';
        if (reactivate) result.reactivated++;

        const backfillsDescription = candidate.description == null && probe.description != null;
        const backfillsSeller = candidate.seller_name == null && probe.sellerName != null;
        if (backfillsDescription || backfillsSeller) result.backfilled++;

        await markListingAlive({
          id: candidate.id,
          status: reactivate ? 'new' : candidate.status,
          reactivate,
          description: probe.description,
          sellerName: probe.sellerName,
        });
      } else {
        result.unknown++;
        unknownIssues.push(
          `#${candidate.olx_id}: ${probe.httpStatus == null ? 'мережева помилка' : `http=${probe.httpStatus}`}`,
        );
      }

      const phase = i < p1Count ? 'Перевірка живості' : 'Перевірка опису';
      const stage = `${phase} · #${candidate.olx_id} · живих ${result.alive} · мертвих ${result.dead}`;
      await updateVerifyProgress(ctx.runId, {
        done: i + 1,
        stage,
        subDone: hasTwoPhases ? (i < p1Count ? 1 : 2) : null,
        subTotal: hasTwoPhases ? 2 : null,
      });

      if (streak403 >= VERIFY_BLOCK_STREAK) {
        blocked = true;
        break;
      }

      if (i < candidates.length - 1) {
        if ((i + 1) % VERIFY_BATCH_SIZE === 0) {
          await interruptibleSleep(randomDelayMs(BATCH_PAUSE_MIN_MS, BATCH_PAUSE_MAX_MS), ctx.shouldAbort);
        } else {
          await interruptibleSleep(randomDelayMs(MIN_DELAY_MS, MAX_DELAY_MS), ctx.shouldAbort);
        }
      }
    }

    const error = blocked
      ? VERIFY_BLOCKED_ERROR
      : unknownIssues.length > 0
        ? `verify unknown: ${unknownIssues.join('; ')}`
        : null;
    const warning = aborted ? `Зупинено користувачем — перевірено ${result.checked} з ${total}` : null;

    await finishVerifyRun(ctx.runId, {
      finishedAt: new Date().toISOString(),
      checked: result.checked,
      reactivated: result.reactivated,
      disabledCount: result.disabled_count,
      error,
      warning,
    });

    return result;
  });
}
