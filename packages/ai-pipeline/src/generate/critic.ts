/**
 * PW-236: a design critic looks at the planned site before a word is
 * written, as a senior designer would look at a layout: is the first screen
 * striking, does the page have rhythm and a moment to remember, does it suit
 * the race, does it look like every other campaign site? It is a different
 * model family from the art director, so it does not simply agree.
 *
 * No browser runs during a build, so the critic reads the page as a designer's
 * description: each section top to bottom with what it looks like, its color
 * band and its photos, and the site's look. It may only pick from the same
 * menu the art director had, at most four section changes, in one round;
 * applyCritique checks each one against the composition rules.
 */
import { z } from 'zod';
import {
  BACKGROUNDS,
  HEADER_VARIANTS,
  IMAGE_TREATMENTS,
  TREATMENT_NOTES,
  isBandable,
  isShowpiece,
  isStrong,
  mediaInventory,
  paletteById,
  palettesFor,
  plannableVariants,
  variantEligibility,
} from '@campaignsites/site-spec';
import { callModel, type CallContext, type CallOptions } from '../gateway';
import { DIRECTION_NOTES, HEADER_NOTES, VARIANT_NOTES } from './art-direction';
import { applyCritique, type ArtPlan, type Critique, type PlanInput } from './plan';

export const critiqueSchema = z.object({
  score: z.number().int().min(1).max(10),
  problems: z.array(z.string().max(240)).max(5),
  changes: z
    .array(
      z.object({
        page: z.string(),
        index: z.number().int(),
        variant: z.string().nullable(),
        background: z.enum(BACKGROUNDS).nullable(),
      }),
    )
    .max(4),
  palette: z.string().nullable(),
  imageTreatment: z.enum(IMAGE_TREATMENTS).nullable(),
  header: z.enum(HEADER_VARIANTS).nullable(),
});

export const CRITIC_INSTRUCTIONS = [
  'You are a senior design critic reviewing the plan of a political campaign website before its copy is written.',
  'The site is built from designed sections; you see each page top to bottom: each section, what it looks like, the color band it sits on and its photos, and the site\'s colors, photo treatment and header.',
  'Judge it as a designer would. Is the first screen striking? Does the home page have rhythm: pale and strong bands, dense and open sections, not the same kind of section twice in a row? Is there one moment a visitor will remember? Does it look like this campaign, or like every campaign site? Does it suit the race: quiet and serious for a judicial, school or nonpartisan race, confident for a statewide or federal one, loud for a grassroots challenger, warm for a local race?',
  'score: 1 (forgettable) to 10 (striking), for the plan as it stands.',
  'problems: up to five, each one plain sentence naming the section by page and index.',
  'changes: at most four, and only what fixes a problem you named. Each names a section by page slug and index, and gives a variant from that section\'s list, a background from its list, or both (null to keep). Change nothing marked KEEP.',
  'palette, imageTreatment, header: one from the lists given, or null to keep. When the palette is fixed, answer null.',
  'A plan that is already good gets no changes. Never invent sections, variants, palettes or pages.',
].join('\n');

