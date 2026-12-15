import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk } from './keys';
import { api, apiBlob } from './base';
import { downloadBlob } from '../utils/download';
import { runInChunks } from '../utils/array';
import { COMMIT_CHUNK, RARE_DATA_STALE_TIME_MS } from '../constants';
import type {
  AnalysisStatus,
  AnalysisEngine,
  AnalysisMode,
  AnalyzeResponse,
  AnalyzedListing,
  CommitItem,
  CriteriaMerge,
  CriteriaResponse,
  CriterionGroup,
  GroupSuggestion,
  RemapCriteriaResult,
} from '../types';

/** Статус авто-режиму (наявність ключа OpenRouter) + дефолтна модель. */
export function useAnalysisStatus() {
  return useQuery({
    queryKey: qk.analysisStatus(),
    queryFn: () => api<AnalysisStatus>('/api/analysis/status'),
    staleTime: RARE_DATA_STALE_TIME_MS,
  });
}

/** Категорії критеріїв пошуку (cons/pros; docs/plans/old/criteria-categories.md). */
export function useSavedCriteria(searchId: number | null) {
  return useQuery({
    queryKey: qk.criteria(searchId),
    queryFn: () => api<CriteriaResponse>(`/api/searches/${searchId}/criteria`),
    enabled: searchId != null,
  });
}

/** Авто-генерація критеріїв (OpenRouter). */
export function useGenerateCriteria() {
  return useMutation({
    mutationFn: ({
      searchId,
      mode,
      sampleSize,
      model,
      reasoning,
      extra,
    }: {
      searchId: number;
      mode: AnalysisMode;
      sampleSize?: number;
      model?: string;
      reasoning?: boolean;
      extra?: string;
    }) =>
      api<{ criteria: string[] }>(`/api/searches/${searchId}/criteria/generate`, {
        method: 'POST',
        json: { mode, sampleSize, model, reasoning, extra },
      }),
  });
}

/** Автогрупування (LLM): пропозиції, які критерії режиму об'єднати. НЕ зберігає. */
export function useSuggestGroups() {
  return useMutation({
    mutationFn: ({
      searchId,
      mode,
      model,
      reasoning,
    }: {
      searchId: number;
      mode: AnalysisMode;
      model?: string;
      reasoning?: boolean;
    }) =>
      api<{ groups: GroupSuggestion[] }>(`/api/searches/${searchId}/criteria/group-suggest`, {
        method: 'POST',
        json: { mode, model, reasoning },
      }),
  });
}

/** Готовий промпт генерації критеріїв (ручний режим). */
export function fetchCriteriaPrompt(searchId: number, mode: AnalysisMode, extra?: string): Promise<{ prompt: string }> {
  const q = new URLSearchParams({ mode });
  if (extra) q.set('extra', extra);
  return api<{ prompt: string }>(`/api/searches/${searchId}/criteria/prompt?${q.toString()}`);
}

/** Парс вставленої відповіді з критеріями. */
export function useImportCriteria() {
  return useMutation({
    mutationFn: ({ searchId, mode, raw }: { searchId: number; mode: AnalysisMode; raw: string }) =>
      api<{ criteria: string[] }>(`/api/searches/${searchId}/criteria/import`, {
        method: 'POST',
        json: { mode, raw },
      }),
  });
}

/** Зберегти список категорій режиму цілком (вмик/вимк, додані, вийнятий синонім). Оголошень не чіпає. */
export function useSaveCriteria() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ searchId, cons, pros }: { searchId: number; cons?: CriterionGroup[]; pros?: CriterionGroup[] }) =>
      api<CriteriaResponse>(`/api/searches/${searchId}/criteria`, {
        method: 'PUT',
        json: { cons, pros },
      }),
    onSuccess: (data, { searchId }) => qc.setQueryData(qk.criteria(searchId), data),
  });
}

/**
 * Об'єднати / перейменувати (`to` — назва) або видалити (`to = null`) формулювання: категорії + пункти в
 * оголошеннях і локальних фільтрах (`listings: false` — видалити лише зі списку). `merges` — кілька
 * об'єднань одним запитом (автогрупування); тоді `from`/`to` не передаються.
 */
