import { describe, expect } from 'vitest';
import { makeCriterionGroup } from '../test/factories';
import { runCases } from '../test/table';
import { detachGroupAlias, matchesCriterionFilter, phraseKey, toggleGroupEnabled } from './criteria';

const scratches = makeCriterionGroup({ name: 'подряпини', aliases: ['потертості', 'сколи'], enabled: false });
const battery = makeCriterionGroup({ name: 'слабка батарея' });

describe('toggleGroupEnabled', () => {
  runCases([
    {
      name: 'toggleGroupEnabled — перемикає лише названий пункт',
      run: () => toggleGroupEnabled([scratches, battery], 'слабка батарея'),
      expected: [scratches, expect.objectContaining({ name: 'слабка батарея', enabled: false })],
    },
    {
      name: 'toggleGroupEnabled — невідома назва — без змін',
      run: () => toggleGroupEnabled([scratches], 'інше'),
      expected: [scratches],
    },
    { name: 'toggleGroupEnabled — порожній список', run: () => toggleGroupEnabled([], 'інше'), expected: [] },
  ]);
});

describe('detachGroupAlias', () => {
  runCases([
    {
      name: 'detachGroupAlias — синонім стає окремим пунктом поруч із тією ж позначкою «в аналізі»',
      run: () => detachGroupAlias([scratches, battery], 'подряпини', 'сколи'),
      expected: [
        expect.objectContaining({ name: 'подряпини', aliases: ['потертості'] }),
        { name: 'сколи', aliases: [], enabled: false },
        battery,
      ],
    },
    {
      name: 'detachGroupAlias — пункт, який `keep` лишає, не змінюється',
      run: () =>
        detachGroupAlias(
          [{ ...scratches, base: { categoryId: 1, label: 'Телефони' } }, scratches],
          'подряпини',
          'сколи',
          (g) => !!g.base,
        ),
      expected: [
        { ...scratches, base: { categoryId: 1, label: 'Телефони' } },
        expect.objectContaining({ name: 'подряпини', aliases: ['потертості'] }),
        { name: 'сколи', aliases: [], enabled: false },
      ],
    },
    {
      name: 'detachGroupAlias — невідомий пункт — без змін',
      run: () => detachGroupAlias([battery], 'подряпини', 'сколи'),
      expected: [battery],
    },
  ]);
});

describe('matchesCriterionFilter', () => {
  runCases([
    { name: 'matchesCriterionFilter — порожній фільтр — усі', run: () => matchesCriterionFilter(battery, ''), expected: true },
    {
      name: 'matchesCriterionFilter — збіг у синонімі без регістру',
      run: () => matchesCriterionFilter(scratches, phraseKey('ПОТЕРТ')),
      expected: true,
    },
    {
      name: 'matchesCriterionFilter — без збігу',
      run: () => matchesCriterionFilter(scratches, phraseKey('батарея')),
      expected: false,
    },
  ]);
});
