// Ключ агента: хто проходить замок, куди саме і скільки разів (docs/agent-access.md).
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiPicksRoutes } from '../routes/aiPicks.js';
import { analysisRoutes } from '../routes/analysis/index.js';
import { categoriesRoutes } from '../routes/categories.js';
import { httpErrorHandler } from '../routes/errorHandler.js';
import { listingsRoutes } from '../routes/listings.js';
import { logsRoutes } from '../routes/logs.js';
import { projectsRoutes } from '../routes/projects.js';
import { relevanceRoutes } from '../routes/relevance.js';
import { searchesRoutes } from '../routes/searches.js';
import { searchSynonymsRoutes } from '../routes/searchSynonyms.js';
import { AGENT_ACCESS, PAID_AGENT_ROUTES } from './agentRoutes.js';
import { AGENT_KEY_ERRORS, AGENT_KEY_PREFIX, AGENT_RATE_LIMITS } from './constants.js';
import { authPlugin } from './plugin.js';

const ENV_KEYS = ['AUTH_DISABLED', 'GOOGLE_CLIENT_ID', 'SESSION_SECRET', 'AGENT_KEY_HASH', 'AGENT_KEY_EXPIRES'] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

// Ключі лише для тестів: очевидно не випадкові.
const KEY = AGENT_KEY_PREFIX + 'ab'.repeat(32);
const WRONG_KEY = AGENT_KEY_PREFIX + 'cd'.repeat(32);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

const PAID_URL = '/api/searches/1/analyze';

let app: FastifyInstance;
let logs: string;

/** Замок + кілька маршрутів-заглушок із тими самими шаблонами, що й справжні. */
async function startApp(): Promise<void> {
  logs = '';
  const stream = new Writable({
    write(chunk, _enc, done) {
      logs += String(chunk);
      done();
    },
  });
  app = Fastify({ logger: { level: 'trace', stream } });
  app.setErrorHandler(httpErrorHandler);
  await app.register(authPlugin);
  const ok = async () => ({ ok: true });
  app.get('/api/auth/me', async (req) => req.jwtVerify());
  app.get('/api/searches', ok);
  app.get('/api/searches/:id', ok);
  app.patch('/api/searches/:id', ok);
  app.delete('/api/searches/:id', ok);
  app.post('/api/searches/:id/analyze', ok);
  app.put('/api/categories/:id/criteria', ok);
  app.delete('/api/logs', ok);
  await app.ready();
}

const status = async (options: InjectOptions) => (await app.inject(options)).statusCode;

beforeEach(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars!!';
  process.env.AGENT_KEY_HASH = sha256(KEY);
  process.env.AGENT_KEY_EXPIRES = '2999-01-01';
  await startApp();
});

