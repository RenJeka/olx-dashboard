// Замок /api/*: вирішує за маршрутом, який знайшов роутер, а не за сирим URL запиту.
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authPlugin } from './plugin.js';

const ENV_KEYS = ['AUTH_DISABLED', 'GOOGLE_CLIENT_ID', 'SESSION_SECRET'] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let app: FastifyInstance;

beforeAll(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars!!';
  app = Fastify();
  await app.register(authPlugin);
  app.get('/health', async () => ({ ok: true }));
  app.get('/api/auth/me', async () => ({ ok: true }));
  app.get('/api/searches', async () => ({ ok: true }));
  app.get('/api/searches/:id', async () => ({ ok: true }));
  await app.ready();
});

afterAll(async () => {
  await app.close();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('authPlugin — замок /api/*', () => {
  it('пропускає /health і /api/auth/* без сесії', async () => {
    expect((await app.inject({ url: '/health' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/me' })).statusCode).toBe(200);
  });

  it('не пускає /api/* без сесії', async () => {
    expect((await app.inject({ url: '/api/searches' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/searches/1?x=1' })).statusCode).toBe(401);
  });

  it('не пускає без сесії й тоді, коли шлях записано закодованими символами', async () => {
    for (const url of ['/%61pi/searches', '/%61%70%69/searches/1', '/api/%73earches']) {
      expect((await app.inject({ url })).statusCode, url).toBe(401);
    }
  });

  it('пускає з дійсною сесією', async () => {
    const token = app.jwt.sign({ email: 'owner@example.com' });
    const res = await app.inject({ url: '/api/searches', cookies: { olx_session: token } });
    expect(res.statusCode).toBe(200);
  });
});
