import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { qk } from './keys';
import { api } from './base';
import type { Listing, ListingDetails, ListingPatch, FilterOptions } from '../types';
import { LISTING_DETAILS_CHUNK } from '../constants';
import { showErrorToast } from '../utils/toast';

/** Заголовок тосту, коли зміна оголошення не збереглася (оптимістичну правку відкочено). */
export const LISTING_UPDATE_ERROR = 'Зміну оголошення не збережено';

export function useListings(searchId: number | null) {
  return useQuery({
    queryKey: qk.listings(searchId),
    queryFn: () => api<Listing[]>(`/api/searches/${searchId}/listings`),
    enabled: searchId != null,
  });
}

/** Повний опис і галерея одного оголошення — на вимогу (підказка, діалог, галерея). */
export function useListingDetails(id: number | null) {
  return useQuery({
    queryKey: qk.listingDetails(id),
    queryFn: () => api<ListingDetails>(`/api/listings/${id}/details`),
    enabled: id != null,
    staleTime: Infinity,
  });
}


/** Те саме пакетом (крок перегляду AI-майстра) → Map id → деталі; великий набір — кількома запитами. */
export function useListingsDetails(searchId: number | null, ids: number[]) {
  return useQuery({
    queryKey: qk.listingsDetails(searchId, ids),
    queryFn: async () => {
      const chunks: number[][] = [];
      for (let i = 0; i < ids.length; i += LISTING_DETAILS_CHUNK) chunks.push(ids.slice(i, i + LISTING_DETAILS_CHUNK));
      const parts = await Promise.all(
        chunks.map((chunk) =>
          api<ListingDetails[]>(`/api/searches/${searchId}/listings/details`, {
            method: 'POST',
            json: { ids: chunk },
          }),
        ),
      );
      return new Map(parts.flat().map((d) => [d.id, d]));
    },
    enabled: searchId != null && ids.length > 0,
    staleTime: Infinity,
  });
}

/**
 * Пошук у назві/описі на сервері (опис не приходить на клієнт) → множина id збігів.
 * `query` — уже з паузою після набору; поки йде новий запит, лишаються попередні збіги.
 */
export function useListingSearch(
  searchId: number | null,
  query: string,
  scope: { inTitle: boolean; inDescription: boolean },
) {
  const q = query.trim();
  return useQuery({
    queryKey: qk.listingSearch(searchId, q, scope.inTitle, scope.inDescription),
    queryFn: async () => {
      const params = new URLSearchParams({
        q,
        title: scope.inTitle ? '1' : '0',
        description: scope.inDescription ? '1' : '0',
      });
      const { ids } = await api<{ ids: number[] }>(
        `/api/searches/${searchId}/listings/search?${params}`,
      );
      return new Set(ids);
    },
    enabled: searchId != null && q !== '' && scope.inDescription,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
}

/** Замінює в кеші списку оголошень один рядок (решта рядків і їхній порядок — без змін). */
function setListingRow(qc: QueryClient, queryKey: QueryKey, id: number, update: (listing: Listing) => Listing) {
  qc.setQueryData<Listing[]>(queryKey, (old) => old?.map((listing) => (listing.id === id ? update(listing) : listing)));
}

interface UpdateListingVars {
  id: number;
  searchId: number;
  patch: ListingPatch;
}

/** PATCH /api/listings/:id зі оптимістичним апдейтом кешу ['listings', searchId]. */
export function useUpdateListing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: UpdateListingVars) =>
      api<Listing>(`/api/listings/${id}`, {
        method: 'PATCH',
        json: patch,
      }),
    onMutate: async ({ id, searchId, patch }: UpdateListingVars) => {
      const queryKey = qk.listings(searchId);
      await qc.cancelQueries({ queryKey });
      // Знімок лише цього рядка: паралельні правки інших рядків (масова зміна статусу) відкат не зачіпає.
      const previous = qc.getQueryData<Listing[]>(queryKey)?.find((listing) => listing.id === id);
      setListingRow(qc, queryKey, id, (listing) => ({
        ...listing,
        ...patch,
        status_source: patch.status !== undefined ? 'manual' : listing.status_source,
        miss_count: patch.status !== undefined ? 0 : listing.miss_count,
      }));
      return { previous, queryKey };
    },
    onError: (err, { id }, context) => {
      const previous = context?.previous;
      if (context && previous) setListingRow(qc, context.queryKey, id, () => previous);
      // Спільний id: масова зміна статусу з кількома збоями дає один тост, а не по тосту на рядок.
      showErrorToast(LISTING_UPDATE_ERROR, err, 'listing-update-error');
    },
    // Точкове оновлення кешу відповіддю сервера (авторитетні поля: status_source,
    // miss_count тощо) БЕЗ invalidate — інакше повний рефетч списку «перевантажує»
    // таблицю й скидає позицію скролу/порядок рядків. Рядок оновлюється на місці,
    // тому сортування та позиція користувача зберігаються.
    onSuccess: (updated, { id, searchId }) => {
      setListingRow(qc, qk.listings(searchId), id, () => updated);
    },
  });
}

/** Варіанти для фільтрів "Місто"/"Продавець" у Drawer локальних фільтрів. */
export function useFilterOptions(searchId: number, enabled: boolean) {
  return useQuery({
    queryKey: qk.filterOptions(searchId),
    queryFn: () => api<FilterOptions>(`/api/searches/${searchId}/filter-options`),
    enabled,
  });
}
