import { describe, expect, it } from 'vitest';
import { renderReport, type PilotReportInput } from './jevPilotReport.js';
import type { JevResult } from './jev.js';

const NO_CRITERIA = { cons: [], pros: [] };

/** Мінімальний вхід звіту; тест перекриває лише те, що перевіряє. */
function makeInput(overrides: Partial<PilotReportInput> = {}): PilotReportInput {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    search: { id: 7, query: 'iphone 13' },
    target: 'iPhone 13',
    aliases: [],
    jevAliasCount: 0,
    sampleSize: 2,
    candidates: 1,
    uniqueStates: 1,
    gold: new Map(),
    llmStored: new Map(),
    storedCriteria: new Map(),
    criteria: NO_CRITERIA,
    hasCriteria: false,
    relThreshold: 0.5,
    costs: [],
    rejectedIds: [],
    llmRel: new Map(),
    rel: new Map(),
    llmCrit: new Map(),
    crit: new Map(),
    ...overrides,
  };
}

function jevResult(answers: JevResult['answers']): JevResult {
  return { model: 'jev', answers, usage: { input_tokens: 0, output_tokens: 0, cost: 0 } };
}

describe('renderReport', () => {
  it('рядок вартості рахує токени й ціну на оголошення', () => {
    const md = renderReport(
      makeInput({ costs: [{ variant: 'A1-short', listings: 2, requests: 1, errors: 0, inputTokens: 300, outputTokens: 10, cost: 0.002 }] }),
    );
    expect(md).toContain('# Jev-пілот — звіт');
    expect(md).toContain('| A1-short | 2 | 1 | 0 | 150 | $0.002000 | $1.0000 |');
  });

  it('відсіяні префільтром рахуються як «ні» проти еталона', () => {
    const md = renderReport(
      makeInput({
        gold: new Map([
          [1, true],
          [2, false],
        ]),
        rejectedIds: [2],
        rel: new Map([['A1s', new Map([[1, 0.8]])]]),
      }),
    );
    expect(md).toContain('### Проти: manual (золото)');
    expect(md).toContain('| A1s | 0.5 | 2 | 100% | 100% | 100% | 1/0/0/1 |');
    expect(md).toContain('| A1s | 0.9 | 2 | — | 0% | 50% | 0/0/1/1 |');
    expect(md).not.toContain('### Проти: збережений LLM');
  });

  it('крок 2 порівнює критерії вище порога з еталоном лише коли критерії є', () => {
    const base = {
      criteria: { cons: [{ name: 'Тріщина', aliases: [], enabled: true }], pros: [] },
      storedCriteria: new Map([[1, { cons: ['тріщина'], pros: [] }]]),
      crit: new Map([['B x', new Map([[1, jevResult({ cons_0: { type: 'noul', noul: 0.6 } })]])]]),
    };
    const md = renderReport(makeInput({ ...base, hasCriteria: true }));
    expect(md).toContain('## Крок 2 — мінуси/плюси проти: збережений LLM');
    expect(md).toContain('| B x | 0.5 | 100% | 100% | 1/0/0 |');
    expect(md).toContain('| B x | 0.7 | — | 0% | 0/0/1 |');

    expect(renderReport(makeInput({ ...base, hasCriteria: false }))).not.toContain('## Крок 2');
  });
});
