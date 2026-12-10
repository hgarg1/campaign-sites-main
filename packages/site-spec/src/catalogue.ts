/**
 * Site additions (docs/SITE_ADDITIONS_PLAN.md): the catalogue as keys.
 *
 * A component key names one thing the renderer draws: `type.variant` for a
 * section (`hero.statement`), `layout.<format>` for a layout section and
 * `card.<kind>` for each card in it. Releases record the keys their spec uses
 * (ADD-4), so publish can check the deployed renderer has every one (ADD-14),
 * and scoped components are granted by key (ADD-13).
 */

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
