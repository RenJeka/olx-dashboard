// CLI-скан без UI: npm run scan -- --search <id> [--deep|--verify]
import { initDb } from '../db/db.js';
import { runScan, runVerify } from '../scanner/index.js';
import { arg, hasFlag } from '../cliArgs.js';

const searchId = Number(arg('search'));
const deep = hasFlag('deep');
const verify = hasFlag('verify');

if (!Number.isFinite(searchId)) {
  console.error('Вкажи пошук: npm run scan -- --search <id> [--deep|--verify]');
  process.exit(1);
}

if (deep && verify) {
  console.error('--deep і --verify взаємовиключні');
  process.exit(1);
}

try {
  // схема застосовується тут (не як side-effect імпорту db.ts) + автоміграція колонок
  for (const sql of await initDb()) console.log(`Міграція схеми: ${sql}`);
  if (verify) {
    const result = await runVerify(searchId);
    console.log(
      `Verify #${searchId} завершено: перевірено ${result.checked}, живих ${result.alive}, ` +
        `мертвих ${result.dead}, невідомо ${result.unknown}, реактивовано ${result.reactivated}, ` +
        `вимкнено ${result.disabled_count}, дозаповнено ${result.backfilled}`,
    );
  } else {
    const result = await runScan(searchId, { deep });
    console.log(
      `Скан #${searchId} завершено: знайдено ${result.found}, нових ${result.new_count}, ` +
        `вимкнено ${result.disabled_count}, запитів ${result.requestsUsed}`,
    );
  }
  process.exit(0);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Скан #${searchId} впав: ${message}`);
  process.exit(1);
}
