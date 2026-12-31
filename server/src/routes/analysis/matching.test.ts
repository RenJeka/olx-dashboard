import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_CHUNK_SIZE, DEFAULT_MODEL } from '../../analysis/constants.js';
import { db, dbGet } from '../../db/db.js';
import { testApp } from '../../test/app.js';
import { createSearch, insertListing, resetDb } from '../../test/db.js';
import { matchingRoutes } from './matching.js';

// Авто-matching LLM-рушієм (POST /analyze): chat замокано — мережі немає, відповідь моделі задає тест.
// Фіксує поведінку до перенесення циклу по чанках із маршруту в analysis/.
const chatMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<string>>());
vi.mock('../../analysis/openrouter.js', () => ({ chat: chatMock }));

let app: FastifyInstance;
let searchId: number;
const savedKey = process.env.OPENROUTER_API_KEY;

const idOf = async (olxId: number) =>
  (await dbGet<{ id: number }>('SELECT id FROM listings WHERE olx_id = ?', [olxId]))!.id;
const analyze = (payload: object) =>
  app.inject({ method: 'POST', url: `/api/searches/${searchId}/analyze`, payload });

beforeAll(async () => {
  app = testApp();
  await app.register(matchingRoutes);
});
afterAll(() => app.close());
beforeEach(async () => {
  process.env.OPENROUTER_API_KEY = 'test-key';
  chatMock.mockReset();
  await resetDb();
  searchId = await createSearch();
  await db.execute({
    sql: 'UPDATE searches SET analysis_criteria = ? WHERE id = ?',
    args: [JSON.stringify({ cons: [{ name: 'тріснутий екран', aliases: ['розбитий екран'] }], pros: [] }), searchId],
  });
  await insertListing(searchId, 1, { description: 'Продам, тріснутий екран, торг' });
  await insertListing(searchId, 2, { description: 'Ідеальний стан' });
});
afterEach(() => {
  if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = savedKey;
});

describe('POST /api/searches/:id/analyze — LLM', () => {
  it('один чанк: критерій зводиться до назви, evidence перевіряється в описі; модель типова', async () => {
    const [first, second] = [await idOf(1), await idOf(2)];
    chatMock.mockResolvedValue(
      JSON.stringify({
        results: [
          { id: first, items: [{ criterion: 'Розбитий екран', evidence: 'тріснутий екран' }] },
          { id: second, items: [{ criterion: 'тріснутий екран', evidence: 'екран у тріщинах' }] },
        ],
      }),
    );

    const res = await analyze({ mode: 'cons' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      results: [
        { id: first, items: [{ criterion: 'тріснутий екран', evidence: 'тріснутий екран', ok: true }] },
        { id: second, items: [{ criterion: 'тріснутий екран', evidence: 'екран у тріщинах', ok: false }] },
      ],
      errors: [],
    });
    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(chatMock.mock.calls[0]![1]).toMatchObject({ model: DEFAULT_MODEL });
  });

  it('кілька чанків: помилка чанку йде в errors, інші результати лишаються; model і reasoning — із запиту', async () => {
    for (let olxId = 3; olxId <= AUTO_CHUNK_SIZE + 1; olxId++) await insertListing(searchId, olxId);
    const first = await idOf(1);
    chatMock
      .mockResolvedValueOnce(JSON.stringify([{ id: first, items: [{ criterion: 'тріснутий екран', evidence: 'торг' }] }]))
      .mockRejectedValueOnce(new Error('OpenRouter HTTP 500: boom'));

    const res = await analyze({ mode: 'cons', model: 'test/model', reasoning: true });

    expect(res.json()).toEqual({
      results: [{ id: first, items: [{ criterion: 'тріснутий екран', evidence: 'торг', ok: true }] }],
      errors: ['OpenRouter HTTP 500: boom'],
    });
    expect(chatMock).toHaveBeenCalledTimes(2);
    expect(chatMock.mock.calls[1]![1]).toEqual({ model: 'test/model', reasoning: true });
  });
});
