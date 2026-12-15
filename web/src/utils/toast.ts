import { toaster } from '../components/ui/toaster';

/**
 * Показує error-тост з описом помилки (замінює дублікат у AI-діалогах).
 * `id` — один тост на кілька однакових збоїв поспіль (тостер оновлює наявний замість нового).
 */
export function showErrorToast(title: string, err: unknown, id?: string) {
  toaster.create({
    id,
    type: 'error',
    title,
    description: err instanceof Error ? err.message : String(err),
  });
}
