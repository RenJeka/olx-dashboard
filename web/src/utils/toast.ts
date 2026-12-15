import { toaster } from '../components/ui/toaster';

/** Текст помилки для показу людині: `message` для Error, інакше рядкове подання. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Показує error-тост із текстом помилки в описі.
 * `id` — один тост на кілька однакових збоїв поспіль (тостер оновлює наявний замість нового).
 */
export function showErrorToast(title: string, err: unknown, id?: string) {
  toaster.create({
    // Явний `id: undefined` перетер би згенерований id тостера (і закриття одного закрило б усі).
    ...(id !== undefined && { id }),
    type: 'error',
    title,
    description: errorMessage(err),
  });
}
