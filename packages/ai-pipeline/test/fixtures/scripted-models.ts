/**
 * Scripted models for tests: one stand-in per pipeline task, answering from
 * the prompt the way a well-behaved model would, for one campaign (Jordan
 * Rivera for State Senate). Shared by copy.test.ts and the web app's
 * pipeline tests (PW-213), which install them with `stubGatewayModels`.
 *
 * Each answer goes through the real gateway: the AI SDK parses it against the
 * task's schema, and the call writes its LLMLog row and cost (`COST_PER_CALL`).
 */
import { MockLanguageModelV4 } from 'ai/test';
import type { ModelTask } from '../../src/models';

export const COST_PER_CALL = 0.01;

const usage = { inputTokens: { total: 500, noCache: 500, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 120, text: 120, reasoning: 0 } };

/** The campaign as staff described it when they created the site. */
export const JORDAN_DESCRIPTION =
  'Jordan Rivera is running for State Senate in District 14. Election day is November 3, 2026. ' +
  'Jordan taught science in Millbrook for twelve years. Jordan will fight to fund public schools, ' +
  'to replace lead pipes in every neighborhood, and to bring clean energy jobs to the valley.';

/** What a model reading that description returns (stage 1): every value with its exact quote. */
export const JORDAN_INGEST = {
  candidateName: { value: 'Jordan Rivera', quote: 'Jordan Rivera is running for State Senate' },
  office: { value: 'State Senate', quote: 'running for State Senate' },
  district: { value: 'District 14', quote: 'District 14' },
  electionDate: { value: '2026-11-03', quote: 'November 3, 2026' },
  committeeName: { value: null, quote: null },
  bio: { value: 'Jordan Rivera taught science in Millbrook for twelve years.', quote: 'Jordan taught science in Millbrook for twelve years' },
  issues: [
    { title: 'Schools', summary: 'Fully fund public schools.', quote: 'fund public schools' },
    { title: 'Water', summary: 'Replace lead pipes in every neighborhood.', quote: 'replace lead pipes in every neighborhood' },
    { title: 'Jobs', summary: 'Bring clean energy jobs to the valley.', quote: 'bring clean energy jobs to the valley' },
  ],
  endorsements: [],
  events: [],
  keyDates: [],
};

/** The design critic: a good plan, nothing to change. */
export const CRITIC_KEEPS = { score: 8, problems: [], changes: [], palette: null, imageTreatment: null, header: null };

/** Art direction: keep the draft's own layout (an empty proposal plans each page from the draft). */
export const KEEP_LAYOUT = { direction: null, palette: null, imageTreatment: null, header: null, pages: [], rationale: 'The draft layout already fits the campaign.' };

export const HERO_ANSWER = {
  options: [
    { eyebrow: 'State Senate', headline: 'A teacher for District 14', emphasis: 'A teacher', subhead: 'Jordan Rivera will fund our schools.' },
    { eyebrow: 'State Senate', headline: 'Clean water for every home', emphasis: null, subhead: 'Lead pipes out, for good.' },
  ],
  countdownLabel: null,
  pageDescription: 'Jordan Rivera for State Senate in District 14: schools, clean water and good jobs.',
};

/** The headline a rewrite uses once the review has objected to the first one. */
export const REWRITTEN_HEADLINE = 'Jordan Rivera for District 14';

/** SEO-2: what the copywriter writes when a section's call also asks for the page's description. */
export const PAGE_DESCRIPTION = 'Jordan Rivera, a science teacher running for State Senate in District 14, on schools, clean water and good jobs.';

/** The copywriter (stage 3): an answer of the right shape for the section the prompt asks for. */
export function copyAnswer(prompt: string): Record<string, unknown> {
  const answer = sectionAnswer(prompt);
  return prompt.includes('pageDescription:') && !('pageDescription' in answer) ? { ...answer, pageDescription: PAGE_DESCRIPTION } : answer;
}

