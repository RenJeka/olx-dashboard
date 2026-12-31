// Спільне для CLI-скриптів (cli/): аргументи командного рядка, тека даних server/data, вихід за невиконаної умови.
// Лежить поза cli/: шари не імпортують cli/ (scripts/check-layers.mjs). Модуль без побічних ефектів на імпорті
// (не тягне analysis/config.js, який читає server/.env), тож його можуть імпортувати будь-які CLI.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/**
 * Умова не виконана (напр. немає OPENROUTER_API_KEY) — `message` у stderr і вихід з кодом 1.
 * Умову обчислює викликач: цей модуль не імпортує конфіг, тож `scan`/`olx:audit` не читають `server/.env` через нього.
 */
export function requireOrExit(ok: boolean, message: string): void {
  if (ok) return;
  console.error(message);
  process.exit(1);
}
