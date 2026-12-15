// Один запит до LLM одним повідомленням користувача — типовий виклик AI-кроків (критерії, синоніми, matching,
// релевантність, AI Вибір). Окремо від openrouter.ts: тести підміняють `openrouter.js` лише як `{ chat }`.
import { DEFAULT_MODEL } from './constants.js';
import { chat } from './openrouter.js';

export interface AskOptions {
  /** Модель OpenRouter; не задано — DEFAULT_MODEL. */
  model?: string;
  /** reasoning-режим (за налаштуванням користувача; типово вимкнено). */
  reasoning?: boolean;
}

/** Промпт → сирий текст відповіді (без code-fence). Кидає, як `chat()`. */
export function ask(prompt: string, options: AskOptions = {}): Promise<string> {
  return chat([{ role: 'user', content: prompt }], {
    model: options.model ?? DEFAULT_MODEL,
    reasoning: options.reasoning,
  });
}
