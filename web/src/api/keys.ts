import type { QueryKey } from '@tanstack/react-query';
import type { LogsFilters } from './logs';

/** Ключ кешу сутності за id: з id — кеш одного запису, без аргументу — префікс для інвалідації всіх. */
function byId(root: string) {
  return (id?: number | null): QueryKey => (id === undefined ? [root] : [root, id]);
}

/** Ключі кешу TanStack Query фронтенду — єдине місце, де записано їхні масиви. */
export const qk = {
  searches: (): QueryKey => ['searches'],
  projects: (): QueryKey => ['projects'],
  categories: (): QueryKey => ['categories'],
  analysisStatus: (): QueryKey => ['analysis-status'],
  listings: byId('listings'),
  filterOptions: byId('filter-options'),
  searchStats: byId('search-stats'),
  scanStatus: byId('scan-status'),
  lastAnalysis: byId('last-analysis'),
  criteria: byId('criteria'),
  relevanceTarget: byId('relevance-target'),
  /** id — категорії OLX, не пошуку. */
  categoryCriteria: byId('category-criteria'),
  listingDetails: byId('listing-details'),
  listingsDetails: (searchId: number | null, ids: number[]): QueryKey => ['listings-details', searchId, ids],
  listingSearch: (searchId: number | null, q: string, inTitle: boolean, inDescription: boolean): QueryKey => [
    'listing-search',
    searchId,
    q,
    inTitle,
    inDescription,
  ],
  /** Ключ компактний: повний масив ids може бути великим — досить сигнатури обсягу. */
  relevancePreview: (searchId: number, target: string, ids: number[]): QueryKey => [
    'relevance-preview',
    searchId,
    target,
    ids.length,
    ids[0] ?? null,
    ids[ids.length - 1] ?? null,
  ],
  /** Без фільтрів — префікс для інвалідації журналу з будь-якими фільтрами. */
  appLogs: (filters?: LogsFilters): QueryKey =>
    filters ? ['app-logs', filters.level ?? 'all', filters.scope ?? 'all'] : ['app-logs'],
};