export function useRemapCriteria() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      searchId,
      mode,
      from,
      to,
      listings,
      merges,
    }: {
      searchId: number;
      mode: AnalysisMode;
      from?: string[];
      to?: string | null;
      listings?: boolean;
      merges?: CriteriaMerge[];
    }) =>
      api<RemapCriteriaResult>(`/api/searches/${searchId}/criteria/remap`, {
        method: 'POST',
        json: { mode, from, to, listings, merges },
      }),
    onSuccess: (data, { searchId }) => {
      // Відповідь remap — без `category`: зберегти її з кешу (інакше рядок категорії зникне до перезапиту).
      qc.setQueryData<CriteriaResponse>(qk.criteria(searchId), (prev) => ({
        ...data.criteria,
        category: prev?.category ?? null,
      }));
      qc.invalidateQueries({ queryKey: qk.listings(searchId) });
      qc.invalidateQueries({ queryKey: qk.filterOptions(searchId) });
      qc.invalidateQueries({ queryKey: qk.searches() });
    },
  });
}

/** Авто matching (чанки на сервері). НЕ пише в БД — повертає результат для перевірки. */
export function useAnalyze() {
  return useMutation({
    mutationFn: ({
      searchId,
      mode,
      ids,
      model,
      reasoning,
      engine,
      threshold,
    }: {
      searchId: number;
      mode: AnalysisMode;
      ids: number[];
      model?: string;
      reasoning?: boolean;
      engine?: AnalysisEngine;
      /** Поріг Jev (лише для engine='jev'). */
      threshold?: number;
    }) =>
      api<AnalyzeResponse>(`/api/searches/${searchId}/analyze`, {
        method: 'POST',
        json: { mode, ids, model, reasoning, engine, threshold },
      }),
  });
}

/** Завантажує ZIP-пакет ручного режиму (prompt.txt + descriptions/chunk-NNN.json) через blob. */
export async function fetchAnalyzePackageZip(
  searchId: number,
  mode: AnalysisMode,
  ids: number[],
): Promise<void> {
  // POST (не GET): тисячі ids у query-рядку перевищують ліміт довжини заголовків (431).
  const blob = await apiBlob(`/api/searches/${searchId}/analyze/package.zip`, {
    method: 'POST',
    json: { mode, ids },
  });
  downloadBlob(blob, `analysis-${mode}-search-${searchId}.zip`);
}

/** Парс однієї вставленої відповіді matching + мерж у накопичене. */
export function useImportAnalysis() {
  return useMutation({
    mutationFn: ({
      searchId,
      mode,
      raw,
      accumulated,
    }: {
      searchId: number;
      mode: AnalysisMode;
      raw: string;
      accumulated: AnalyzedListing[];
    }) =>
      api<AnalyzeResponse>(`/api/searches/${searchId}/analyze/import`, {
        method: 'POST',
        json: { mode, raw, accumulated },
      }),
  });
}

/**
 * Запис результату аналізу у БД порціями по COMMIT_CHUNK (з боку клієнта); `onProgress` — скільки записано.
 * Кеш таблиці й варіантів фільтрів інвалідується один раз після всіх порцій (і після збою — частину вже записано).
 */
export function useCommitAnalysis() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      mode,
      items,
      model,
      source,
      merge,
      onProgress,
    }: {
      searchId: number;
      mode: AnalysisMode;
      items: CommitItem[];
      model?: string;
      source: 'api' | 'import';
      merge: 'append' | 'replace';
      onProgress?: (done: number) => void;
    }) => {
      await runInChunks(
        items,
        COMMIT_CHUNK,
        (batch) =>
          api<{ updated: number }>('/api/listings/analyze/commit', {
            method: 'POST',
            json: { mode, items: batch, model, source, merge },
          }),
        onProgress,
      );
    },
    // Повернений проміс: виклик завершується після перезапиту (тост «збережено» — уже з новими даними).
    onSettled: (_data, _err, { searchId }) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: qk.listings(searchId) }),
        // Плюси/мінуси для фільтрів живуть у FilterOptions.
        qc.invalidateQueries({ queryKey: qk.filterOptions(searchId) }),
      ]),
  });
}

/** Завантажує файл експорту превʼю (xlsx | json) через blob. */
export async function exportPreview(
  searchId: number,
  mode: AnalysisMode,
  format: 'xlsx' | 'json',
  rows: { id: number; criteria: string[] }[],
): Promise<void> {
  const blob = await apiBlob(`/api/searches/${searchId}/analyze/export`, {
    method: 'POST',
    json: { format, mode, rows },
  });
  downloadBlob(blob, `analysis-${mode}.${format}`);
}
