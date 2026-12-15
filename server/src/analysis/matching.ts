// Авто matching LLM-рушієм: оголошення чанками по AUTO_CHUNK_SIZE → модель → парс із перевіркою evidence.
// Поруч — runRelevance (relevance.ts) і runJevMatching (jevEngine.ts). НЕ пише в БД.
import type { ListingRow } from '../db/repos/analysis.js';
import type { AnalysisMode, AnalyzeResponse, CriterionGroup } from '../types.js';
import { runBatched } from '../utils.js';
import { AUTO_CHUNK_SIZE } from './constants.js';
import { ask, type AskOptions } from './llm.js';
import { parseMatchingResponse } from './parse.js';
import { descriptionMap, toPromptListing } from './promptData.js';
import { buildMatchingPrompt } from './prompts.js';

/** Мінуси/плюси режиму для оголошень; збій чанку — у `errors`, решта результатів лишається. */
export function runMatching(
  criteria: CriterionGroup[],
  mode: AnalysisMode,
  listings: ListingRow[],
  options: AskOptions = {},
): Promise<AnalyzeResponse> {
  const descriptions = descriptionMap(listings);
  return runBatched(listings, AUTO_CHUNK_SIZE, async (batch) => {
    const raw = await ask(buildMatchingPrompt(criteria, batch.map(toPromptListing), mode), options);
    return parseMatchingResponse(raw, descriptions, criteria);
  });
}
