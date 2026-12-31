import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db.js';
import { createSearch, resetDb } from '../test/db.js';
import { loadSearch } from './searchLoader.js';

// Характеризаційний тест (docs/plans/refactor-clean-architecture.md, фаза 5) — до перенесення SQL у репозиторій.
let searchId: number;

beforeEach(async () => {
  await resetDb();
  searchId = await createSearch({}, { name: 'Айфони', query: 'iphone 13' });
});

describe('loadSearch', () => {
  it('рядок пошуку → SearchConfig із розібраними JSON-полями', async () => {
    await db.execute({
      sql: 'UPDATE searches SET api_filters = ?, query_synonyms = ?, category_id = 37, base_category_id = 80 WHERE id = ?',
      args: [JSON.stringify({ ranges: { price: { from: 100 } } }), JSON.stringify(['айфон 13']), searchId],
    });
    expect(await loadSearch(searchId)).toEqual({
      id: searchId,
      name: 'Айфони',
      query: 'iphone 13',
      categoryId: 37,
      apiFilters: { ranges: { price: { from: 100 } } },
      querySynonyms: ['айфон 13'],
      baseCategoryId: 80,
    });
  });

  it('битий JSON → порожні фільтри; синоніми — лише рядки', async () => {
    await db.execute({
      sql: "UPDATE searches SET api_filters = '{bad', query_synonyms = '[1, \"a\"]' WHERE id = ?",
      args: [searchId],
    });
    expect(await loadSearch(searchId)).toMatchObject({ apiFilters: {}, querySynonyms: ['a'] });
  });

  it('невідомий пошук → null', async () => {
    expect(await loadSearch(searchId + 1)).toBeNull();
  });
});
