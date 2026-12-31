/** Розбиває масив на групи розміром `size` (для клієнтського чанкування запитів/записів). */
export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Послідовно обробляє `items` порціями по `size` (один запит на порцію, без паралелі — щадить сервер і ліміти AI).
 * `onProgress(done)` — скільки елементів уже оброблено; перша помилка зупиняє обробку. Повертає відповіді порцій
 * у їхньому порядку.
 */
export async function runInChunks<T, R>(
  items: T[],
  size: number,
  fn: (batch: T[]) => Promise<R>,
  onProgress?: (done: number) => void,
): Promise<R[]> {
  const out: R[] = [];
  let done = 0;
  for (const batch of chunk(items, size)) {
    out.push(await fn(batch));
    done += batch.length;
    onProgress?.(done);
  }
  return out;
}

/** Новий Set без `item`, якщо він був, інакше — з ним (перемикач вибору; вихідний Set не змінюється). */
export function toggleInSet<T>(set: Set<T>, item: T): Set<T> {
  const next = new Set(set);
  if (next.has(item)) next.delete(item);
  else next.add(item);
  return next;
}