afterEach(async () => {
  vi.useRealTimers();
  await app.close();
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('ключ агента — хто проходить', () => {
  it('пускає з правильним ключем до дозволених маршрутів', async () => {
    expect(await status({ url: '/api/searches', headers: bearer(KEY) })).toBe(200);
    expect(await status({ url: '/api/searches/1?x=1', headers: bearer(KEY) })).toBe(200);
  });

  it('не пускає без ключа, з чужим і з обрізаним ключем — також закодованим шляхом', async () => {
    const headers = [{}, bearer(WRONG_KEY), bearer(KEY.slice(0, -1)), bearer(AGENT_KEY_PREFIX), { authorization: KEY }];
    for (const url of ['/api/searches', '/%61pi/searches', '/%61%70%69/searches/1', '/api/%73earches']) {
      for (const h of headers) expect(await status({ url, headers: h }), `${url} ${JSON.stringify(h)}`).toBe(401);
    }
  });

  it('не приймає ключ в адресі чи в кукі', async () => {
    expect(await status({ url: `/api/searches?key=${KEY}&authorization=Bearer%20${KEY}` })).toBe(401);
    expect(await status({ url: '/api/searches', cookies: { olx_session: KEY } })).toBe(401);
  });

  it('не пускає слабкий ключ, навіть якщо його хеш записано', async () => {
    const weak = `${AGENT_KEY_PREFIX}12345`;
    process.env.AGENT_KEY_HASH = sha256(weak);
    expect(await status({ url: '/api/searches', headers: bearer(weak) })).toBe(401);
  });

  it('хеш замість ключа не працює', async () => {
    expect(await status({ url: '/api/searches', headers: bearer(sha256(KEY)) })).toBe(401);
    expect(await status({ url: '/api/searches', headers: bearer(AGENT_KEY_PREFIX + sha256(KEY)) })).toBe(401);
  });

  it.each([
    ['хеша немає', { AGENT_KEY_HASH: '' }],
    ['хеш зіпсований', { AGENT_KEY_HASH: 'не-хеш' }],
    ['дати немає', { AGENT_KEY_EXPIRES: '' }],
    ['дата не у форматі', { AGENT_KEY_EXPIRES: '31.12.2999' }],
    ['такої дати не існує', { AGENT_KEY_EXPIRES: '2999-13-45' }],
    ['строк минув', { AGENT_KEY_EXPIRES: '2020-01-01' }],
  ])('вимкнений, коли %s', async (_name, env) => {
    Object.assign(process.env, env);
    expect(await status({ url: '/api/searches', headers: bearer(KEY) })).toBe(401);
  });

  it('діє до початку вказаного дня', async () => {
    process.env.AGENT_KEY_EXPIRES = '2030-06-10';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2030-06-09T23:59:59Z');
    expect(await status({ url: '/api/searches', headers: bearer(KEY) })).toBe(200);
    vi.setSystemTime('2030-06-10T00:00:00Z');
    expect(await status({ url: '/api/searches', headers: bearer(KEY) })).toBe(401);
  });

  it('вхід людини працює, як і раніше; чужий ключ поруч із сесією не проходить', async () => {
    const cookies = { olx_session: app.jwt.sign({ email: 'owner@example.com' }) };
    expect(await status({ method: 'DELETE', url: '/api/searches/1', cookies })).toBe(200);
    expect(await status({ url: '/api/searches', cookies, headers: bearer(WRONG_KEY) })).toBe(401);
  });
});

describe('ключ агента — що дозволено', () => {
  it('не видаляє й не міняє налаштувань', async () => {
    const denied: InjectOptions[] = [
      { method: 'DELETE', url: '/api/searches/1' },
      { method: 'DELETE', url: '/%61pi/searches/1' },
      { method: 'DELETE', url: '/api/logs' },
      { method: 'PATCH', url: '/api/searches/1' },
      { method: 'PUT', url: '/api/categories/1/criteria' },
    ];
    for (const options of denied) {
      const res = await app.inject({ ...options, headers: bearer(KEY) });
      expect(res.statusCode, `${options.method} ${options.url}`).toBe(403);
      expect(res.json()).toMatchObject({ error: AGENT_KEY_ERRORS.FORBIDDEN });
    }
  });

  it('невідомий шлях і сесію людини не відкриває', async () => {
    expect(await status({ url: '/api/nope', headers: bearer(KEY) })).toBe(403);
    expect(await status({ url: '/api/auth/me', headers: bearer(KEY) })).toBe(401);
  });

  it('список містить лише справжні маршрути, без DELETE; платні — його частина', async () => {
    const real = new Set<string>();
    const probe = Fastify();
    probe.addHook('onRoute', ({ method, url }) => {
      for (const m of [method].flat()) real.add(`${m} ${url}`);
    });
    for (const routes of [
      searchesRoutes, projectsRoutes, listingsRoutes, analysisRoutes, aiPicksRoutes,
      relevanceRoutes, searchSynonymsRoutes, logsRoutes, categoriesRoutes,
    ]) {
      await probe.register(routes);
    }
    await probe.ready();
    await probe.close();

    expect([...AGENT_ACCESS].filter((r) => !real.has(r))).toEqual([]);
    expect([...AGENT_ACCESS].filter((r) => r.startsWith('DELETE'))).toEqual([]);
    expect([...PAID_AGENT_ROUTES].filter((r) => !AGENT_ACCESS.has(r))).toEqual([]);
  });
});

describe('ключ агента — ліміти й журнал', () => {
  const times = async (n: number, options: InjectOptions) => {
    for (let i = 0; i < n; i += 1) expect(await status(options)).toBe(200);
  };

  it('платні AI-виклики мають погодинний ліміт, читання після нього працює', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const paid: InjectOptions = { method: 'POST', url: PAID_URL, headers: bearer(KEY) };
    await times(AGENT_RATE_LIMITS.PAID.limit, paid);

    const res = await app.inject(paid);
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: AGENT_KEY_ERRORS.TOO_MANY_PAID });
    expect(await status({ url: '/api/searches', headers: bearer(KEY) })).toBe(200);

    vi.setSystemTime(Date.now() + AGENT_RATE_LIMITS.PAID.windowMs);
    expect(await status(paid)).toBe(200);
  });

  it('загальний ліміт за хвилину діє лише на ключ', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const read: InjectOptions = { url: '/api/searches', headers: bearer(KEY) };
    // Чужий ключ ліміту не витрачає.
    for (let i = 0; i < 5; i += 1) await app.inject({ url: '/api/searches', headers: bearer(WRONG_KEY) });
    await times(AGENT_RATE_LIMITS.ALL.limit, read);
    expect(await status(read)).toBe(429);

    const cookies = { olx_session: app.jwt.sign({ email: 'owner@example.com' }) };
    expect(await status({ url: '/api/searches', cookies })).toBe(200);
  });

  it('ні ключ, ні його хеш не потрапляють у лог', async () => {
    await app.inject({ url: '/api/searches', headers: bearer(KEY) });
    await app.inject({ url: '/api/searches', headers: bearer(WRONG_KEY) });
    await app.inject({ method: 'DELETE', url: '/api/searches/1', headers: bearer(KEY) });
    expect(logs).toContain('/api/searches');
    for (const secret of [KEY, WRONG_KEY, sha256(KEY)]) expect(logs).not.toContain(secret);
  });
});