function sectionAnswer(prompt: string): Record<string, unknown> {
  const type = /Section: the (\w+) section/.exec(prompt)?.[1];
  const n = Number(/exactly (\d+) items/.exec(prompt)?.[1] ?? /Write (\d+) questions/.exec(prompt)?.[1] ?? 3);
  if (type === 'hero') {
    // Asked to fix what the review found, it writes another headline.
    if (prompt.includes('Your previous version had these problems')) {
      return { ...HERO_ANSWER, options: [{ ...HERO_ANSWER.options[0], headline: REWRITTEN_HEADLINE }, HERO_ANSWER.options[1]] };
    }
    return HERO_ANSWER;
  }
  if (type === 'bio') return { heading: 'Meet Jordan', lede: null, paragraphs: ['Jordan taught science in Millbrook.', 'Jordan is running to fund schools.'] };
  if (type === 'issues') {
    return {
      heading: 'Where I stand',
      intro: null,
      items: Array.from({ length: n }, (_, i) => ({ title: `Priority ${i + 1}`, summary: 'What Jordan will do about it.', icon: null, body: 'The problem, the plan and how we will know it worked.', points: ['A commitment', 'Another commitment'] })),
    };
  }
  if (type === 'donate') return { heading: 'Chip in', body: null, ctaLabel: 'Donate' };
  if (type === 'signup') return { heading: 'Join us', body: null, submitLabel: 'Sign up' };
  if (type === 'contact') return { heading: 'Get in touch', body: null };
  if (type === 'faq') return { heading: 'Questions', items: Array.from({ length: n }, (_, i) => ({ q: `Question ${i + 1}?`, a: 'A straight answer.' })) };
  // PW-231: a layout the plan chose is written as cards, as many as the prompt asks for (lettered:
  // a digit the facts do not give would fail the grounding audit).
  const cards = /cards: exactly (\d+)/.exec(prompt);
  if (type === 'layout' && cards) {
    return {
      eyebrow: null,
      heading: 'What Jordan will do',
      intro: null,
      cards: Array.from({ length: Number(cards[1]) }, (_, i) => ({ eyebrow: null, heading: `Card ${String.fromCharCode(65 + i)}`, body: 'Jordan will fund the schools.', icon: null })),
    };
  }
  if (type === 'layout') return { texts: Array.from({ length: (prompt.match(/\\n\d+\. /g) ?? []).length }, (_, i) => `Text ${i + 1}`) };
  return {};
}

export interface ReviewFinding {
  section: string;
  severity: 'critical' | 'warning';
  category: string;
  quote: string;
  problem: string;
  fix: string;
}

/** The section keys of the copy under review, by section type, e.g. { hero: ['home#0'] }. */
export function reviewedSections(prompt: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of prompt.matchAll(/\[([^\]\s]+#\d+)\] (\w+) section/g)) (out[m[2]] ??= []).push(m[1]);
  return out;
}

export type Answer = (prompt: string, call: number) => unknown;

export interface Script {
  ingest?: Answer;
  art_direction?: Answer;
  /** The design critic (PW-236). Default: a plan it would not change. */
  design_critic?: Answer;
  generate?: Answer;
  /** The prose review (PW-207). Default: nothing to report. */
  audit?: Answer;
  verify?: Answer;
}

export const DEFAULT_SCRIPT: Required<Script> = {
  ingest: () => JORDAN_INGEST,
  art_direction: () => KEEP_LAYOUT,
  design_critic: () => CRITIC_KEEPS,
  generate: (prompt) => copyAnswer(prompt),
  audit: () => ({ findings: [] }),
  verify: () => ({}),
};

/** A model answering every call with `answer(prompt, n)`; a string answer is sent as is. */
export function scriptedModel(answer: Answer, modelId = 'anthropic/claude-opus-5.5'): MockLanguageModelV4 {
  let n = 0;
  return new MockLanguageModelV4({
    modelId,
    doGenerate: async (options) => {
      const value = answer(JSON.stringify(options.prompt), n++);
      return {
        content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
        providerMetadata: { gateway: { cost: String(COST_PER_CALL) } },
      };
    },
  });
}

/** One scripted model per task, for `stubGatewayModels`. */
export function scriptedModels(script: Script = {}): (task: ModelTask) => MockLanguageModelV4 {
  const merged = { ...DEFAULT_SCRIPT, ...script };
  const models = new Map<ModelTask, MockLanguageModelV4>();
  return (task) => {
    let m = models.get(task);
    if (!m) models.set(task, (m = scriptedModel(merged[task as keyof Script] ?? (() => ({})), task === 'audit' ? 'openai/gpt-6.2-astra' : undefined)));
    return m;
  };
}
