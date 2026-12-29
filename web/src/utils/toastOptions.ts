/** Текст помилки для показу людині: `message` для Error, інакше рядкове подання. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface ErrorToastOptions {
  id?: string;
  type: 'error';
  title: string;
  description: string;
}

/**
 * Параметри error-тосту. `id` — лише коли заданий: явний `id: undefined` перетер би згенерований
 * id тостера, і закриття одного тосту закрило б усі.
 */
export function errorToastOptions(title: string, err: unknown, id?: string): ErrorToastOptions {
  return { ...(id !== undefined && { id }), type: 'error', title, description: errorMessage(err) };
}
