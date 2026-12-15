// Фільтр релевантності: спільний вхід маршрутів (цільовий товар, синоніми, оголошення, пре-фільтр) і мерж
// ручного імпорту. Сама класифікація — analysis/relevance.ts (LLM) і analysis/jevEngine.ts (Jev).
import { parseRelevanceResponse, prefilterCandidates } from '../analysis/relevance.js';
import { toPromptListing } from '../analysis/promptData.js';
import type { PromptListing } from '../analysis/prompts.js';
import { getRelevanceAliases, getRelevanceTarget, listAnalysisListings } from '../db/repos/analysis.js';
import { BadRequestError, errorMessage } from '../errors.js';
import type { RelevanceItem } from '../types.js';

/** Цільовий товар: із запиту без зайвих пробілів, інакше збережений (фолбек — query). */
export async function resolveRelevanceTarget(searchId: number, raw?: string): Promise<string> {
  return (raw ?? '').trim() || (await getRelevanceTarget(searchId));
}

/** Вхід фільтра: оголошення пошуку, синоніми query й розбивка пре-фільтра на кандидатів для AI і відсіяних. */
export interface RelevanceScope {
  aliases: string[];
  listings: PromptListing[];
  candidates: PromptListing[];
  rejected: RelevanceItem[];
}

/** Оголошення `ids` (порожній — усі) з синонімами query; два читання БД. */
export async function loadRelevanceScope(searchId: number, target: string, ids: number[]): Promise<RelevanceScope> {
  const aliases = await getRelevanceAliases(searchId);
  const listings = (await listAnalysisListings(searchId, ids)).map(toPromptListing);
  return { aliases, listings, ...prefilterCandidates(target, listings, aliases) };
}

/**
 * Парс вставленої відповіді (не JSON → 400) і мерж за id. Порядок: накопичене → відсіяні пре-фільтром (їх немає
 * у ZIP/відповіді) → вердикти AI (останні перемагають).
 */
export function mergeRelevanceImport(raw: string, accumulated: unknown, scope: RelevanceScope): RelevanceItem[] {
  let parsed: RelevanceItem[];
  try {
    parsed = parseRelevanceResponse(raw, scope.listings.map((l) => l.id));
  } catch (err) {
    throw new BadRequestError(errorMessage(err));
  }
  const byId = new Map<number, RelevanceItem>();
  for (const item of Array.isArray(accumulated) ? (accumulated as RelevanceItem[]) : []) byId.set(item.id, item);
  for (const item of scope.rejected) byId.set(item.id, item);
  for (const item of parsed) byId.set(item.id, item);
  return Array.from(byId.values());
}
