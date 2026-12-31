import { describe, expect, it } from 'vitest';
import { appendBullets, formatBullets, parseBullets } from './bullets.js';

// Формат TEXT-полів pros/cons (`• item\n• item`) — спільний для скрейпера (localFilters), аналізу і сервісів.
describe('bullets', () => {
  it('parseBullets: порожнє → [], маркер на початку рядка і пробіли зрізаються, порожні рядки відкидаються', () => {
    expect(parseBullets(null)).toEqual([]);
    expect(parseBullets('')).toEqual([]);
    expect(parseBullets('• один\n•два\n\n  три  \nчотири')).toEqual(['один', 'два', 'три', 'чотири']);
    // Маркер зрізається лише на самому початку рядка (до trim) — так було завжди.
    expect(parseBullets('  • з відступом')).toEqual(['• з відступом']);
  });

  it('formatBullets: кожен пункт із префіксом «• », порожній масив → ""', () => {
    expect(formatBullets(['а', 'б'])).toBe('• а\n• б');
    expect(formatBullets([])).toBe('');
  });

  it('formatBullets ↔ parseBullets — пара без втрат', () => {
    expect(parseBullets(formatBullets(['x', 'y z']))).toEqual(['x', 'y z']);
  });

  it('appendBullets: наявні в своєму порядку + нові без дублів без урахування регістру', () => {
    expect(appendBullets('• Б\n• а', ['А', 'в', 'б', 'г'])).toEqual(['Б', 'а', 'в', 'г']);
    expect(appendBullets(null, ['x'])).toEqual(['x']);
    expect(appendBullets(undefined, [])).toEqual([]);
  });
});
