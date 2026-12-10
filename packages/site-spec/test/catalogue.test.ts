import { describe, expect, it } from 'vitest';
import { COMPOSITION_RULES, STANDARD_COMPONENTS, isScopableComponent, knownComponents, plannableVariants, variantEligibility, LAYOUT_FORMATS, SECTION_TYPES } from '../src';

describe('knownComponents (ADD-14)', () => {
  const keys = knownComponents();

  it('names every section variant, layout format and card kind, sorted without repeats', () => {
    expect(keys).toEqual([...new Set(keys)].sort());
    expect(keys).toContain('hero.statement');
    for (const f of LAYOUT_FORMATS) expect(keys).toContain(`layout.${f}`);
    expect(keys).toContain('card.stat');
    for (const t of SECTION_TYPES) expect(keys.some((k) => k.startsWith(`${t}.`))).toBe(true);
  });

  it('covers everything the planner may choose', () => {
    for (const type of Object.keys(COMPOSITION_RULES.plannable)) {
      for (const v of plannableVariants(type)) expect(keys).toContain(`${type}.${v}`);
    }
  });
});

describe('variantEligibility with unavailable components (ADD-13)', () => {
  const inv = { photos: 9, portrait: 3, cutout: 2, landscape: 2, square: 2, logo: 0 } as never;
  const facts = { electionDate: true, bio: true, issues: 9 };

  it('refuses a scoped variant, or every variant of a scoped type', () => {
    expect(variantEligibility('hero', 'statement', inv, { ...facts, unavailable: ['hero.statement'] }).ok).toBe(false);
    expect(variantEligibility('faq', plannableVariants('faq')[0] ?? 'accordion', inv, { ...facts, unavailable: ['faq'] }).ok).toBe(false);
  });

  it('leaves the rest alone', () => {
    expect(variantEligibility('hero', 'statement', inv, { ...facts, unavailable: ['hero.other'] }).ok).toBe(true);
    expect(variantEligibility('hero', 'statement', inv, facts).ok).toBe(true);
  });
});

describe('STANDARD_COMPONENTS (ADD-12)', () => {
  it('every standard component is still drawn', () => {
    const known = new Set(knownComponents());
    for (const k of STANDARD_COMPONENTS) expect(known.has(k)).toBe(true);
  });

  it('a standard component cannot be scoped; a new one can', () => {
    expect(isScopableComponent('hero.statement')).toBe(false);
    expect(isScopableComponent('rides.map')).toBe(true);
  });
});
