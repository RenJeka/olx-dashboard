import { GraphqlOlxFetcher } from '../scraper/graphql/index.js';
import { HtmlOlxFetcher } from '../scraper/olxFetcher.js';
import { logError } from '../logger.js';
import { interruptibleSleep, randomDelayMs } from '../scraper/utils.js';
import {
  BATCH_PAUSE_MIN_MS,
  BATCH_PAUSE_MAX_MS,
  HTML_FALLBACK_ENABLED,
} from '../scraper/constants.js';
import type {
  SearchConfig,
  RawListing,
  FetchOptions,
  ScanProgress,
} from '../types.js';
import { dedupeQueries } from './searchLoader.js';

export const graphqlFetcher = new GraphqlOlxFetcher();
export const htmlFetcher = new HtmlOlxFetcher();

/**
 * Нота порятунку варіанта (docs/plans/old/scan-failure-recovery.md): збій пізнього варіанта
 * (синоніма) завершує скан достроково, зібране попередніми варіантами лишається в БД.
 * Спільна для звичайного (`fetchAllQueries`) і планового (`runDeepScanFromPlan`) сканів,
 * щоб текст warning був однаковий.
 */
export function variantFailureNote(variant: string, message: string): string {
  return `«${variant}»: збій (${message}) — скан завершено достроково, зібране попередніми варіантами збережено`;
}

// ── Спільні шматки циклів варіантів запиту (docs/plans/refactor-clean-architecture.md, 5.2) ──────
// Звичайний скан із синонімами (`fetchAllQueries`), аналіз (`analyzeScan`) і глибокий скан за планом
// (`runDeepScanFromPlan`) мають власні цикли: вони різняться прогресом, перевіркою «Зупинити» й обробкою
// збою варіанта. Спільне — тексти нот і етапів, пауза між варіантами та злиття видач по olxId.

/** Перша нота скану з кількома варіантами запиту. */
export function multiQueryNote(count: number): string {
  return `multi-query: ${count} варіантів запиту змерджено`;
}

/** Остання нота скану з кількома варіантами: union видач не дає вікна покриття. */
export const UNION_COVERAGE_NOTE = 'вікно покриття пропущено (union кількох видач)';

/** Етап прогресу варіанта: `«label» «варіант» (i/n)` + етап фетчера через « · ». */
export function variantStage(label: string, variant: string, index: number, count: number, stage?: string): string {
  return `${label} «${variant}» (${index + 1}/${count})${stage ? ` · ${stage}` : ''}`;
}

/**
 * Ввічлива пауза між варіантами запиту (як між батчами глибокого скану): етап «Пауза між <between> ~Nс»
 * у прогрес, далі сон, який перериває «Зупинити».
 */
export async function pauseBetweenVariants(pause: {
  /** Кого розділяє пауза, в орудному відмінку: «синонімами», «варіантами». */
  between: string;
  done: number;
  index: number;
  count: number;
  onProgress?: (p: ScanProgress) => void;
  shouldAbort?: () => boolean;
}): Promise<void> {
  const delay = randomDelayMs(BATCH_PAUSE_MIN_MS, BATCH_PAUSE_MAX_MS);
  pause.onProgress?.({
    done: pause.done,
    stage: `Пауза між ${pause.between} ~${Math.round(delay / 1000)}с`,
    subDone: pause.index + 1,
    subTotal: pause.count,
  });
  await interruptibleSleep(delay, pause.shouldAbort);
}

/** Злиття видач кількох варіантів по olxId + сумарні лічильники. */
export class MergedVariants {
  readonly byOlxId = new Map<number, RawListing>();
  requestsUsed = 0;
  /** Сирих оголошень до дедупу між варіантами. */
  rawTotal = 0;
  /** Чи вичерпано видачу КОЖНОГО варіанта. */
  exhausted = true;
  bucketsUsed = 0;

  add(raw: RawListing[], result: { requestsUsed: number; exhausted: boolean; bucketsUsed?: number }): void {
    for (const item of raw) this.byOlxId.set(item.olxId, item);
    this.requestsUsed += result.requestsUsed;
    this.rawTotal += raw.length;
    if (!result.exhausted) this.exhausted = false;
    if (result.bucketsUsed) this.bucketsUsed += result.bucketsUsed;
  }
}

