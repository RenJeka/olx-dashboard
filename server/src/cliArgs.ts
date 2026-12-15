// Спільне для CLI-скриптів (cli/): аргументи командного рядка, тека даних server/data, перевірка ключа OpenRouter.
// Лежить поза cli/: шари не імпортують cli/ (scripts/check-layers.mjs). copyProd.ts цей модуль свідомо не
// імпортує: analysis/config.js на імпорті читає server/.env.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasApiKey } from './analysis/config.js';

const argv = () => process.argv.slice(2);

/** Значення після `--name`; прапорця немає або він останній → `undefined`. */
export function arg(name: string): string | undefined {
  const args = argv();
  const i = args.indexOf(`--${name}`);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : undefined;
}

/** Чи передано `--name` (зі значенням чи без). */
export function hasFlag(name: string): boolean {
  return argv().includes(`--${name}`);
}

/** Шлях у server/data (gitignored): звіти й вибірки CLI. */
export function dataDir(...parts: string[]): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'data', ...parts);
}

/** Без OPENROUTER_API_KEY — `message` у stderr і вихід з кодом 1. */
export function requireApiKeyOrExit(message: string): void {
  if (hasApiKey()) return;
  console.error(message);
  process.exit(1);
}
