// Ключ агента (docs/agent-access.md): другий спосіб пройти замок /api/* — для Claude, без браузера й Google.
// Сервер знає лише SHA-256 ключа і дату, до якої він діє; сам ключ ніде не зберігається й не логується.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { HttpError } from '../errors.js';
import { AGENT_ACCESS, PAID_AGENT_ROUTES, agentRouteKey } from './agentRoutes.js';
import { getAgentKeyExpires, getAgentKeyHash } from './config.js';
import { AGENT_KEY_ERRORS, AGENT_KEY_PREFIX, AGENT_RATE_LIMITS } from './constants.js';
import { createRateLimiter, type RateLimiter } from './rateLimit.js';

/** Префікс + 32 випадкові байти у hex: слабкий ключ, придуманий руками, не пройде навіть із правильним хешем. */
const KEY_FORMAT = new RegExp(`^${AGENT_KEY_PREFIX}[0-9a-f]{64}$`);
const HASH_FORMAT = /^[0-9a-f]{64}$/;
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

interface AgentKeyConfig {
  hash: Buffer;
  expiresAt: number;
}

/** Налаштування з env; порожні, неповні чи зіпсовані → null (вхід за ключем вимкнено, fail-closed). */
function readConfig(): AgentKeyConfig | null {
  const hash = getAgentKeyHash();
  const expires = getAgentKeyExpires();
  if (!hash || !expires || !HASH_FORMAT.test(hash) || !DATE_FORMAT.test(expires)) return null;
  const expiresAt = Date.parse(`${expires}T00:00:00Z`);
  return Number.isNaN(expiresAt) ? null : { hash: Buffer.from(hash, 'hex'), expiresAt };
}

/** Стан ключа для запису в лог на старті (без значень). */
export function agentKeyState(): 'off' | 'invalid' | 'expired' | 'on' {
  if (!getAgentKeyHash() && !getAgentKeyExpires()) return 'off';
  const config = readConfig();
  if (!config) return 'invalid';
  return Date.now() < config.expiresAt ? 'on' : 'expired';
}

/** Ключ агента із заголовка `Authorization: Bearer …`; інший чи відсутній заголовок → null (далі — сесія). */
export function readAgentKey(request: FastifyRequest): string | null {
  const [scheme, token] = (request.headers.authorization ?? '').trim().split(/\s+/);
  return scheme?.toLowerCase() === 'bearer' && token?.startsWith(AGENT_KEY_PREFIX) ? token : null;
}

function isValidKey(key: string): boolean {
  const config = readConfig();
  if (!config || Date.now() >= config.expiresAt || !KEY_FORMAT.test(key)) return false;
  // Порівнюються хеші однакової довжини — час відповіді не підказує, скільки символів збіглося.
  return timingSafeEqual(createHash('sha256').update(key).digest(), config.hash);
}

/** Перевірка запиту з ключем: ключ → дозволений маршрут → ліміт. Відмова — HttpError 401 / 403 / 429. */
export function createAgentGate(): (request: FastifyRequest, key: string) => void {
  const all: RateLimiter = createRateLimiter(AGENT_RATE_LIMITS.ALL);
  const paid: RateLimiter = createRateLimiter(AGENT_RATE_LIMITS.PAID);

  return (request, key) => {
    if (!isValidKey(key)) throw new HttpError(401, AGENT_KEY_ERRORS.UNAUTHORIZED);
    const route = agentRouteKey(request.method, request.routeOptions.url);
    if (!AGENT_ACCESS.has(route)) throw new HttpError(403, AGENT_KEY_ERRORS.FORBIDDEN);
    if (!all.take()) throw new HttpError(429, AGENT_KEY_ERRORS.TOO_MANY);
    if (PAID_AGENT_ROUTES.has(route) && !paid.take()) throw new HttpError(429, AGENT_KEY_ERRORS.TOO_MANY_PAID);
  };
}
