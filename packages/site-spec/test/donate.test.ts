import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { donateLink, generatedStaffOnlyChanges, isStaffOnly, siteSpec } from '../src';

describe('donateLink (PW-112)', () => {
  it('uses each processor’s own parameter names', () => {
    expect(donateLink('https://secure.actblue.com/donate/avery', { amount: 25, refcode: 'site' })).toBe('https://secure.actblue.com/donate/avery?amount=25&refcode=site');
    expect(donateLink('https://secure.winred.com/avery/donate', { amount: 50, refcode: 'site' })).toBe('https://secure.winred.com/avery/donate?amount=50&sc=site');
    expect(donateLink('https://secure.anedot.com/avery/donate', { refcode: 'site' })).toBe('https://secure.anedot.com/avery/donate?sc=site');
  });

  it('keeps existing parameters, and leaves other hosts and site paths untouched', () => {
    expect(donateLink('https://secure.actblue.com/donate/a?express_lane=true', { amount: 10 })).toBe('https://secure.actblue.com/donate/a?express_lane=true&amount=10');
    expect(donateLink('https://example.org/give', { amount: 10, refcode: 'x' })).toBe('https://example.org/give');
    expect(donateLink('/donate', { amount: 10 })).toBe('/donate');
  });

  it('drops a malformed refcode rather than passing it on', () => {
    expect(donateLink('https://secure.actblue.com/donate/a', { refcode: 'has space&x=1' })).toBe('https://secure.actblue.com/donate/a');
  });
});

describe('staff-only fields (PW-112)', () => {
  const v1 = JSON.parse(readFileSync(join(__dirname, 'fixtures/v1.json'), 'utf8'));
  const voting = {
    id: 'vote',
    type: 'votingInfo',
    variant: 'keyDates',
    content: { heading: 'How to vote', dates: [{ label: 'Early voting', date: '2028-10-17' }, { label: 'Election day', date: '2028-11-07' }], officialLinks: [{ label: 'Register', href: 'https://vote.gov' }] },
  };
  const before = siteSpec.parse({ ...v1, pages: [{ ...v1.pages[0], sections: [...v1.pages[0].sections, voting] }, v1.pages[1]] });

  it('voting info is entirely staff-only, other sections only where config owns the value', () => {
    expect(isStaffOnly('votingInfo', 'intro')).toBe(true);
    expect(isStaffOnly('donationGoal', 'raised')).toBe(true);
    expect(isStaffOnly('donationGoal', 'heading')).toBe(false);
    expect(isStaffOnly('hero', 'headline')).toBe(false);
  });

  it('accepts generation that rewrites copy and reorders sections', () => {
    const after = structuredClone(before);
    after.pages[0].sections.reverse();
    (after.pages[0].sections.find((s) => s.type === 'hero')!.content as { headline: string }).headline = 'A new headline';
    expect(generatedStaffOnlyChanges(before, after)).toEqual([]);
  });

  it('flags invented or edited voting info, and changed paid-for-by', () => {
    const edited = structuredClone(before);
    const v = edited.pages[0].sections.find((s) => s.id === 'vote')!;
    (v.content as { intro?: string }).intro = 'Polls open at 6am';
    edited.chrome.footer.paidForBy = 'Paid for by someone else';
    expect(generatedStaffOnlyChanges(before, edited)).toEqual(['chrome.footer.paidForBy', expect.stringMatching(/content\.intro$/)]);

    const invented = structuredClone(before);
    invented.pages[1].sections.push({ ...voting, id: 'new' } as never);
    expect(generatedStaffOnlyChanges(before, invented).length).toBeGreaterThan(0);
  });
});
