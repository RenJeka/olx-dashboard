import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbGet, dbRun } from '../db/db.js';
import { createSearch, getListing, insertListing, resetDb } from '../test/db.js';
import type { ProbeResult } from '../scraper/verifier.js';

// Запобіжник verify-проходу від 403 OLX (docs/plans/old/verify-403-guard.md): проба й паузи замокані —
// жодного запиту до OLX і жодного очікування.
const probe = vi.hoisted(() => vi.fn<(url: string) => Promise<ProbeResult>>());
vi.mock('../scraper/verifier.js', () => ({ probeListingPage: probe }));
vi.mock('../scraper/utils.js', async (orig) => ({
  ...(await orig<typeof import('../scraper/utils.js')>()),
  interruptibleSleep: async () => {},
}));

const { runVerify, VERIFY_BLOCKED_ERROR, VERIFY_BLOCK_STREAK } = await import('./verifyScan.js');

const unknown = (httpStatus: number): ProbeResult => ({ verdict: 'unknown', httpStatus, description: null, sellerName: null });

let searchId: number;

beforeEach(async () => {
  await resetDb();
  probe.mockReset();
  searchId = await createSearch();
  // Кандидати P1: давно не бачені auto-рядки з url.
  for (let olxId = 1; olxId <= 6; olxId++) {
    await insertListing(searchId, olxId);
  }
  await dbRun(
    `UPDATE listings SET url = 'https://www.olx.ua/d/uk/obyavlenie/item-' || olx_id || '.html',
       last_seen_at = datetime('now', '-10 days')`,
  );
});

const lastRunError = async () =>
  (await dbGet<{ error: string | null }>('SELECT error FROM scan_runs ORDER BY id DESC LIMIT 1'))?.error;

describe('runVerify — запобіжник від 403', () => {
  it('серія 403 зупиняє прохід: одне повідомлення, статуси не змінені', async () => {
    probe.mockResolvedValue(unknown(403));

    const result = await runVerify(searchId);

    expect(probe).toHaveBeenCalledTimes(VERIFY_BLOCK_STREAK);
    expect(result.checked).toBe(VERIFY_BLOCK_STREAK);
    expect(result.disabled_count).toBe(0);
    expect(await lastRunError()).toBe(VERIFY_BLOCKED_ERROR);
    expect((await getListing(1))?.status).toBe('new');
  });

  it('403 без серії — прохід іде до кінця, помилка — список unknown', async () => {
    probe.mockImplementation(async (url) => unknown(/item-[135]\./.test(url) ? 403 : 500));

    const result = await runVerify(searchId);

    expect(result.checked).toBe(6);
    expect(await lastRunError()).toMatch(/^verify unknown: #\d+: http=(403|500)/);
  });
});

describe('runVerify — вердикти проби', () => {
  const alive: ProbeResult = { verdict: 'alive', httpStatus: 200, description: '<p>опис</p>', sellerName: 'Продавець' };
  const dead: ProbeResult = { verdict: 'dead', httpStatus: 410, description: null, sellerName: null };

  it('dead → auto-disable з причиною; alive → реактивація auto-disabled і дозаповнення; manual не вимикається', async () => {
    await dbRun("UPDATE listings SET status = 'disabled', olx_status = 'inactive' WHERE olx_id = 2");
    await dbRun("UPDATE listings SET status = 'interested', status_source = 'manual' WHERE olx_id = 3");
    probe.mockImplementation(async (url) => (/item-[13]\./.test(url) ? dead : /item-2\./.test(url) ? alive : unknown(500)));

    const result = await runVerify(searchId);

    expect(result).toMatchObject({ checked: 6, alive: 1, dead: 2, unknown: 3, reactivated: 1, disabled_count: 1, backfilled: 1 });
    expect(await getListing(1)).toMatchObject({ status: 'disabled', olx_status: 'removed', note: 'auto-disabled: verify http=410' });
    expect(await getListing(2)).toMatchObject({ status: 'new', olx_status: 'active', miss_count: 0, description: '<p>опис</p>' });
    expect(await getListing(3)).toMatchObject({ status: 'interested', olx_status: null });
    const run = await dbGet<{ kind: string; found: number; new_count: number; disabled_count: number; requests_done: number; requests_total: number; stage: string | null }>(
      'SELECT kind, found, new_count, disabled_count, requests_done, requests_total, stage FROM scan_runs ORDER BY id DESC LIMIT 1',
    );
    expect(run).toMatchObject({ kind: 'verify', found: 6, new_count: 1, disabled_count: 1, requests_done: 6, requests_total: 6, stage: null });
  });
});

describe('countVerifyCandidates', () => {
  it('P1 (давно не бачені) + P2 (без опису, свіжі)', async () => {
    const { countVerifyCandidates } = await import('./verifyScan.js');
    await dbRun("UPDATE listings SET last_seen_at = datetime('now') WHERE olx_id IN (5, 6)");
    await dbRun("UPDATE listings SET description = 'є' WHERE olx_id = 6");
    expect(await countVerifyCandidates(searchId)).toBe(5);
  });
});
