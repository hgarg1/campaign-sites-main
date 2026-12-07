/**
 * PW-214: the art-direction step. Before any copy is written, a model picks
 * the design direction (unless a parent org locked one or the user chose one),
 * the sections' variants and their order, from what the draft already holds
 * and what the campaign's photos and facts can support. Code then makes the
 * proposal pass the designers' composition rules (plan.ts): the model
 * proposes, the rules decide.
 *
 * A model answer that does not fit the schema is not retried here: the plan
 * falls back to the draft's own structure, which finalizePlan makes valid the
 * same way. A failed call (network, gateway) is thrown so the workflow step
 * retries it.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  COMPOSITION_RULES,
  DIRECTIONS,
  mediaInventory,
  plannableVariants,
  variantEligibility,
  type Direction,
} from '@campaignsites/site-spec';
import { callModel, type CallContext, type CallOptions } from '../gateway';
import type { CampaignFacts } from '../ingest/facts';
import { getTaskModel } from '../models';
import { draftProposal, finalizePlan, isKept, PLAN_VERSION, type ArtPlan, type PlanInput, type Proposal } from './plan';

/** Bump when the prompt or the plan rules change: cached plans with another version are not reused. */
export const ART_DIRECTION_VERSION = 1;

const DIRECTION_NOTES: Record<Direction, string> = {
  'civic-classic': 'traditional and trustworthy: serif headings, rules and double rules',
  'bold-grassroots': 'loud and people-powered: stamped eyebrows, hard shadows, heavy type',
  'modern-minimal': 'clean and confident: soft depth, generous space, a quiet sans',
  hometown: 'warm and local: paper texture, hand-drawn underlines',
};

const VARIANT_NOTES: Record<string, string> = {
  'hero.statement': 'a big headline on a color band, no photo',
  'hero.splitPortrait': 'headline beside a portrait of the candidate',
  'hero.fullBleed': 'headline over a wide photo',
  'hero.collage': 'headline with a collage of 3 to 5 photos',
  'hero.countdown': 'headline with a countdown to election day',
  'bio.photoLed': 'a photo with a short biography',
  'bio.longform': 'a biography in several paragraphs',
  'issues.cardGrid': '3 to 9 priorities as cards',
  'issues.iconList': '3 to 8 priorities as a list with icons',
  'issues.accordion': '3 to 9 priorities that open for detail',
  'issues.detail': '2 to 4 priorities in depth, each with commitments',
  'donate.amountLadder': 'preset amounts to give',
  'donate.band': 'a short appeal with one button',
  'donate.split': 'an appeal beside a photo',
  'signup.inline': 'a one-line email sign-up',
  'signup.card': 'a sign-up form on a card',
  'signup.split': 'a sign-up form beside a photo',
  'contact.simple': 'how to reach the campaign',
  'contact.split': 'contact details beside a photo',
  'faq.accordion': 'questions voters ask, with answers drawn from the stated priorities',
  'faq.twoColumn': 'the same in two columns, for 4 or more questions',
};

export const proposalSchema = z.object({
  direction: z.enum(DIRECTIONS).nullable(),
  pages: z
    .array(
      z.object({
        slug: z.string(),
        sections: z
          .array(
            z.object({
              from: z.number().int().nullable(),
              type: z.string(),
              variant: z.string(),
              cta: z.enum(['donate', 'volunteer']).nullable(),
            }),
          )
          .max(16),
      }),
    )
    .max(12),
  rationale: z.string().max(800),
});

export const ART_DIRECTION_INSTRUCTIONS = [
  'You are the art director for a political campaign website built from a fixed set of designed sections.',
  'You choose which sections each page has, their order and their layout variant. You never write copy, and you never invent sections, variants or pages that are not offered.',
  'Sections marked KEEP were written by campaign staff: include each of them once, with its `from` index, type and variant unchanged.',
  'Sections marked FILL hold template text that will be rewritten: you may keep them (give their `from` index), change their variant to another offered variant of the same type, move them, or leave them out.',
  'You may add a new section (from: null) of an offered type and variant.',
  'Prefer variants that make the most of the photos the campaign has; never offer a photo-led variant the campaign cannot fill.',
  'Composition rules: alternate the feel of neighbouring sections; never put two photo-led sections next to each other; on the home page, a donate button must appear within the first two phone screens (a hero has one); the home page has 4 to 9 sections, other pages 1 to 6.',
  'For each hero, `cta` is its main button: donate or volunteer. Otherwise null.',
  'rationale: two or three sentences on the choices, in plain words.',
].join('\n');

