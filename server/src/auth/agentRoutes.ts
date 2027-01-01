// Що дозволено ключу агента (docs/agent-access.md). Список білий: маршруту тут немає — 403, тож новий
// ендпойнт закритий для ключа, доки його свідомо не додано. Ключ — «МЕТОД шаблон маршруту», як у роутера.

/** Читання. */
const READ = [
  'GET /api/searches',
  'GET /api/searches/:id',
  'GET /api/searches/:id/scan-status',
  'GET /api/searches/:id/last-analysis',
  'GET /api/searches/:id/param-keys',
  'GET /api/searches/:id/filter-options',
  'GET /api/searches/:id/stats',
  'GET /api/searches/:id/listings',
  'GET /api/searches/:id/listings/search',
  'POST /api/searches/:id/listings/details', // POST лише заради довгого списку id
  'GET /api/listings/:id/details',
  'GET /api/searches/:id/criteria',
  'GET /api/searches/:id/relevance/target',
  'POST /api/searches/:id/relevance/preview',
  'GET /api/categories',
  'GET /api/categories/:id/criteria',
  'GET /api/projects',
  'GET /api/analysis/status',
  'GET /api/logs',
];

/** Запуск збору й запис результатів аналізу (без видалень і без налаштувань). */
const WORK = [
  'POST /api/searches', // новий пошук — разом із синонімами
  'POST /api/searches/:id/scan',
  'POST /api/searches/:id/scan/analyze',
  'POST /api/searches/:id/scan/run-plan',
  'POST /api/searches/:id/scan/stop',
  'PUT /api/searches/:id/criteria',
  'PUT /api/searches/:id/relevance/target',
  'POST /api/searches/:id/relevance/commit',
  'POST /api/listings/analyze/commit',
  'POST /api/searches/:id/ai-picks/commit',
  'PATCH /api/listings/:id', // виправити вердикт, плюси/мінуси, статус, нотатку
];

/** Платні виклики AI (OpenRouter) — мають окремий, менший ліміт. */
const PAID = [
  'POST /api/search-synonyms/generate',
  'POST /api/searches/:id/criteria/generate',
  'POST /api/searches/:id/relevance/analyze',
  'POST /api/searches/:id/analyze',
  'POST /api/searches/:id/ai-picks/rank',
];

export const PAID_AGENT_ROUTES: ReadonlySet<string> = new Set(PAID);
export const AGENT_ACCESS: ReadonlySet<string> = new Set([...READ, ...WORK, ...PAID]);

/** Запис маршруту для звірки зі списком; маршрут не знайдено → рядок, якого в списку немає. */
export function agentRouteKey(method: string, routeUrl: string | undefined): string {
  return `${method} ${routeUrl ?? ''}`;
}
