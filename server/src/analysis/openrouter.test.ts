import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENROUTER_MAX_ATTEMPTS, OPENROUTER_TIMEOUT_MS } from './constants.js';
import { chat } from './openrouter.js';

// chat(): fetch замокано — мережі немає. Повтор лише на тимчасових збоях (мережа, 5xx, 408, 429); запит має таймаут.
const okResponse = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const call = () => chat([{ role: 'user', content: 'x' }], { model: 'test/model' });

beforeEach(() => vi.stubEnv('OPENROUTER_API_KEY', 'test'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('chat — HTTP', () => {
  it('успіх: текст без code-fence; запит із таймаутом', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchMock = vi.fn(async () => okResponse('```json\n{"a":1}\n```'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(call()).resolves.toBe('{"a":1}');
    expect(timeout).toHaveBeenCalledWith(OPENROUTER_TIMEOUT_MS);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it.each([400, 401, 402, 404])('%i → помилка без повтору', async (status) => {
    const fetchMock = vi.fn(async () => new Response('bad', { status }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(call()).rejects.toThrow(`OpenRouter HTTP ${status}: bad`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([408, 429, 500, 503])('%i → повтор', async (status) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status }))
      .mockResolvedValueOnce(okResponse('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(call()).resolves.toBe('{}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('мережева помилка чи таймаут на кожній спробі → остання помилка після всіх спроб', async () => {
    const fetchMock = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(call()).rejects.toThrow('timeout');
    expect(fetchMock).toHaveBeenCalledTimes(OPENROUTER_MAX_ATTEMPTS);
  });
});
