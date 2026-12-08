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
  HEADER_VARIANTS,
  IMAGE_TREATMENTS,
  isShowpiece,
  palettesFor,
  TREATMENT_NOTES,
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
/** 3: the design critic (PW-236) reviews the plan in the same step. */
export const ART_DIRECTION_VERSION = 4;

export const DIRECTION_NOTES: Record<Direction, string> = {
  'civic-classic': 'traditional and trustworthy: serif headings, rules and double rules',
  'bold-grassroots': 'loud and people-powered: stamped eyebrows, hard shadows, heavy type',
  'modern-minimal': 'clean and confident: soft depth, generous space, a quiet sans',
  hometown: 'warm and local: paper texture, hand-drawn underlines',
  newsprint: 'serious and informed: a broadsheet with high-contrast serif headlines, hairline rules and datelines',
  cinematic: 'dramatic and modern: a dark page, wide grotesk type, photos lit like film stills',
  swiss: 'precise and confident: a strict grid, huge tight type, numbered sections, flat color blocks',
};

export const VARIANT_NOTES: Record<string, string> = {
  'hero.statement': 'a big headline on a color band, no photo',
  'hero.splitPortrait': 'headline beside a portrait of the candidate',
  'hero.fullBleed': 'headline over a wide photo',
  'hero.collage': 'headline with a collage of 3 to 5 photos',
  'hero.countdown': 'headline with a countdown to election day',
  'hero.poster': 'a short headline set very large over a photo graded in the brand color, like a poster',
  'hero.editorial': 'a magazine cover: a dateline, a large headline beside a tall portrait of the candidate',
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
  'layout.bento': 'the priorities as a bento grid of cards with a photo and a call to action',
  'layout.overlap': 'a wide photo band with the priorities as cards overlapping it',
  'layout.scrolly': 'the priorities as numbered steps scrolling past a photo that stays put',
  'layout.editorial': "the candidate's story as a magazine spread with a photo",
  'layout.diagonal': 'the priorities as staggered cards on a slanted color band',
  'layout.mosaic': "a mosaic of the campaign's photos with one line and a call to action",
  'layout.zigzag': 'the priorities as numbered steps along a zigzag path',
  'layout.manifesto': 'one sentence the campaign stands on, set very large, over its priorities as numbered principles',
};

export const HEADER_NOTES: Record<(typeof HEADER_VARIANTS)[number], string> = {
  solid: 'a plain bar on the page color',
  transparent: 'over the hero photo; only with a full-bleed hero',
  centered: "a masthead with the campaign's name centered, for a classic look",
};

export const proposalSchema = z.object({
  direction: z.enum(DIRECTIONS).nullable(),
  palette: z.string().nullable(),
  imageTreatment: z.enum(IMAGE_TREATMENTS).nullable(),
  header: z.enum(HEADER_VARIANTS).nullable(),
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
  // PW-235: the design brief.
  'Design for impact. Campaign sites tend to look alike; this one should look like this campaign and no other.',
  'The first screen must be striking: with a wide photo, the full-bleed hero is usually strongest; with a portrait or cut-out, the split portrait; with neither, the statement hero, or the countdown close to an election.',
  'Give the home page one signature section after the hero, marked SHOWPIECE in the menu, chosen for what this campaign has to say: priorities, a plan, a story or its people. One is enough; two at most.',
  'Read the race in the facts: a judicial, school or nonpartisan race wants a quiet, serious look; a statewide or federal race wants confidence and polish; a grassroots challenger can be loud; a local race can be warm.',
  // PW-247: two federal races without photos both came out swiss with a statement hero.
  'RECENT SITES lists how sites built lately for other campaigns look. This site must not be their twin: when more than one direction suits the race, choose one that none of them uses; never repeat a recent site’s direction together with its hero and showpiece; and with no photos, set it apart by the direction, the palette and the showpiece, since the hero choices are few.',
  'When a palette is offered, choose the one that suits this place and race, not simply the first. Choose a photo treatment and a header too, or null to leave them to the designers\' defaults.',
  'rationale: two or three sentences on the choices, in plain words.',
].join('\n');

function menu(input: PlanInput): string {
  const inv = mediaInventory(input.assets);
  const lines: string[] = [];
  const look = input.look;
  if (look) {
    lines.push(`RACE: ${look.party ? look.party.toLowerCase() : 'no party given'}${look.electionDate ? `, election ${look.electionDate}` : ''}.`);
    if (look.colorsLocked || look.ownColors || look.stated) {
      lines.push(`PALETTE: fixed (${look.colorsLocked ? "the parent organization's brand" : look.ownColors ? "the campaign's own colors" : `the colors the campaign's ${look.stated!.source} gives`}); answer null for palette.`);
    } else {
      lines.push(`PALETTES (the party's family; choose one by id):`);
      for (const p of palettesFor(look.party)) lines.push(`- ${p.id}: ${p.note}`);
    }
    lines.push(`PHOTO TREATMENTS: ${Object.entries(TREATMENT_NOTES).map(([k, v]) => `${k} (${v})`).join('; ')}.`);
    if (look.header === 'solid') lines.push(`HEADERS: ${HEADER_VARIANTS.map((h) => `${h} (${HEADER_NOTES[h]})`).join('; ')}.`);
    else lines.push(`HEADER: ${look.header} (staff chose it; answer null).`);
    lines.push('');
  }
  if (!input.direction.locked && !input.direction.chosen) {
    lines.push('DESIGN DIRECTIONS (choose one):');
    for (const d of DIRECTIONS) lines.push(`- ${d}: ${DIRECTION_NOTES[d]}`);
  } else {
    lines.push(`DESIGN DIRECTION: ${input.direction.locked ?? input.direction.chosen} (fixed; answer null for direction).`);
  }
  if (input.recentLooks?.length) {
    lines.push('', 'RECENT SITES (other campaigns, newest first: direction, hero, showpiece, palette):');
    for (const r of input.recentLooks) lines.push(`- ${r.direction}, hero.${r.hero ?? 'none'}, ${r.showpiece ?? 'no showpiece'}, ${r.palette ?? 'own colors'}`);
  }
  lines.push('', `PHOTOS: ${inv.photos} (${inv.portrait} portrait, ${inv.cutout} cut-out, ${inv.landscape} landscape, ${inv.square} square).`);
  lines.push(`FACTS KNOWN: election date ${input.facts.electionDate ? 'yes' : 'no'}; biography ${input.facts.bio ? 'yes' : 'no'}; stated priorities ${input.facts.issues}.`);

  lines.push('', 'OFFERED SECTIONS (type.variant: what it is):');
  for (const type of Object.keys(COMPOSITION_RULES.plannable)) {
    for (const v of plannableVariants(type)) {
      if (variantEligibility(type, v, inv, input.facts).ok) lines.push(`- ${type}.${v}: ${VARIANT_NOTES[`${type}.${v}`] ?? v}${isShowpiece(type, v) ? ' (SHOWPIECE)' : ''}`);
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
  // Other campaigns' looks change with every build anywhere; a rebuild of this site may still reuse its plan.
  const { recentLooks: _recent, ...own } = input;
  return sha256(JSON.stringify({ v: ART_DIRECTION_VERSION, plan: PLAN_VERSION, model, input: own }));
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
