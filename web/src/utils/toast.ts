import { toaster } from '../components/ui/toaster';
import { errorToastOptions } from './toastOptions';

export { errorMessage } from './toastOptions';

/**
 * Показує error-тост із текстом помилки в описі.
 * `id` — один тост на кілька однакових збоїв поспіль (тостер оновлює наявний замість нового).
 */
export function showErrorToast(title: string, err: unknown, id?: string) {
  toaster.create(errorToastOptions(title, err, id));
}
