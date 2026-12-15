import type { FastifyInstance } from 'fastify';
import { ANALYSIS_SOURCE, DEFAULT_MODEL, MANUAL_MODEL } from '../../analysis/constants.js';
import { requireMode } from '../../analysis/guards.js';
import { appendBullets, formatBullets } from '../../analysis/text.js';
import { commitListingCriteria } from '../../db/repos/analysis.js';
import type { CommitItem } from '../../types.js';

export async function commitRoutes(app: FastifyInstance): Promise<void> {
  // merge='replace' (дефолт) — перезаписати поле; merge='append' — додати нові пункти до
  // наявних (дедуплікація за нормалізованим текстом, наявні зберігаються, нічого не затирається).
  app.post<{
    Body: { mode?: string; items?: CommitItem[]; model?: string; source?: string; merge?: string };
  }>('/api/listings/analyze/commit', async (req) => {
    const mode = requireMode(req.body.mode);
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const source = req.body.source === ANALYSIS_SOURCE.API ? ANALYSIS_SOURCE.API : ANALYSIS_SOURCE.IMPORT;
    const model = req.body.model ?? (source === ANALYSIS_SOURCE.IMPORT ? MANUAL_MODEL : DEFAULT_MODEL);
    const append = req.body.merge === 'append';

    const updated = await commitListingCriteria(mode, items, { source, model, append }, (existing, criteria) =>
      formatBullets(append ? appendBullets(existing, criteria) : criteria),
    );
    return { updated };
  });
}
