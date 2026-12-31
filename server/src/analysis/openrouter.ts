// OpenRouter-клієнт (авто-режим). Звичайний fetch, без нової залежності.
import { logWarn } from '../logger.js';
import { getApiKey } from './config.js';
import {
  OPENROUTER_ERROR_DETAIL_MAX_CHARS,
  OPENROUTER_MAX_ATTEMPTS,
  OPENROUTER_REFERER,
  OPENROUTER_RESPONSE_FORMAT,
  OPENROUTER_RETRYABLE_4XX,
  OPENROUTER_TIMEOUT_MS,
  OPENROUTER_TITLE,
  OPENROUTER_URL,
} from './constants.js';
import { errorMessage } from '../errors.js';
import { stripCodeFence } from './json.js';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface ChatOptions {
  model: string;
  /** reasoning-режим (дефолт вимкнено) — за налаштуванням користувача. */
  reasoning?: boolean;
}

/** HTTP-відповідь OpenRouter з помилкою; `retryable` — чи має сенс повторити той самий запит. */
class OpenRouterHttpError extends Error {
  readonly retryable: boolean;
  constructor(status: number, detail: string) {
    super(`OpenRouter HTTP ${status}: ${detail.slice(0, OPENROUTER_ERROR_DETAIL_MAX_CHARS)}`);
    this.retryable = status >= 500 || OPENROUTER_RETRYABLE_4XX.includes(status);
  }
}

/** Облік вартості виклику (OpenRouter usage accounting). */
export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  /** USD; 0, якщо OpenRouter не повернув cost. */
  cost: number;
}

/**
 * Один виклик chat-completions. Повертає сирий текст відповіді (без code-fence). Кожна спроба — з таймаутом
 * OPENROUTER_TIMEOUT_MS; повтор — на мережевій помилці, таймауті, 5xx/408/429 чи порожній відповіді, але не на
 * решті 4xx. Кидає, якщо ключа немає або всі спроби невдалі.
 */
export async function chat(messages: ChatMessage[], options: ChatOptions): Promise<string> {
  return (await chatWithUsage(messages, options)).content;
}

/** Як chat(), але ще й з usage (токени + вартість) — для замірів вартості (jev-пілот). */
export async function chatWithUsage(
  messages: ChatMessage[],
  options: ChatOptions,
): Promise<{ content: string; usage: ChatUsage }> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY не налаштовано (авто-режим недоступний)');
  }

  const body: Record<string, unknown> = {
    model: options.model,
    messages,
    response_format: OPENROUTER_RESPONSE_FORMAT,
  };
  if (options.reasoning) {
    body.reasoning = { enabled: true };
  } else {
    body.reasoning = { enabled: false };
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < OPENROUTER_MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': OPENROUTER_REFERER,
          'X-Title': OPENROUTER_TITLE,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
      });

      if (!res.ok) throw new OpenRouterHttpError(res.status, await res.text().catch(() => ''));

      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) throw new Error('OpenRouter повернув порожню відповідь');

      return {
        content: stripCodeFence(content),
        usage: {
          prompt_tokens: json.usage?.prompt_tokens ?? 0,
          completion_tokens: json.usage?.completion_tokens ?? 0,
          cost: json.usage?.cost ?? 0,
        },
      };
    } catch (err) {
      lastErr = err;
      logWarn(
        'analysis',
        `openrouter attempt=${attempt + 1}/${OPENROUTER_MAX_ATTEMPTS}`,
        errorMessage(err),
        { model: options.model },
      );
      if (err instanceof OpenRouterHttpError && !err.retryable) break;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
