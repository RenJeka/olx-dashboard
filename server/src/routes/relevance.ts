import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import {
  ANALYSIS_ERRORS,
  JSON_EXPORT_INDENT,
  MANUAL_ZIP_CHUNK_SIZE,
  MAX_ANALYZE_IDS,
} from '../analysis/constants.js';
import { requireApiKey, requireSearch } from '../analysis/guards.js';
import { ZIP_EMPTY_RESULT, ZIP_FILES, numberedFile } from '../analysis/manualZip.js';
import { buildRelevanceZipInstructions, runRelevance } from '../analysis/relevance.js';
import { runJevRelevance } from '../analysis/jevEngine.js';
import { buildChunkListings } from '../analysis/prompts.js';
import { RELEVANCE_MERGE_PY_PATH, RELEVANCE_VERIFY_PY_PATH } from '../analysis/promptData.js';
import { chunk } from '../utils.js';
import { commitRelevance, getRelevanceTarget, setRelevanceTarget } from '../db/repos/analysis.js';
import { BadRequestError, errorMessage } from '../errors.js';
import { getLogger } from '../logger.js';
import { loadRelevanceScope, mergeRelevanceImport, resolveRelevanceTarget } from '../services/relevance.js';
import type { RelevanceItem, RelevanceResponse } from '../types.js';
import { parseIds, sendZip, type ZipEntry } from './http.js';

export async function relevanceRoutes(app: FastifyInstance): Promise<void> {
  // Цільовий товар (передзаповнюється query, якщо ще не збережений).
  app.get<{ Params: { id: string } }>('/api/searches/:id/relevance/target', async (req) => {
    const { id } = await requireSearch(Number(req.params.id));
    return { target: await getRelevanceTarget(id) };
  });

  app.put<{ Params: { id: string }; Body: { target?: string } }>(
    '/api/searches/:id/relevance/target',
    async (req) => {
      const { id } = await requireSearch(Number(req.params.id));
      await setRelevanceTarget(id, (req.body.target ?? '').trim());
      return { target: await getRelevanceTarget(id) };
    },
  );

  // Превʼю розбивки пре-фільтра (для UI): скільки піде в ШІ, скільки авто-відсіється. НЕ пише в БД.
  app.post<{ Params: { id: string }; Body: { target?: string; ids?: number[] } }>(
    '/api/searches/:id/relevance/preview',
    async (req) => {
      const { id } = await requireSearch(Number(req.params.id));
      const target = await resolveRelevanceTarget(id, req.body.target);
      const { listings, candidates, rejected } = await loadRelevanceScope(id, target, parseIds(req.body.ids));
      return { total: listings.length, candidates: candidates.length, autoRejected: rejected.length };
    },
  );

  // Авто-класифікація (чанки LLM або пул Jev на сервері). НЕ пише в БД.
  app.post<{
    Params: { id: string };
    Body: { target?: string; ids?: number[]; model?: string; engine?: string };
  }>('/api/searches/:id/relevance/analyze', async (req, reply) => {
    const { id } = await requireSearch(Number(req.params.id));
    requireApiKey();

    const target = await resolveRelevanceTarget(id, req.body.target);
    if (!target) throw new BadRequestError(ANALYSIS_ERRORS.NO_TARGET);
    const ids = parseIds(req.body.ids);
    if (ids.length > MAX_ANALYZE_IDS) throw new BadRequestError(ANALYSIS_ERRORS.TOO_MANY_IDS);

    const { aliases, listings } = await loadRelevanceScope(id, target, ids);
    try {
      if (req.body.engine === 'jev') {
        const result = await runJevRelevance(target, listings, aliases);
        getLogger('relevance').info({ searchId: id, model: result.model, usage: result.usage }, 'Jev: прогін релевантності');
        return result satisfies RelevanceResponse;
      }
      return (await runRelevance(target, listings, req.body.model, aliases)) satisfies RelevanceResponse;
    } catch (err) {
      return reply.code(500).send({ error: errorMessage(err) });
    }
  });

  // Ручний ZIP-пакет: prompt.txt + descriptions/chunk-NNN.json (без analyze.py).
  app.post<{ Params: { id: string }; Body: { target?: string; ids?: number[] } }>(
    '/api/searches/:id/relevance/package.zip',
    async (req, reply) => {
      const { id } = await requireSearch(Number(req.params.id));

      const target = await resolveRelevanceTarget(id, req.body.target);
      if (!target) throw new BadRequestError(ANALYSIS_ERRORS.NO_TARGET);
      // У ZIP кладемо лише кандидатів (відсіяні евристикою додаються при import).
      const { aliases, candidates } = await loadRelevanceScope(id, target, parseIds(req.body.ids));

      const entries: ZipEntry[] = [
        { name: ZIP_FILES.PROMPT, content: buildRelevanceZipInstructions(target, aliases) },
        { name: ZIP_FILES.MERGE_PY, content: readFileSync(RELEVANCE_MERGE_PY_PATH) },
        { name: ZIP_FILES.VERIFY_PY, content: readFileSync(RELEVANCE_VERIFY_PY_PATH) },
      ];
      chunk(candidates, MANUAL_ZIP_CHUNK_SIZE).forEach((group, idx) => {
        entries.push({
          name: numberedFile(ZIP_FILES.DESCRIPTIONS, idx),
          content: JSON.stringify(buildChunkListings(group), null, JSON_EXPORT_INDENT),
        });
        // Порожня заготовка проміжного файлу-класифікації на КОЖЕН чанк: слабкій моделі легше
        // заповнити наявний файл (гарантована назва/шлях, видно чек-лист), ніж створювати з нуля;
        // незаповнені (`[]`) спіймає verify.py як БРАКУЄ id (як у AI Вибір, docs/ai-flow.md).
        entries.push({ name: numberedFile(ZIP_FILES.CLASSIFICATIONS, idx), content: ZIP_EMPTY_RESULT });
      });
      return sendZip(req, reply, `relevance-search-${id}.zip`, entries);
    },
  );

  // Парс вставленої відповіді + мерж у накопичене (за id). НЕ пише в БД.
  // ids — той самий scope, що й у package.zip: на ньому проганяємо пре-фільтр, щоб відсіяні
  // евристикою (їх немає у ZIP/відповіді) теж потрапили у результат як relevant=false.
  app.post<{
    Params: { id: string };
    Body: { raw?: string; accumulated?: RelevanceItem[]; ids?: number[]; target?: string };
  }>('/api/searches/:id/relevance/import', async (req) => {
    const { id } = await requireSearch(Number(req.params.id));
    if (!req.body.raw) throw new BadRequestError(ANALYSIS_ERRORS.EMPTY_RESPONSE);

    const target = await resolveRelevanceTarget(id, req.body.target);
    const scope = await loadRelevanceScope(id, target, parseIds(req.body.ids));
    const response: RelevanceResponse = {
      results: mergeRelevanceImport(req.body.raw, req.body.accumulated, scope),
      errors: [],
    };
    return response;
  });

  // Commit: UPDATE ai_relevant/* у транзакції. Ручні override (source='manual') НЕ перетираємо.
  app.post<{
    Params: { id: string };
    Body: { items?: RelevanceItem[]; source?: string };
  }>('/api/searches/:id/relevance/commit', async (req) => {
    const { id } = await requireSearch(Number(req.params.id));

    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const source = req.body.source === 'import' ? 'import' : 'api';

    // Транзакція в репозиторії; ручні override (source='manual') не перетираються.
    return { committed: await commitRelevance(id, items, source) };
  });
}
