import type { CoverageCandidate, CoverageMiss, RawListing } from '../types.js';

const COVERAGE_NOTE_PREFIX = 'auto-disabled: coverage miss_count=';

/**
 * Ідемпотентно дописує маркер причини у note (патерн olx_status-disable з normalizer.ts).
 * `threshold` потрапляє у маркер (`miss_count=1` для deep / `=2` для normal); перевірка
 * за префіксом, тож повторний disable не дублює маркер навіть з іншим порогом.
 */
function appendCoverageNote(note: string | null, threshold: number): string {
  const marker = `${COVERAGE_NOTE_PREFIX}${threshold}`;
  if (note != null && note.includes(COVERAGE_NOTE_PREFIX)) return note;
  if (note == null || note === '') return marker;
  return `${note}\n${marker}`;
}

/**
 * Вісь вікна покриття (docs/business-rules.md, CLAUDE.md): нижня межа — lastRefreshAt ОСТАННЬОГО елемента
 * `fetched` (низ останньої сторінки; не min() — промо-вкраплення поза порядком розтягнули б вікно) або `null`,
 * якщо `exhausted` (видачу вичерпано, вікно = вся видача). `undefined` — осі немає (порожній fetched без
 * exhausted, не-GraphQL дані): вердикти неможливі, прохід пропускається.
 */
export function coverageWindowFloor(fetched: RawListing[], exhausted: boolean): string | null | undefined {
  if (exhausted) return null;
  const lastItem = fetched[fetched.length - 1];
  return lastItem?.lastRefreshAt ?? undefined;
}

/**
 * Рішення вікна покриття для кандидатів: кожному miss_count + 1; при miss_count ≥ `threshold` і
 * (status_source='auto' OR status='rejected') — disable з маркером причини в note.
 */
export function decideCoverageMisses(
  candidates: CoverageCandidate[],
  threshold: number,
): { misses: CoverageMiss[]; disabledCount: number } {
  let disabledCount = 0;
  const misses: CoverageMiss[] = [];
  for (const candidate of candidates) {
    const missCount = candidate.miss_count + 1;
    const becomesDisabled =
      missCount >= threshold &&
      (candidate.status_source === 'auto' || candidate.status === 'rejected');

    if (becomesDisabled) {
      disabledCount++;
      misses.push({ id: candidate.id, missCount, disableNote: appendCoverageNote(candidate.note, threshold) });
    } else {
      misses.push({ id: candidate.id, missCount, disableNote: null });
    }
  }
  return { misses, disabledCount };
}
