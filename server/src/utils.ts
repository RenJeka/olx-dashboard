// Дрібні помічники без знання про домен — спільні для всіх шарів.
import { errorMessage } from './errors.js';

/** Масив → підмасиви по `size` (останній — залишок); порожній масив → `[]`. */
export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Обробити `items` послідовно порціями по `size`: збій порції не зупиняє решту — його текст іде в `errors`,
 * результати вдалих порцій — у `results` (у порядку порцій).
 */
export async function runBatched<T, R>(
  items: T[],
  size: number,
  fn: (batch: T[]) => Promise<R[]>,
): Promise<{ results: R[]; errors: string[] }> {
  const results: R[] = [];
  const errors: string[] = [];
  for (const batch of chunk(items, size)) {
    try {
      results.push(...(await fn(batch)));
    } catch (err) {
      errors.push(errorMessage(err));
    }
  }
  return { results, errors };
}

/**
 * Числа зі значення невідомої форми (тіло запиту): не масив → `[]`; кожен елемент — `Number(…)`, лишаються ті, що
 * проходять `keep` (викликач обирає: `Number.isFinite` чи `Number.isInteger`).
 */
export function numbersFrom(raw: unknown, keep: (n: number) => boolean): number[] {
  return Array.isArray(raw) ? raw.map(Number).filter((n) => keep(n)) : [];
}
