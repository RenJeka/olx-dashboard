import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk } from './keys';
import { api } from './base';
import { useListings } from './listings';
import { computeListingStats } from '../utils/searchStats';
import type {
  Search,
  SearchStats,
  LastScanResponse,
  NewSearchInput,
  SearchPatchResult,
  LocalFilters,
} from '../types';

export function useSearches() {
  return useQuery({
    queryKey: qk.searches(),
    queryFn: () => api<Search[]>('/api/searches'),
  });
}

export function useCreateSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewSearchInput) => {
      const ranges: Record<string, { from?: number; to?: number }> = {};
      if (input.priceFrom != null || input.priceTo != null) {
        ranges.price = { from: input.priceFrom, to: input.priceTo };
      }
      return api<Search>('/api/searches', {
        method: 'POST',
        json: {
          name: input.name,
          query: input.query,
          api_filters: { ranges },
          query_synonyms: input.querySynonyms ?? [],
          project_id: input.projectId,
        },
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.searches() }),
  });
}

export function useDeleteSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (searchId: number) =>
      api<{ deleted: boolean }>(`/api/searches/${searchId}`, { method: 'DELETE' }),
    onSuccess: (_data, searchId) => {
      qc.invalidateQueries({ queryKey: qk.searches() });
      qc.removeQueries({ queryKey: qk.listings(searchId) });
    },
  });
}

export function useReorderSearches() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ searchId, direction }: { searchId: number; direction: 'up' | 'down' }) =>
      api<Search>(`/api/searches/${searchId}/move`, {
        method: 'POST',
        json: { direction },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.searches() }),
  });
}

/**
 * Статистика для панелі дій. `last_scan` — зі звуженого `/stats` (1 рядок scan_runs); агрегати
 * `in_db`/`stale_count`/`verify_candidates` рахуються на клієнті з кешу `['listings', searchId]`
 * (`useListings` дедуплікується з таблицею — зайвого запиту немає), щоб не робити 408-рядковий
 * прохід на сервері. docs/plans/old/turso-stats-clientside.md.
 */
export function useSearchStats(searchId: number | null) {
  const lastScanQuery = useQuery({
    queryKey: qk.searchStats(searchId),
    queryFn: () => api<LastScanResponse>(`/api/searches/${searchId}/stats`),
    enabled: searchId != null,
  });

  const { data: listings } = useListings(searchId);
  const derived = useMemo(() => computeListingStats(listings), [listings]);

  const data: SearchStats | undefined = lastScanQuery.data
    ? { ...derived, last_scan: lastScanQuery.data.last_scan }
    : undefined;

  return { ...lastScanQuery, data };
}

/** Поля PATCH /api/searches/:id — будь-яка підмножина (snake_case, як у DTO). */
export interface SearchPatch {
  name?: string;
  query?: string;
  api_filters?: unknown;
  query_synonyms?: string[];
  archived?: 0 | 1;
  project_id?: number | null;
  local_filters?: LocalFilters;
}

/**
 * PATCH /api/searches/:id: редагування, синоніми, архів, проєкт, локальні фільтри. Зміна `local_filters`
 * ретроактивно перераховує filtered_out (відповідь — з `filtered_out_count`), тож тоді перечитуються й оголошення.
 */
export function usePatchSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ searchId, patch }: { searchId: number; patch: SearchPatch }) =>
      api<SearchPatchResult>(`/api/searches/${searchId}`, { method: 'PATCH', json: patch }),
    onSuccess: (_data, { searchId, patch }) => {
      if (patch.local_filters !== undefined) void qc.invalidateQueries({ queryKey: qk.listings(searchId) });
      // Повернений проміс: виклик завершується після перезапиту списку пошуків (діалог закривається з новими даними).
      return qc.invalidateQueries({ queryKey: qk.searches() });
    },
  });
}
