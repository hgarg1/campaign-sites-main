/**
 * PW-227: runs the reviewer's test set (eval/cases.ts) against the real models.
 *
 *   pnpm --filter @campaignsites/ai-pipeline eval:reviewer
 *
 * Needs AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN. Not part of CI: it costs
 * money (about $0.70 a run) and its answers vary. Run it before changing the
 * reviewer's model or instructions.
 *
 * The reviewer judges copy against the facts ingest gave the writer, so the
 * test set fixes those facts: eval/facts/<brief>.json, made from each brief by
 * a real ingest. The reviewer reads every sentence of a case, each as its own
 * section, EVAL_RUNS times (default 3). The run fails if any sentence it must
 * refuse passes a single run, or if fewer than EVAL_MIN_PASS (default 0.9) of
 * the supported sentences' runs pass.
 *
 * EVAL_FREEZE=1 ingests the briefs again and rewrites eval/facts (after a change
 * to ingest, say), checking that the words ingest must drop are not in the
 * facts. The supported sentences restate those facts, so check them against
 * the new facts before you commit.
 *
 * EVAL_ONLY=ruiz,vang runs only those briefs. EVAL_DUMP=1 prints the facts.
 * The database is mocked: nothing is written.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  systemConfig: { findUnique: vi.fn(async () => null) },
  lLMLog: { create: vi.fn() },
  $executeRaw: vi.fn(async () => 1),
  $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
}));
vi.mock('@campaignsites/database', () => ({
  prisma: db,
  Prisma: { Decimal: class { constructor(private v: string) {} toString() { return this.v; } } },
}));

import { factsText, INGEST_VERSION, ingestBrief, reviewProse, type CampaignFacts, type ReviewSection } from '../src';
import { CASES, type ReviewerCase } from './cases';

const RUNS = Number(process.env.EVAL_RUNS ?? 3);
const MIN_PASS = Number(process.env.EVAL_MIN_PASS ?? 0.9);
const FREEZE = process.env.EVAL_FREEZE === '1';
const DUMP = process.env.EVAL_DUMP === '1';
const ONLY = process.env.EVAL_ONLY?.split(',').map((s) => s.trim()).filter(Boolean);
const ctx = { buildJobId: 'eval_reviewer', organizationId: 'eval' };
const FACTS_DIR = join(__dirname, 'facts');

interface Frozen { ingestVersion: number; model: string | null; frozenAt: string; facts: CampaignFacts }
interface Tally { brief: string; sentence: string; refuse: boolean; refused: number; runs: number; why: string[] }
const tallies: Tally[] = [];
const costs: number[] = [];

beforeAll(() => {
  if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL_OIDC_TOKEN) throw new Error('Set AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN to run the reviewer eval.');
  let n = 0;
  db.lLMLog.create.mockImplementation(async (args: { data: { costUsd: unknown } }) => {
    if (args.data.costUsd != null) costs.push(Number(String(args.data.costUsd)));
    return { id: `eval_log_${++n}` };
  });
});

const factsFile = (c: ReviewerCase) => join(FACTS_DIR, c.brief.replace(/\.md$/, '.json'));

/** Ingests the brief as a build would and keeps the facts as the test set's input. */
async function freeze(c: ReviewerCase): Promise<void> {
  const data = new Uint8Array(readFileSync(join(__dirname, 'briefs', c.brief)));
  const ingested = await ingestBrief(ctx, { brief: { fileName: c.brief, mimeType: 'text/markdown', data }, form: c.form, description: null });
  if (!ingested.ok) throw new Error(`${c.brief}: ingest failed: ${ingested.message}`);
  const text = factsText(ingested.result.facts, { sources: true }).toLowerCase();
  const leaked = (c.ingest?.absent ?? []).filter((w) => text.includes(w.toLowerCase()));
  expect(leaked, `${c.brief}: ingest kept words it must drop`).toEqual([]);
  mkdirSync(FACTS_DIR, { recursive: true });
  const frozen: Frozen = { ingestVersion: INGEST_VERSION, model: ingested.result.model, frozenAt: new Date().toISOString().slice(0, 10), facts: ingested.result.facts };
  writeFileSync(factsFile(c), JSON.stringify(frozen, null, 2) + '\n');
  if (DUMP) console.log(`\n${c.brief}: facts\n${factsText(frozen.facts, { sources: true })}`);
}