function menu(input: PlanInput): string {
  const inv = mediaInventory(input.assets);
  const lines: string[] = [];
  if (!input.direction.locked && !input.direction.chosen) {
    lines.push('DESIGN DIRECTIONS (choose one):');
    for (const d of DIRECTIONS) lines.push(`- ${d}: ${DIRECTION_NOTES[d]}`);
  } else {
    lines.push(`DESIGN DIRECTION: ${input.direction.locked ?? input.direction.chosen} (fixed; answer null for direction).`);
  }
  lines.push('', `PHOTOS: ${inv.photos} (${inv.portrait} portrait, ${inv.cutout} cut-out, ${inv.landscape} landscape, ${inv.square} square).`);
  lines.push(`FACTS KNOWN: election date ${input.facts.electionDate ? 'yes' : 'no'}; biography ${input.facts.bio ? 'yes' : 'no'}; stated priorities ${input.facts.issues}.`);

  lines.push('', 'OFFERED SECTIONS (type.variant: what it is):');
  for (const type of Object.keys(COMPOSITION_RULES.plannable)) {
    for (const v of plannableVariants(type)) {
      if (variantEligibility(type, v, inv, input.facts).ok) lines.push(`- ${type}.${v}: ${VARIANT_NOTES[`${type}.${v}`] ?? v}`);
    }
  }

  lines.push('', 'PAGES AS DRAFTED (index: type.variant, KEEP or FILL):');
  for (const p of input.pages) {
    lines.push(`page "${p.slug}" (${p.title}):`);
    p.sections.forEach((s, i) => {
      lines.push(`  ${i}: ${s.type}.${s.variant} ${isKept(s) ? 'KEEP' : 'FILL'}`);
    });
  }
  lines.push('', 'Answer with every page above, by slug.');
  return lines.join('\n');
}

export interface ArtDirectionResult {
  plan: ArtPlan;
  model: string | null;
  logId: string | null;
  /** True when the model's answer could not be used and the plan follows the draft. */
  fallback: boolean;
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

/** Everything that decides the plan, so an identical rebuild can reuse it. */
export async function artDirectionInputHash(input: PlanInput & { factsText?: string }): Promise<string> {
  const model = (await getTaskModel('art_direction')).model;
  return sha256(JSON.stringify({ v: ART_DIRECTION_VERSION, plan: PLAN_VERSION, model, input }));
}

export async function artDirect(
  ctx: Omit<CallContext, 'task'>,
  input: PlanInput & {
    /** The campaign facts as the model may read them (untrusted: they come from the brief). */
    factsText?: string;
  },
  opts: CallOptions = {},
): Promise<ArtDirectionResult> {
  const data: Record<string, string> = {};
  if (input.factsText) data.campaign_facts = input.factsText;

  let proposal: Proposal;
  let fallback = false;
  let model: string | null = null;
  let logId: string | null = null;
  try {
    const call = await callModel(
      { ...ctx, task: 'art_direction' },
      { instructions: ART_DIRECTION_INSTRUCTIONS, task: menu(input), data, schema: proposalSchema },
      opts,
    );
    model = call.model;
    logId = call.logId;
    proposal = call.output ?? draftProposal(input);
    fallback = !call.output;
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? '';
    // A well-formed call whose answer did not fit: the call is logged; plan from the draft.
    if (!/NoObjectGenerated|TypeValidation|JSONParse/.test(name)) throw error;
    proposal = draftProposal(input);
    fallback = true;
  }

  const plan = finalizePlan(input, proposal);
  if (fallback) plan.notes.unshift('The art-direction answer could not be used, so the plan follows the draft\'s own layout.');
  return { plan, model, logId, fallback };
}

/** What the plan needs to know from stage 1's facts. */
export function planFactsFrom(facts: CampaignFacts): PlanInput['facts'] {
  return { electionDate: facts.electionDate !== null, bio: facts.bio !== null, issues: facts.issues.length };
}

/**
 * The facts as the art director and the copywriter read them: values only, no quotes.
 * PW-224: the reviewer also gets each fact's source words (`sources`), so it judges
 * the copy against what the campaign wrote, not only against ingest's summary of it.
 */
export function factsText(facts: CampaignFacts, opts: { sources?: boolean } = {}): string {
  const lines: string[] = [];
  const said = (f: { quote?: string; source?: string }) =>
    opts.sources && f.quote?.trim() ? ` (${f.source === 'form' ? 'the campaign\'s form' : 'the campaign\'s words'}: "${f.quote.trim()}")` : '';
  const one = (label: string, f: { value: string; quote?: string; source?: string } | null) => f && lines.push(`${label}: ${f.value}${said(f)}`);
  one('Candidate', facts.candidateName);
  one('Office', facts.office);
  one('District', facts.district);
  one('Election date', facts.electionDate);
  one('Committee', facts.committeeName);
  one('Biography', facts.bio);
  facts.issues.forEach((i, n) => lines.push(`Priority ${n + 1}: ${i.title}. ${i.summary}${said(i)}`));
  return lines.join('\n');
}
