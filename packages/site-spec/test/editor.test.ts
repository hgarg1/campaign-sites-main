import { describe, expect, it } from 'vitest';
import { describeSchema, placeholderSection, sectionContentForm, SECTION_TYPES, variantsOf, type ObjectDesc } from '../src/editor';
import { checkVariantLimits } from '../src/limits';
import { pageSection } from '../src/site';
import { cta } from '../src/common';

const field = (form: ObjectDesc, key: string) => form.fields.find((f) => f.key === key)!;

describe('forms from schemas (PW-115)', () => {
  it('covers every section type and variant without throwing', () => {
    expect(SECTION_TYPES).toHaveLength(17);
    for (const type of SECTION_TYPES) for (const v of variantsOf(type)) expect(sectionContentForm(type, v).kind).toBe('object');
  });

  it('carries lengths, required flags, enums and nested objects from the schema', () => {
    const form = sectionContentForm('hero', 'statement');
    expect(field(form, 'headline')).toMatchObject({ required: true, desc: { kind: 'text', max: 70, min: 1 } });
    expect(field(form, 'eyebrow')).toMatchObject({ required: false, desc: { kind: 'text', max: 40 } });
    expect(field(form, 'countdownTo').desc).toMatchObject({ kind: 'text', format: 'date', multiline: false });
    // Refined URL schemas (donate, official links) are still URLs to the editor.
    expect(field(sectionContentForm('donate', 'band'), 'donateUrl').desc).toMatchObject({ kind: 'text', format: 'url', multiline: false });
    expect(describeSchema(cta)).toMatchObject({
      kind: 'object',
      fields: [
        { key: 'label', desc: { kind: 'text', max: 28 } },
        { key: 'target', desc: { kind: 'enum', options: ['donate', 'volunteer', 'page', 'external', 'anchor'] } },
        { key: 'href', required: false, desc: { kind: 'text', format: 'href' } },
      ],
    });
  });

  it("folds in each variant's limits", () => {
    expect(field(sectionContentForm('hero', 'fullBleed'), 'headline').desc).toMatchObject({ max: 56 });
    expect(field(sectionContentForm('hero', 'fullBleed'), 'media')).toMatchObject({ required: true, desc: { kind: 'media', kinds: ['landscape'] } });
    expect(field(sectionContentForm('hero', 'statement'), 'media').required).toBe(false);
    expect(field(sectionContentForm('issues', 'cardGrid'), 'items').desc).toMatchObject({ kind: 'array', min: 3, max: 9 });
    const item = (field(sectionContentForm('issues', 'cardGrid'), 'items').desc as { of: ObjectDesc }).of;
    expect(field(item, 'summary').desc).toMatchObject({ max: 160 });
  });

  it('describes layout cards as a union on kind, and marks staff-only fields', () => {
    const cards = field(sectionContentForm('layout', 'grid'), 'cards').desc as { kind: string; of: { kind: string; options: Record<string, ObjectDesc> } };
    expect(cards.of.kind).toBe('union');
    expect(Object.keys(cards.of.options)).toContain('stat');
    expect(field(sectionContentForm('donationGoal', 'bar'), 'raised').staffOnly).toBe(true);
  });

  it('starts every variant with content that validates, except facts only staff can supply', () => {
    const blocked: string[] = [];
    for (const type of SECTION_TYPES) {
      for (const variant of variantsOf(type)) {
        const s = placeholderSection(type, variant);
        const parsed = pageSection.safeParse(s);
        if (!parsed.success) {
          blocked.push(`${type}.${variant}: ${parsed.error.issues.map((i) => i.path.slice(1).join('.')).join(', ')}`);
          continue;
        }
        expect(checkVariantLimits(parsed.data)).toEqual([]);
      }
    }
    // Only sections built on facts (official links, dates, URLs) cannot start from placeholders.
    expect(blocked).toMatchSnapshot();
  });
});

describe('URL refinements', () => {
  it('report a malformed donate or voting link as an issue instead of throwing', async () => {
    const { donateUrl, officialUrl } = await import('../src/common');
    expect(donateUrl.safeParse('').success).toBe(false);
    expect(officialUrl.safeParse('not a url').success).toBe(false);
    expect(officialUrl.safeParse('https://vote.example.com').success).toBe(false);
    expect(officialUrl.safeParse('https://elections.maryland.gov').success).toBe(true);
  });
});