/** Текст помилки скану, коли GraphQL упав, а HTML-fallback вимкнено (HTML_FALLBACK_ENABLED). */
export function htmlFallbackDisabledMessage(graphqlMessage: string): string {
  return `graphql failed: ${graphqlMessage}; html fallback вимкнено (OLX відповідає 403)`;
}

/**
 * Викликає GraphqlOlxFetcher; якщо він кидає помилку — fallback на HtmlOlxFetcher
 * (лише коли HTML_FALLBACK_ENABLED; інакше — помилка з причиною GraphQL).
 * Якщо впав і fallback — кидає об'єднану помилку (обидва методи недоступні).
 */
export async function fetchWithFallback(
  search: SearchConfig,
  options?: FetchOptions,
): Promise<{
  raw: RawListing[];
  visibleTotalCount: number | null;
  note: string | null;
  requestsUsed: number;
  exhausted: boolean;
  usedGraphql: boolean;
  /** Частковий результат (warning фетчера, напр. «window cap hit») — покриття неповне. */
  partial: boolean;
  /** Кількість цінових бакетів split-скану (>1 — було розбиття); undefined для не-deep/HTML. */
  bucketsUsed?: number;
  /** Сирих оголошень до cross-variant дедупу (для прозорості «злито дублів»). */
  rawCount: number;
  /** Скан перервано через FetchOptions.shouldAbort (кнопка «Зупинити»). */
  aborted: boolean;
}> {
  try {
    // Глибокий скан — оркестратор із авто-розбиттям по ціні (docs/plans/old/price-range-split.md);
    // звичайний — один прохід. HTML-fallback не розбивається (немає visible_total_count).
    const onGraphqlProgress: FetchOptions['onProgress'] | undefined = options?.onProgress
      ? (p: ScanProgress) => options.onProgress!({ ...p, method: p.method ?? 'GraphQL' })
      : undefined;
    const result = options?.deep
      ? await graphqlFetcher.fetchSearchSplit(search, { ...options, onProgress: onGraphqlProgress })
      : await graphqlFetcher.fetchSearch(search, { ...options, onProgress: onGraphqlProgress });
    return {
      raw: result.listings,
      visibleTotalCount: result.visibleTotalCount,
      note: result.warning ?? null,
      requestsUsed: result.requestsUsed,
      exhausted: result.exhausted,
      usedGraphql: true,
      partial: result.warning != null,
      bucketsUsed: result.bucketsUsed,
      rawCount: result.listings.length,
      aborted: result.aborted ?? false,
    };
  } catch (graphqlErr) {
    const graphqlMessage =
      graphqlErr instanceof Error ? graphqlErr.message : String(graphqlErr);
    if (!HTML_FALLBACK_ENABLED) throw new Error(htmlFallbackDisabledMessage(graphqlMessage));

    try {
      const result = await htmlFetcher.fetchSearch(search, {
        ...options,
        onProgress: options?.onProgress
          ? (p: ScanProgress) => options.onProgress!({ ...p, method: 'HTML' })
          : undefined,
      });
      const notes = [`graphql failed: ${graphqlMessage}; fallback html OK`];
      if (result.warning) notes.push(result.warning);
      return {
        raw: result.listings,
        visibleTotalCount: result.visibleTotalCount,
        note: notes.join('; '),
        requestsUsed: result.requestsUsed,
        exhausted: result.exhausted,
        usedGraphql: false,
        partial: result.warning != null,
        rawCount: result.listings.length,
        aborted: result.aborted ?? false,
      };
    } catch (htmlErr) {
      const htmlMessage = htmlErr instanceof Error ? htmlErr.message : String(htmlErr);
      throw new Error(
        `graphql failed: ${graphqlMessage}; html fallback failed: ${htmlMessage}`,
      );
    }
  }
}

/**
 * Сканує основний query + усі синоніми (docs/plans/old/search-synonyms.md), зливає видачі по
 * olxId. 1 query (без синонімів) — без змін поведінки, делегує fetchWithFallback напряму.
 * >1 query — завжди partial=true: union кількох незалежних видач не відсортований глобально
 * за last_refresh, тож вікно покриття statusEngine (CLAUDE.md) застосовувати небезпечно —
 * той самий принцип, що й у split-скані (graphqlOlxFetcher.fetchSearchSplit).
 */
