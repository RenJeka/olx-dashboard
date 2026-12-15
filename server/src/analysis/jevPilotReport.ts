// Звіт Jev-пілота (cli/jevPilot.ts, docs/plans/old/jev-model.md): вартість варіантів і згода з еталонами — чиста
// функція над уже зібраними результатами, без мережі й файлів.
import type { AnalysisMode, CriterionGroup } from '../types.js';
import { criteriaAbove, type JevResult } from './jev.js';

/** Пороги ймовірності, на яких звіт рахує метрики Jev. */
const THRESHOLDS = [0.3, 0.5, 0.7, 0.9];

/** Облік вартості одного варіанта прогону. */
export interface CostLine {
  variant: string;
  listings: number;
  requests: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
}

interface Confusion {
  n: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

function confusion(pred: Map<number, boolean>, gold: Map<number, boolean>): Confusion {
  const c: Confusion = { n: 0, tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const [id, g] of gold) {
    const p = pred.get(id);
    if (p === undefined) continue;
    c.n++;
    if (p && g) c.tp++;
    else if (p && !g) c.fp++;
    else if (!p && g) c.fn++;
    else c.tn++;
  }
  return c;
}

const pct = (a: number, b: number) => (b === 0 ? '—' : `${Math.round((100 * a) / b)}%`);

function confusionCells(c: Confusion): string {
  return `${c.n} | ${pct(c.tp, c.tp + c.fp)} | ${pct(c.tp, c.tp + c.fn)} | ${pct(c.tp + c.tn, c.n)} | ${c.tp}/${c.fp}/${c.fn}/${c.tn}`;
}

function atThreshold(probs: Map<number, number>, t: number): Map<number, boolean> {
  return new Map([...probs].map(([id, p]) => [id, p >= t]));
}

/** Пари (id|mode|criterion) для порівняння множин критеріїв. */
function pairKeys(byId: Map<number, Record<AnalysisMode, string[]>>): Set<string> {
  const s = new Set<string>();
  for (const [id, rec] of byId) for (const mode of ['cons', 'pros'] as const) for (const c of rec[mode]) s.add(`${id}|${mode}|${c.toLowerCase()}`);
  return s;
}

function setAgreement(pred: Set<string>, ref: Set<string>): string {
  let tp = 0;
  for (const k of pred) if (ref.has(k)) tp++;
  return `${pct(tp, pred.size)} | ${pct(tp, ref.size)} | ${tp}/${pred.size - tp}/${ref.size - tp}`;
}

const usd = (n: number) => `$${n.toFixed(6)}`;
const per1000 = (cost: number, listings: number) => (listings === 0 ? '—' : `$${((cost / listings) * 1000).toFixed(4)}`);

/** Усе, що потрібно звіту: опис вибірки, еталони й результати варіантів. */
export interface PilotReportInput {
  createdAt: string;
  search: { id: number; query: string };
  target: string;
  aliases: string[];
  /** Скільки синонімів пішло в питання Jev (решта обрізана). */
  jevAliasCount: number;
  sampleSize: number;
  /** Оголошень у AI після префільтра. */
  candidates: number;
  uniqueStates: number;
  /** Еталон релевантності: ручна розмітка. */
  gold: Map<number, boolean>;
  /** Еталон релевантності: збережений результат LLM. */
  llmStored: Map<number, boolean>;
  storedCriteria: Map<number, Record<AnalysisMode, string[]>>;
  criteria: Record<AnalysisMode, CriterionGroup[]>;
  hasCriteria: boolean;
  relThreshold: number;
  costs: CostLine[];
  /** Відсіяні префільтром — вердикт «ні» для будь-якого рушія. */
  rejectedIds: number[];
  llmRel: Map<number, boolean>;
  /** Варіант → id → p(relevant). */
  rel: Map<string, Map<number, number>>;
  llmCrit: Map<number, Record<AnalysisMode, string[]>>;
  /** Варіант → id → відповіді критеріїв. */
  crit: Map<string, Map<number, JevResult>>;
}

/** report.md: вартість варіантів, крок 1 (релевантність) і крок 2 (мінуси/плюси) проти наявних еталонів. */
export function renderReport(input: PilotReportInput): string {
  const { createdAt, search, target, aliases, jevAliasCount, sampleSize, candidates, uniqueStates } = input;
  const { gold, llmStored, storedCriteria, criteria, hasCriteria, relThreshold, costs, rejectedIds } = input;
  const { llmRel, rel, llmCrit, crit } = input;
  const md: string[] = [];
  md.push(`# Jev-пілот — звіт`, '');
  md.push(`- Дата: ${createdAt}; пошук #${search.id} «${search.query}», ціль «${target}»${aliases.length ? `, синоніми: ${aliases.join(', ')}` : ''}; у питанні Jev синонімів ${jevAliasCount}.`);
  md.push(`- Вибірка ${sampleSize}; у AI після префільтра ${candidates}; унікальних state ${uniqueStates}.`);
  md.push(`- Еталон релевантності: manual ${gold.size}, збережений LLM ${llmStored.size}. Збережених аналізів мінусів/плюсів: ${storedCriteria.size}.`);
  md.push(`- Критеріїв: мінуси ${criteria.cons.length}, плюси ${criteria.pros.length}. Поріг релевантності для A2/B: ${relThreshold}.`, '');

  md.push('## Вартість', '', '| Варіант | Оголошень | Запитів | Помилок | Вхідних токенів/оголошення | Вартість | На 1000 оголошень |', '|---|---|---|---|---|---|---|');
  for (const c of costs) {
    md.push(`| ${c.variant} | ${c.listings} | ${c.requests} | ${c.errors} | ${c.listings ? Math.round(c.inputTokens / c.listings) : '—'} | ${usd(c.cost)} | ${per1000(c.cost, c.listings)} |`);
  }
  const sum = (prefix: string[]) => costs.filter((c) => prefix.some((p) => c.variant.startsWith(p))).reduce((s, c) => s + c.cost, 0);
  md.push('', `Шляхи на ${candidates} оголошень (після префільтра): L = ${usd(sum(['L1', 'L2']))}, A = A1-short + A2 = ${usd(sum(['A1-short', 'A2']))}, B = ${usd(sum(['B ']))}.`);
  md.push('Увага: вартість LLM (L) залежить від `usage.cost` OpenRouter; 0 означає, що провайдер не віддав cost.', '');

  // Відсіяні код-префільтром — вердикт «ні» для будь-якого рушія (як у проді), а не «немає даних».
  const withRejected = (pred: Map<number, boolean>) => new Map([...rejectedIds.map((id): [number, boolean] => [id, false]), ...pred]);
  md.push('## Крок 1 — релевантність', '', 'Колонки: n | precision | recall | accuracy | tp/fp/fn/tn. Відсіяні префільтром рахуються як «ні».', '');
  for (const [refName, ref] of [['manual (золото)', gold], ['збережений LLM', llmStored]] as const) {
    if (ref.size === 0) continue;
    md.push(`### Проти: ${refName}`, '', '| Варіант | Поріг | n | P | R | Acc | tp/fp/fn/tn |', '|---|---|---|---|---|---|---|');
    if (llmRel.size) md.push(`| L1 свіжий LLM | — | ${confusionCells(confusion(withRejected(llmRel), ref))} |`);
    for (const [name, probs] of rel) for (const t of THRESHOLDS) md.push(`| ${name} | ${t} | ${confusionCells(confusion(withRejected(atThreshold(probs, t)), ref))} |`);
    md.push('');
  }

  const restrict = <T,>(m: Map<number, T>, ids: Set<number>) => new Map([...m].filter(([id]) => ids.has(id)));
  const critRefs: [string, Map<number, Record<AnalysisMode, string[]>>][] = [
    ['збережений LLM', storedCriteria],
    ['свіжий L2', llmCrit],
  ];
  for (const [refName, ref] of critRefs) {
    if (!hasCriteria || ref.size === 0) continue;
    md.push(`## Крок 2 — мінуси/плюси проти: ${refName}`, '', 'Колонки: precision | recall | tp/fp/fn (пари оголошення×критерій, лише оголошення з обох боків).', '');
    md.push('| Варіант | Поріг | P | R | tp/fp/fn |', '|---|---|---|---|---|');
    if (ref !== llmCrit && llmCrit.size) {
      const ids = new Set([...llmCrit.keys()].filter((id) => ref.has(id)));
      md.push(`| L2 свіжий LLM | — | ${setAgreement(pairKeys(restrict(llmCrit, ids)), pairKeys(restrict(ref, ids)))} |`);
    }
    for (const [name, results] of crit) {
      const ids = new Set([...results.keys()].filter((id) => ref.has(id)));
      for (const t of THRESHOLDS) {
        const pred = new Map([...results].filter(([id]) => ids.has(id)).map(([id, r]) => [id, criteriaAbove(r, criteria, t)]));
        md.push(`| ${name} | ${t} | ${setAgreement(pairKeys(pred), pairKeys(restrict(ref, ids)))} |`);
      }
    }
    md.push('');
  }

  return md.join('\n');
}