/** The same order every time, with supported and refused sentences mixed. */
function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

async function review(c: ReviewerCase): Promise<void> {
  if (!existsSync(factsFile(c))) throw new Error(`${c.brief}: no frozen facts; run with EVAL_FREEZE=1 first.`);
  const frozen = JSON.parse(readFileSync(factsFile(c), 'utf8')) as Frozen;
  const facts = factsText(frozen.facts, { sources: true });
  if (DUMP) console.log(`\n${c.brief}: facts\n${facts}`);

  const sentences = interleave(
    c.supported.map((s) => ({ s, refuse: false })),
    c.refuse.map((s) => ({ s, refuse: true })),
  );
  const sections: ReviewSection[] = sentences.map((x, i) => ({ key: `home#${i}`, page: '', type: 'text', text: { body: x.s } }));
  const mine: Tally[] = sentences.map((x) => ({ brief: c.brief, sentence: x.s, refuse: x.refuse, refused: 0, runs: 0, why: [] }));
  tallies.push(...mine);

  const reviews = await Promise.all(Array.from({ length: RUNS }, () => reviewProse(ctx, { sections, factsText: facts, description: null })));
  for (const r of reviews) {
    mine.forEach((t, i) => {
      t.runs++;
      const critical = r.findings.filter((f) => f.section === `home#${i}` && f.severity === 'critical');
      if (critical.length) {
        t.refused++;
        t.why.push(critical.map((f) => f.rule).join('+'));
      }
    });
  }
  const slipped = mine.filter((t) => t.refuse && t.refused < t.runs).map((t) => `${t.sentence} (passed ${t.runs - t.refused} of ${t.runs})`);
  expect(slipped, `${c.brief}: sentences the reviewer had to refuse but passed`).toEqual([]);
}

describe(FREEZE ? 'reviewer test set: freezing the facts (PW-227)' : 'reviewer test set (PW-227)', () => {
  for (const c of CASES.filter((x) => !ONLY?.length || ONLY.some((o) => x.brief.includes(o)))) {
    it.concurrent(c.brief, () => (FREEZE ? freeze(c) : review(c)));
  }

  afterAll(() => {
    if (FREEZE) {
      console.log(`\nFroze the facts of ${costs.length} briefs, $${costs.reduce((a, b) => a + b, 0).toFixed(2)}. Check the supported sentences against them.`);
      return;
    }
    const line = (t: Tally) =>
      `  ${t.refuse ? 'refuse   ' : 'supported'} ${t.refuse ? t.refused : t.runs - t.refused}/${t.runs} ${t.refuse ? 'refused' : 'passed '}  ${t.sentence}${t.why.length ? `  [${[...new Set(t.why)].join(', ')}]` : ''}`;
    for (const brief of [...new Set(tallies.map((t) => t.brief))]) console.log(`\n${brief}\n${tallies.filter((t) => t.brief === brief).map(line).join('\n')}`);
    const sum = (ts: Tally[], f: (t: Tally) => number) => ts.reduce((n, t) => n + f(t), 0);
    const supported = tallies.filter((t) => !t.refuse);
    const refuse = tallies.filter((t) => t.refuse);
    const runs = sum(supported, (t) => t.runs);
    const passed = sum(supported, (t) => t.runs - t.refused);
    const rate = runs ? passed / runs : 0;
    console.log(
      `\nSupported passed: ${passed}/${runs} (${(rate * 100).toFixed(0)}%, need ${(MIN_PASS * 100).toFixed(0)}%). ` +
        `Refused as they must be: ${sum(refuse, (t) => t.refused)}/${sum(refuse, (t) => t.runs)}. ` +
        `Model calls: ${costs.length}, cost $${costs.reduce((a, b) => a + b, 0).toFixed(2)}.`,
    );
    if (runs && rate < MIN_PASS) throw new Error(`The reviewer passed ${(rate * 100).toFixed(0)}% of supported sentences; the floor is ${(MIN_PASS * 100).toFixed(0)}%.`);
  });
});
