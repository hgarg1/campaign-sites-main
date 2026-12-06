/**
 * PW-215: what an editor AI action may rewrite: the section's own words, never
 * staff input, facts, figures, quotes, consent wording or the topics visitors'
 * answers are counted under.
 */
import { describe, expect, it } from 'vitest';
import { aiActionBlocked, aiTextSlots, CONSENT, pageSection, withSlotTexts } from '../src';

const paths = (s: unknown, opts = {}) => aiTextSlots(pageSection.parse(s), opts).map((x) => x.path);

describe('aiTextSlots', () => {
  it('lists free text in document order, with its limit', () => {
    const hero = { type: 'hero', variant: 'statement', content: { eyebrow: 'Jordan for Senate', headline: 'Fix what is broken.', subhead: 'Straight answers.', primaryCta: { label: 'Donate', target: 'donate' } } };
    const slots = aiTextSlots(pageSection.parse(hero));
    expect(slots.map((s) => s.path)).toEqual(['eyebrow', 'headline', 'subhead', 'primaryCta.label']);
    expect(slots[1]).toMatchObject({ text: 'Fix what is broken.', alt: false });
    expect(slots[1].max).toBeGreaterThan(0);
  });

  it('leaves consent wording and the topics visitors file answers under alone', () => {
    const concerns = {
      type: 'neighborhoodConcerns',
      variant: 'tally',
      content: { heading: 'What matters on your street?', intro: 'Pick one.', topics: ['Roads', 'Schools'], submitLabel: 'Add mine', consent: CONSENT.contact },
    };
    expect(paths(concerns)).toEqual(['heading', 'intro', 'submitLabel']);
  });

  it('rewords poll options, whose keys keep their counts', () => {
    const poll = {
      type: 'issuePoll',
      variant: 'ballot',
      content: { heading: 'Your priorities', question: 'What first?', options: [{ key: 'roads', label: 'Fix the roads' }, { key: 'parks', label: 'More parks' }], submitLabel: 'Vote' },
    };
    expect(paths(poll)).toEqual(['heading', 'question', 'options[0].label', 'options[1].label', 'submitLabel']);
  });

  it('never offers what staff or facts supply, nor template text unless regenerating', () => {
    const bio = { type: 'bio', variant: 'photoLed', content: { heading: 'Meet Jordan', lede: '[One sentence about Jordan]', paragraphs: ['Jordan taught science.'], pullQuote: 'I will fix the bridges.' } };
    expect(paths(bio)).toEqual(['heading', 'paragraphs[0]']);
    expect(paths(bio, { placeholders: true })).toEqual(['heading', 'lede', 'paragraphs[0]']);
  });

  it('describes photos only when asked, and never placeholder art', () => {
    const real = { type: 'hero', variant: 'splitPortrait', content: { headline: 'Fix it.', media: { src: 'asset:photo0000000000000001', alt: 'Jordan at the bridge' }, primaryCta: { label: 'Donate', target: 'donate' } } };
    expect(paths(real)).not.toContain('media.alt');
    expect(paths(real, { alt: true })).toContain('media.alt');
    const art = { ...real, content: { ...real.content, media: { src: 'placeholder:portrait', alt: 'A portrait' } } };
    expect(paths(art, { alt: true })).not.toContain('media.alt');
  });
});

describe('aiActionBlocked', () => {
  it('refuses a section staff write, saying why', () => {
    const voting = { type: 'votingInfo', variant: 'checklist', content: { heading: 'How to vote', steps: [{ title: 'Register', body: 'Check it.' }] } };
    const parsed = pageSection.safeParse(voting);
    const section = parsed.success ? parsed.data : (voting as never);
    expect(aiActionBlocked(section, 'tighten')).toMatch(/Only campaign staff/);
  });
});

describe('withSlotTexts', () => {
  it('sets each path and leaves the original alone', () => {
    const content = { heading: 'A', items: [{ title: 'B' }, { title: 'C' }] };
    const out = withSlotTexts(content, [{ path: 'heading' }, { path: 'items[1].title' }], ['A2', 'C2']);
    expect(out).toEqual({ heading: 'A2', items: [{ title: 'B' }, { title: 'C2' }] });
    expect(content.items[1].title).toBe('C');
  });
});
