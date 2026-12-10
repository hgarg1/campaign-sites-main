/**
 * Site additions (docs/SITE_ADDITIONS_PLAN.md): the catalogue as keys.
 *
 * A component key names one thing the renderer draws: `type.variant` for a
 * section (`hero.statement`), `layout.<format>` for a layout section and
 * `card.<kind>` for each card in it. Releases record the keys their spec uses
 * (ADD-4), so publish can check the deployed renderer has every one (ADD-14),
 * and scoped components are granted by key (ADD-13).
 */

import { SECTION_TYPES, variantsOf } from './editor';
import { cardSchema } from './layouts';

type SectionLike = { type?: unknown; variant?: unknown; content?: unknown };

function sectionKeys(section: SectionLike): string[] {
  if (typeof section?.type !== 'string' || typeof section.variant !== 'string') return [];
  if (section.type !== 'layout') return [`${section.type}.${section.variant}`];
  const cards = (section.content as { cards?: unknown } | undefined)?.cards;
  const kinds = Array.isArray(cards)
    ? cards.map((c) => (c && typeof c === 'object' ? (c as { kind?: unknown }).kind : undefined)).filter((k): k is string => typeof k === 'string')
    : [];
  return [`layout.${section.variant}`, ...kinds.map((k) => `card.${k}`)];
}

/** Every component key a spec uses, sorted and without repeats. */
export function specComponents(spec: unknown): string[] {
  const pages = (spec as { pages?: unknown } | null)?.pages;
  if (!Array.isArray(pages)) return [];
  const keys = new Set<string>();
  for (const page of pages) {
    const sections = (page as { sections?: unknown } | null)?.sections;
    if (!Array.isArray(sections)) continue;
    for (const s of sections) for (const k of sectionKeys(s as SectionLike)) keys.add(k);
  }
  return [...keys].sort();
}

/**
 * ADD-14: every component key this build of the spec knows, which is what a
 * renderer built with it can draw (SECTION_VIEWS is checked against the
 * section types at compile time). The renderer serves it as its capabilities.
 */
export function knownComponents(): string[] {
  const keys = new Set<string>();
  for (const type of SECTION_TYPES) for (const v of variantsOf(type)) keys.add(`${type}.${v}`);
  for (const option of cardSchema.options) keys.add(`card.${(option.shape.kind as { value: string }).value}`);
  return [...keys].sort();
}
