/**
 * @jest-environment node
 */

jest.mock('@/lib/database', () => ({ prisma: {} }));

import { placeholderSection } from '@campaignsites/site-spec';
import { validatePageEdit, validateThemeEdit } from '@/lib/site-editor';
import { formatPath, sectionErrors } from '@/components/editor/paths';

const current = { content: { sections: [], navLabel: 'Old' }, seo: { description: 'Old description' } };
const hero = { type: 'hero', variant: 'statement', content: { headline: 'Avery for Senate', primaryCta: { label: 'Donate', target: 'donate' } } };

describe('section editor saves (PW-115)', () => {
  it('stores valid sections and page fields, merged over what was there', () => {
    const r = validatePageEdit({ title: 'Home', slug: '', sections: [hero], navLabel: null, description: 'Meet Avery' }, current);
    expect(r).toEqual({
      ok: true,
      data: { title: 'Home', path: '/', content: { sections: [hero] }, seo: { description: 'Meet Avery' } },
    });
  });

  it('accepts template placeholders: drafts may hold them, publishing refuses them', () => {
    expect(validatePageEdit({ sections: [placeholderSection('issues', 'cardGrid')] }, current).ok).toBe(true);
  });

  it('refuses text over the variant limit with the field path', () => {
    const long = { ...hero, variant: 'fullBleed', content: { ...hero.content, headline: 'x'.repeat(60), media: { src: 'placeholder:x', alt: '', kind: 'landscape' } } };
    const r = validatePageEdit({ sections: [hero, long] }, current);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toEqual([expect.objectContaining({ path: 'sections[1].content.headline', message: 'fullBleed allows 56 characters here (got 60)' })]);
  });

  it('refuses schema errors, unknown section types and empty pages', () => {
    const missing = validatePageEdit({ sections: [{ ...hero, content: { primaryCta: hero.content.primaryCta } }] }, current);
    expect(!missing.ok && missing.issues.map((i) => i.path)).toEqual(['sections[0].content.headline']);
    const unknown = validatePageEdit({ sections: [{ type: 'marquee', variant: 'x', content: {} }] }, current);
    expect(unknown.ok).toBe(false);
    const empty = validatePageEdit({ sections: [] }, current);
    expect(!empty.ok && empty.issues[0].message).toBe('A page needs at least one section');
    expect(validatePageEdit({ slug: 'about/team' }, current).ok).toBe(false);
    expect(validatePageEdit({ navLabel: 'x'.repeat(25) }, current).ok).toBe(false);
    expect(validatePageEdit({ arbitrary: true }, current).ok).toBe(false);
  });
});

describe('theme saves (PW-115)', () => {
  const theme = { direction: 'hometown', brand: '#1f3a5f', accent: '#c8102e' };
  const lock = { direction: 'civic-classic' as const, brand: '#123456', sourceOrgId: 's', sourceOrgName: 'State Party' };

  it('saves a valid theme when nothing is locked', () => {
    expect(validateThemeEdit(theme, null)).toEqual({ ok: true, theme: { ...theme, imageTreatment: 'natural', allowDark: false } });
  });

  it("refuses values that fight a parent org's lock, naming them", () => {
    const r = validateThemeEdit(theme, lock);
    expect(r).toMatchObject({ ok: false, status: 409, error: 'State Party sets the direction and brand for its campaigns' });
    expect(validateThemeEdit({ ...theme, direction: 'civic-classic', brand: '#123456' }, lock).ok).toBe(true);
  });

  it('refuses malformed themes', () => {
    expect(validateThemeEdit({ ...theme, brand: 'red' }, null)).toMatchObject({ ok: false, status: 400 });
  });
});

describe('live field errors in the editor (PW-115)', () => {

  it('keys errors by the same content paths the forms use', () => {
    expect(formatPath(['items', 1, 'title'])).toBe('items[1].title');
    expect(sectionErrors({ ...hero, content: { primaryCta: hero.content.primaryCta } })).toEqual({ headline: 'Required' });
    const grid = placeholderSection('issues', 'cardGrid') as { content: { items: Array<{ summary: string }> } };
    grid.content.items[1].summary = 'x'.repeat(161);
    expect(sectionErrors(grid)).toEqual({ 'items[1].summary': 'cardGrid allows 160 characters here (got 161)' });
    grid.content.items.pop();
    grid.content.items[1].summary = 'ok';
    expect(sectionErrors(grid)).toEqual({ items: 'issues.cardGrid takes 3–9 (got 2)' });
  });
});
