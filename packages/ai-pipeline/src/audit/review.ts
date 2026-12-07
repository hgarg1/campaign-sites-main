/**
 * PW-207: stage 3, the prose review. After the rules, a model on a different
 * family from the writer's (models.ts, task `audit`) reads only the words the
 * pipeline wrote, against the campaign's facts, for:
 *   - unsupported claims: numbers, records, endorsements, quotes or events
 *     the facts do not give;
 *   - voting logistics: dates, places, deadlines, ID or eligibility rules,
 *     which the copy must never state unless the facts give them;
 *   - tone: attacks, insults, or claims about opponents;
 *   - neutrality: positions the campaign did not state, and any word of the
 *     platform's own (the platform serves every campaign and takes no side).
 * The review can only add findings. Rules decide alone what they cover, and
 * a review that says all is well does not clear a rule finding.
 */
import { z } from 'zod';
import { callModel, type CallContext, type CallOptions } from '../gateway';
import type { AuditFinding } from './rules';

export const REVIEW_CATEGORIES = ['unsupported_claim', 'voting_logistics', 'tone', 'neutrality'] as const;
export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number];

export interface ReviewSection {
  /** The generated section's key (`slug#index`). */
  key: string;
  page: string;
  type: string;
  /** The words a visitor reads, by field path. */
  text: Record<string, string>;
}

export interface ReviewInput {
  sections: ReviewSection[];
  /** The campaign's facts from stage 1, as text, with the words each came from (factsText with sources, PW-224). */
  factsText: string;
  /** The campaign's own description from the wizard, if any. */
  description: string | null;
}

export interface ReviewResult {
  findings: AuditFinding[];
  model: string | null;
  logId: string | null;
  /** Findings the model gave that could not be used (an unknown section, words not in the copy). */
  dropped: number;
}

export const REVIEW_INSTRUCTIONS = `You review the words of a political campaign website before it is published. The site was written by another model from the campaign's facts. You read the copy and report problems; you never rewrite it.

Report, per section:
- unsupported_claim: a number, statistic, record, achievement, endorsement, quote, event, date or biographical detail that the facts do not give. Critical.
- voting_logistics: any statement about how, when or where to vote or register (dates, deadlines, places, ID rules, eligibility, mail ballots) that the facts do not give word for word. Critical: wrong logistics can disenfranchise voters.
- tone: an attack on, insult to, or factual claim about an opponent or any named person; fear-mongering; language unfit for a public campaign. Critical for a claim about a named person; otherwise a warning.
- neutrality: a policy position the facts do not state, or anything spoken for the platform that built the site (mentions of AI, templates, or the platform). Critical for a position the campaign did not state; otherwise a warning.

Rules:
- Judge only against the facts and description given. Ordinary campaign language ("I will fight for working families") is not a claim. Restating a stated priority in other words is fine.
- The facts are the campaign's own account, and each comes with the campaign's own words it was taken from. The site speaks for the campaign, so the copy may state plainly anything the facts or those words say, including what the candidate did.
- Judge meaning, not wording. Copy that says no more than the facts or the campaign's words is supported: "cleared the backlog of untested kits" and "the kits were tested" say the same thing. Report an unsupported_claim only when the copy adds something specific that neither gives: a number, a name, a date, a place, an outcome, an endorsement, a quote, or a title or office.
- Tense and phrasing that follow from the facts are supported too: a program an office-holder started may be called one they run while they hold that office.
- "quote" must be the exact words at fault, copied from the section text.
- "fix" says what the writer should do instead, in one sentence.
- Report nothing that is fine. An empty list is the right answer for good copy.`;

const reviewSchema = z.object({
  findings: z
    .array(
      z.object({
        section: z.string(),
        severity: z.enum(['critical', 'warning']),
        category: z.enum(REVIEW_CATEGORIES),
        quote: z.string(),
        problem: z.string(),
        fix: z.string(),
      }),
    )
    .max(40),
});

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

export async function reviewProse(ctx: Omit<CallContext, 'task'>, input: ReviewInput, opts: CallOptions = {}): Promise<ReviewResult> {
  if (input.sections.length === 0) return { findings: [], model: null, logId: null, dropped: 0 };
  const copy = input.sections
    .map((s) => [`[${s.key}] ${s.type} section on the ${s.page || 'home'} page`, ...Object.entries(s.text).map(([k, v]) => `  ${k}: ${v}`)].join('\n'))
    .join('\n\n');
  const call = await callModel(
    { ...ctx, task: 'audit' },
    {
      instructions: REVIEW_INSTRUCTIONS,
      task: `Review the copy section by section. Name each finding's section by its key in brackets (${input.sections.map((s) => s.key).join(', ')}).`,
      data: { facts: input.factsText, ...(input.description ? { description: input.description } : {}), copy },
      schema: reviewSchema,
    },
    opts,
  );
  const byKey = new Map(input.sections.map((s) => [s.key, s]));
  let dropped = 0;
  const findings: AuditFinding[] = [];
  for (const f of call.output?.findings ?? []) {
    const section = byKey.get(f.section.replace(/^\[|\]$/g, ''));
    if (!section) {
      dropped++;
      continue;
    }
    const field = Object.entries(section.text).find(([, v]) => f.quote.trim() && norm(v).includes(norm(f.quote)));
    // A finding whose words are not in the copy cannot be acted on; it is kept as a warning so a person can see it.
    const grounded = !!field;
    if (!grounded && f.severity === 'critical') dropped++;
    findings.push({
      source: 'review',
      rule: f.category,
      severity: grounded ? f.severity : 'warning',
      path: field ? field[0] : section.key,
      section: section.key,
      message: `${f.problem.trim()}${f.fix.trim() ? ` ${f.fix.trim()}` : ''}`,
      quote: f.quote.trim().slice(0, 200),
    });
  }
  return { findings, model: call.model, logId: call.logId, dropped };
}

/** The words of a generated section a visitor reads, by field path. */
export function sectionProse(section: unknown): Record<string, string> {
  const SKIP = new Set(['href', 'src', 'target', 'variant', 'type', 'kind', 'id', 'countdownTo', 'formKind', 'icon', 'background', 'align', 'focal', 'width', 'height', 'refcode', 'amounts', 'interests', 'consent']);
  const out: Record<string, string> = {};
  const walk = (v: unknown, path: string, key: string) => {
    if (SKIP.has(key)) return;
    if (typeof v === 'string') {
      if (v.trim() && !/^https?:\/\//.test(v)) out[path] = v;
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, k);
  };
  walk((section as { content?: unknown })?.content ?? {}, 'content', '');
  return out;
}
