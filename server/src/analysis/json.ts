// Розбір JSON із відповіді LLM: спільне для авто (OpenRouter) і ручного режиму (вставлений текст із чату).

/** Знімає ```json … ``` обгортку (модель чи ручна вставка часто її додають). */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? (fenced[1] as string).trim() : trimmed;
}

/** Дістає перший JSON-обʼєкт/масив із тексту (на випадок зайвих слів навколо). */
export function extractJson(text: string): string {
  const stripped = stripCodeFence(text);
  const first = stripped.search(/[[{]/);
  if (first === -1) return stripped;
  const last = Math.max(stripped.lastIndexOf(']'), stripped.lastIndexOf('}'));
  if (last <= first) return stripped;
  return stripped.slice(first, last + 1);
}

/** Список із відповіді: голий масив АБО `{[key]: [...]}`; інакше `null` — що з цим робити, вирішує викликач. */
export function unwrapList(data: unknown, key: string): unknown[] | null {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    const value = (data as Record<string, unknown>)[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}
