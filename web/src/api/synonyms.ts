import { useMutation } from '@tanstack/react-query';
import { api } from './base';

/** Готовий промпт генерації синонімів (ручний режим) — stateless, не залежить від searchId. */
export function fetchSynonymsPrompt(query: string): Promise<{ prompt: string }> {
  return api<{ prompt: string }>('/api/search-synonyms/prompt', {
    method: 'POST',
    json: { query },
  });
}

/** Авто-генерація синонімів (OpenRouter). */
export function useGenerateSynonyms() {
  return useMutation({
    mutationFn: ({ query, model }: { query: string; model?: string }) =>
      api<{ synonyms: string[] }>('/api/search-synonyms/generate', {
        method: 'POST',
        json: { query, model },
      }),
  });
}

/** Парс вставленої відповіді з синонімами. */
export function useImportSynonyms() {
  return useMutation({
    mutationFn: ({ raw }: { raw: string }) =>
      api<{ synonyms: string[] }>('/api/search-synonyms/import', {
        method: 'POST',
        json: { raw },
      }),
  });
}
