import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk } from './keys';
import { api, apiBlob } from './base';
import { downloadBlob } from '../utils/download';
import type { AnalysisEngine, RelevanceItem, RelevanceResponse } from '../types';

/** Цільовий товар фільтра (передзаповнюється query, якщо ще не збережений). */
export function useRelevanceTarget(searchId: number | null) {
  return useQuery({
    queryKey: qk.relevanceTarget(searchId),
    queryFn: () => api<{ target: string }>(`/api/searches/${searchId}/relevance/target`),
    enabled: searchId != null,
  });
}

/** Зберегти цільовий товар на рівні пошуку. */
export function useSaveRelevanceTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ searchId, target }: { searchId: number; target: string }) =>
      api<{ target: string }>(`/api/searches/${searchId}/relevance/target`, {
        method: 'PUT',
        json: { target },
      }),
    onSuccess: (_data, { searchId }) =>
      qc.invalidateQueries({ queryKey: qk.relevanceTarget(searchId) }),
  });
}

/** Превʼю розбивки пре-фільтра: скільки піде в ШІ vs авто-відсіється (для UI перед запуском). */
export function useRelevancePreview(
  searchId: number,
  target: string,
  ids: number[],
  enabled: boolean,
) {
  return useQuery({
    queryKey: qk.relevancePreview(searchId, target, ids),
    queryFn: () =>
      api<{ total: number; candidates: number; autoRejected: number }>(
        `/api/searches/${searchId}/relevance/preview`,
        { method: 'POST', json: { target, ids } },
      ),
    enabled: enabled && target.trim().length > 0 && ids.length > 0,
  });
}

/** Авто-класифікація релевантності через OpenRouter (рушій LLM або Jev). НЕ пише в БД — повертає results для перегляду. */
export function useRunRelevance() {
  return useMutation({
    mutationFn: ({
      searchId,
      target,
      ids,
      model,
      engine,
    }: {
      searchId: number;
      target: string;
      ids: number[];
      model?: string;
      engine?: AnalysisEngine;
    }) =>
      api<RelevanceResponse>(`/api/searches/${searchId}/relevance/analyze`, {
        method: 'POST',
        json: { target, ids, model, engine },
      }),
  });
}

/** Парс вставленої відповіді релевантності + мерж у накопичене. НЕ пише в БД. */
export function useImportRelevance() {
  return useMutation({
    mutationFn: ({
      searchId,
      raw,
      accumulated,
      ids,
      target,
    }: {
      searchId: number;
      raw: string;
      accumulated: RelevanceItem[];
      ids?: number[];
      target?: string;
    }) =>
      api<RelevanceResponse>(`/api/searches/${searchId}/relevance/import`, {
        method: 'POST',
        json: { raw, accumulated, ids, target },
      }),
  });
}

/** Запис результату класифікації у БД. Інвалідує кеш listings. */
export function useCommitRelevance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      searchId,
      items,
      source,
    }: {
      searchId: number;
      items: RelevanceItem[];
      source: 'api' | 'import';
    }) =>
      api<{ committed: number }>(`/api/searches/${searchId}/relevance/commit`, {
        method: 'POST',
        json: { items, source },
      }),
    onSuccess: (_data, { searchId }) =>
      qc.invalidateQueries({ queryKey: qk.listings(searchId) }),
  });
}

/** Завантажує ZIP-пакет ручного режиму (prompt.txt + descriptions/chunk-NNN.json) через blob. */
export async function fetchRelevancePackageZip(
  searchId: number,
  target: string,
  ids: number[],
): Promise<void> {
  const blob = await apiBlob(`/api/searches/${searchId}/relevance/package.zip`, {
    method: 'POST',
    json: { target, ids },
  });
  downloadBlob(blob, `relevance-search-${searchId}.zip`);
}
