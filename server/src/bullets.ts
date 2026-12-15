// Формат TEXT-полів pros/cons (`• item\n• item`, сумісний із ручним едітом). Спільний для шарів: скрейпер
// (localFilters — правила по pros/cons), аналіз (запис критеріїв), сервіси й маршрути — без імпорту «убік»
// scraper → analysis (A8, docs/plans/refactor-clean-architecture.md).

/** Префікс пункту у TEXT-полях pros/cons. */
export const BULLET_PREFIX = '• ';

/** TEXT-поле pros/cons (`• item\n• item`, сумісне з ручним едітом) → масив пунктів. */
export function parseBullets(text: string | null): string[] {
  if (!text) return [];
  return text
    .split('\n')
    .map((line) => line.replace(/^•\s*/, '').trim())
    .filter(Boolean);
}

/** Масив пунктів → TEXT-поле pros/cons (`• item\n• item`); порожній → `''`. Пара до parseBullets. */
export function formatBullets(items: string[]): string {
  return items.map((i) => `${BULLET_PREFIX}${i}`).join('\n');
}

/** Наявні пункти поля + нові без дублів (порівняння без регістру); наявні зберігаються в своєму порядку. */
export function appendBullets(existing: string | null | undefined, items: string[]): string[] {
  const existingItems = parseBullets(existing ?? null);
  const seen = new Set(existingItems.map((c) => c.toLowerCase()));
  return [...existingItems, ...items.filter((c) => !seen.has(c.toLowerCase()))];
}