/** The planned site as a designer would read it, with what each section may become. */
export function describePlan(input: PlanInput, plan: ArtPlan): string {
  const inv = mediaInventory(input.assets);
  const kindOf = new Map(input.assets.map((a) => [a.id, a.kind]));
  const lines: string[] = [];
  const look = plan.look;
  lines.push(`DIRECTION: ${plan.direction} (${DIRECTION_NOTES[plan.direction]}).`);
  if (look) {
    const palette = paletteById(look.palette);
    const fixed = look.colorSource !== 'model' && look.colorSource !== 'seed';
    lines.push(`COLORS: brand ${look.brand}, accent ${look.accent}${palette ? ` (${palette.id}: ${palette.note})` : ''}${fixed ? `; fixed (${look.colorSource})` : ''}.`);
    if (!fixed && input.look) lines.push(`PALETTES you may pick instead: ${palettesFor(input.look.party).map((p) => `${p.id} (${p.note})`).join('; ')}.`);
    lines.push(`PHOTO TREATMENT: ${look.imageTreatment}. Others: ${Object.entries(TREATMENT_NOTES).map(([k, v]) => `${k} (${v})`).join('; ')}.`);
    lines.push(`HEADER: ${look.header} (${HEADER_NOTES[look.header]})${input.look?.header !== 'solid' ? ', chosen by staff' : `. Others: ${HEADER_VARIANTS.filter((h) => h !== look.header).join(', ')}`}.`);
    if (look.announcement) lines.push(`ANNOUNCEMENT BAR above the header on ${look.announcement.tone}: "${look.announcement.text}"`);
    if (input.look?.party) lines.push(`PARTY: ${input.look.party.toLowerCase()}.`);
  }
  lines.push(`PHOTOS: ${inv.photos} (${inv.portrait} portrait, ${inv.cutout} cut-out, ${inv.landscape} landscape, ${inv.square} square).`);

  for (const page of plan.pages) {
    lines.push('', `PAGE "${page.slug}" (${page.title}), top to bottom:`);
    page.sections.forEach((s, i) => {
      const key = `${s.type}.${s.variant}`;
      const photos = s.media.length ? `; photos: ${s.media.map((id) => kindOf.get(id) ?? 'photo').join(', ')}` : '';
      const marks = `${isShowpiece(s.type, s.variant) ? ' SHOWPIECE' : ''}${s.mode === 'keep' ? ' KEEP' : ''}`;
      lines.push(`  ${i}: ${key} on ${s.background}${isStrong(s.background) ? ' (a color band)' : ''}${photos}${marks}: ${VARIANT_NOTES[key] ?? s.variant}`);
      if (s.mode !== 'fill') return;
      const variants =
        s.type === 'layout' && s.from !== null
          ? []
          : plannableVariants(s.type).filter((v) => v !== s.variant && variantEligibility(s.type, v, inv, input.facts).ok);
      const backgrounds = s.type === 'hero' ? [] : BACKGROUNDS.filter((b) => b !== s.background && (!isStrong(b) || isBandable(s.type, s.variant)));
      if (variants.length || backgrounds.length) {
        lines.push(`     may become: ${variants.length ? `variants ${variants.join(', ')}` : 'no other variant'}; ${backgrounds.length ? `backgrounds ${backgrounds.join(', ')}` : 'its own background'}`);
      }
    });
  }
  return lines.join('\n');
}

export interface CritiqueResult {
  plan: ArtPlan;
  critique: Critique | null;
  applied: string[];
  refused: string[];
  model: string | null;
  logId: string | null;
}

export async function critiqueDesign(
  ctx: Omit<CallContext, 'task'>,
  input: PlanInput & { factsText?: string },
  plan: ArtPlan,
  opts: CallOptions = {},
): Promise<CritiqueResult> {
  const data: Record<string, string> = {};
  if (input.factsText) data.campaign_facts = input.factsText;
  try {
    const call = await callModel(
      { ...ctx, task: 'design_critic' },
      { instructions: CRITIC_INSTRUCTIONS, task: `Review this site plan.\n\n${describePlan(input, plan)}`, data, schema: critiqueSchema },
      opts,
    );
    const critique = call.output ?? null;
    if (!critique) return { plan: withNote(plan, 'The design critic gave no usable answer; the plan stands.'), critique: null, applied: [], refused: [], model: call.model, logId: call.logId };
    const out = applyCritique(input, plan, critique);
    return { ...out, critique, model: call.model, logId: call.logId };
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? '';
    if (!/NoObjectGenerated|TypeValidation|JSONParse/.test(name)) throw error;
    return { plan: withNote(plan, 'The design critic gave no usable answer; the plan stands.'), critique: null, applied: [], refused: [], model: null, logId: null };
  }
}

function withNote(plan: ArtPlan, note: string): ArtPlan {
  return { ...plan, notes: [...plan.notes, note] };
}