export async function fetchAllQueries(
  search: SearchConfig,
  options?: FetchOptions,
): ReturnType<typeof fetchWithFallback> {
  const variants = dedupeQueries([search.query, ...(search.querySynonyms ?? [])]);

  if (variants.length <= 1) {
    return fetchWithFallback(search, options);
  }

  const merged = new MergedVariants();
  let usedGraphql = true;
  let aborted = false;
  const notes: string[] = [multiQueryNote(variants.length)];

  // Прогрес — кумулятивний офсет (точний total невідомий до завершення всіх варіантів).
  // `maxTotal` тримаємо монотонно-незменшуваним і завжди ≥ `done`, щоб праве число лічильника
  // не стрибало вниз і не опускалося нижче лівого, коли черговий варіант дрібний або фаза
  // бісекції не дає `total` (інакше — баг «103/3», docs/plans/old/scan-progress-detail.md).
  let doneOffset = 0;
  let totalOffset = 0;
  let maxTotal = 0;

  for (let vi = 0; vi < variants.length; vi++) {
    const variant = variants[vi] as string;
    const variantSearch: SearchConfig = { ...search, query: variant };
    const onVariantProgress: FetchOptions['onProgress'] | undefined = options?.onProgress
      ? (p: ScanProgress) => {
          const done = doneOffset + p.done;
          const candidate = p.total != null ? totalOffset + p.total : 0;
          maxTotal = Math.max(maxTotal, candidate, done);
          options.onProgress!({
            done,
            // maxTotal=0 на старті (фаза зондування, ще немає реального total) НЕ пишемо як 0:
            // інакше requests_total=0 → 0/0=NaN у прогрес-барі фронту (Uncaught Zag error, що
            // зависав сторінку). undefined → COALESCE лишає NULL → UI показує «Підготовка…».
            total: maxTotal > 0 ? maxTotal : undefined,
            method: p.method,
            stage: variantStage('Синонім', variant, vi, variants.length, p.stage),
            subDone: vi + 1,
            subTotal: variants.length,
          });
        }
      : undefined;

    let result: Awaited<ReturnType<typeof fetchWithFallback>>;
    try {
      result = await fetchWithFallback(variantSearch, { ...options, onProgress: onVariantProgress });
    } catch (err) {
      // Збій пізнього варіанта (напр. анти-бот OLX після сотень запитів: GraphQL 403 і
      // HTML-fallback теж упав) НЕ валить скан — усе зібране попередніми варіантами
      // зберігається, скан завершується достроково з warning
      // (docs/plans/old/scan-failure-recovery.md). Перший варіант без даних → чесна помилка.
      if (merged.byOlxId.size === 0) throw err;
      const message = err instanceof Error ? err.message : String(err);
      logError('scanner', `variant «${variant}» ${vi + 1}/${variants.length}`, err, {
        searchId: search.id,
        collectedSoFar: merged.byOlxId.size,
      });
      notes.push(variantFailureNote(variant, message));
      break;
    }

    // Інкрементальне збереження після кожного варіанта (покриває HTML-fallback і звичайні
    // скани, де фетчер не флашить сам) — persister дедуплікує вже збережене.
    await options?.onListings?.(result.raw);
    merged.add(result.raw, result);
    if (!result.usedGraphql) usedGraphql = false;
    if (result.note) notes.push(`«${variant}»: ${result.note}`);

    doneOffset += result.requestsUsed;
    totalOffset += Math.max(result.requestsUsed, 1);

    // Зупинено користувачем — решту синонімів не скануємо, повертаємо вже зібране.
    if (result.aborted) {
      aborted = true;
      break;
    }

    // Ввічливість між варіантами синонімів — як пауза між батчами глибокого скану.
    if (vi < variants.length - 1) {
      await pauseBetweenVariants({
        between: 'синонімами',
        done: doneOffset,
        index: vi,
        count: variants.length,
        onProgress: options?.onProgress,
        shouldAbort: options?.shouldAbort,
      });
    }
  }

  notes.push(UNION_COVERAGE_NOTE);

  return {
    raw: [...merged.byOlxId.values()],
    // Об'єднана видача кількох незалежних запитів — visible_total_count окремого
    // запиту тут не репрезентативний (перетин/розбіжність неконтрольована).
    visibleTotalCount: null,
    note: notes.join('; '),
    requestsUsed: merged.requestsUsed,
    exhausted: merged.exhausted,
    usedGraphql,
    partial: true,
    bucketsUsed: merged.bucketsUsed > 0 ? merged.bucketsUsed : undefined,
    rawCount: merged.rawTotal,
    aborted,
  };
}
