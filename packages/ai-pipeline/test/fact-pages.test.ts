/**
 * PW-249: the brief's endorsements, events and key dates. Ingest keeps only
 * what the brief states and confirms (each item checked against its quote),
 * and code builds an Endorsements, an Events and a Vote page from them, which
 * the plan keeps as staff would have written them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV_MAX_ITEMS, pageSection } from '@campaignsites/site-spec';
import { draftProposal, factPages, finalizePlan, mergeFacts, quoteGivesDate, whereQuoted, type ExtractedFacts, type FormFacts, type MergedCampaignFacts, type PlanInput } from '../src';

const brief = (name: string) => readFileSync(join(__dirname, '..', 'eval', 'briefs', name), 'utf8');
const RUIZ = brief('01-ruiz-halvorsen-senate.md');
const DELACROIX = brief('06-delacroix-byrne-congress.md');

const NO_FORM: FormFacts = { candidateName: null, office: null, district: null, electionDate: null, committeeName: null };
const none = { value: null, quote: null };
const nothing: ExtractedFacts = {
  candidateName: none,
  office: none,
  district: none,
  electionDate: none,
  committeeName: none,
  bio: none,
  issues: [],
  endorsements: [],
  events: [],
  keyDates: [],
};
const org = (name: string, quote = name) => ({ name, kind: 'organization' as const, role: null, statement: null, quote });

/** What a careless model could answer for the Ruiz brief: the six real endorsements and every trap. */
const RUIZ_ANSWER: ExtractedFacts = {
  ...nothing,
  endorsements: [
    org('Arizona Water Workers Local 112'),
    org('Southern Arizona Building Trades Council'),
    { name: 'Dolores Arteaga', kind: 'person', role: 'Mayor of Santa Lucía', statement: null, quote: 'Mayor Dolores Arteaga of Santa Lucía' },
    {
      name: 'Hal Brennan',
      kind: 'person',
      role: 'Former CAWCD board president, a registered Republican',
      statement: null,
      quote: 'Former CAWCD board president Hal Brennan (a registered Republican; he has asked that his party be mentioned)',
    },
    org('Arizona Nurses for Rural Care'),
    org('Tucson Firefighters Association', 'Tucson Firefighters Association (endorsement vote was 212–9)'),
    // Traps: told not to list it; still waiting on it, in the internal part; and one the brief never names.
    org('Arizona Farm Bureau', 'Do NOT list the Arizona Farm Bureau.'),
    org('Arizona Education Association', 'We are still waiting on the Arizona Education Association.'),
    org('Arizona Teachers Union', 'Arizona Teachers Union'),
  ],
  keyDates: [
    { label: 'Primary election', date: '2028-08-01', quote: 'Primary election: Tuesday, August 1, 2028.' },
    { label: 'General election', date: '2028-11-07', quote: 'General election: Tuesday, November 7, 2028.' },
    { label: 'Voter registration deadline', date: '2028-10-10', quote: 'Voter registration deadline for the general: Tuesday, October 10, 2028.' },
    // A date the quote does not give.
    { label: 'Early voting begins', date: '2028-10-11', quote: 'General election: Tuesday, November 7, 2028.' },
  ],
};

const DELACROIX_ANSWER: ExtractedFacts = {
  ...nothing,
  endorsements: [org('Colorado Springs Brewers Guild', 'The Colorado Springs Brewers Guild has said it will "consider" endorsing.')],
  events: [
    { title: 'Meet Marcus, open house', kind: 'meetup', date: '2028-01-20', time: null, venue: 'High Plains Brewing Supply', city: null, quote: '| Jan 20, 2028 | Meet Marcus, open house | High Plains Brewing Supply |' },
    {
      title: '"Licensed to Work" panel with three small business owners',
      kind: 'townhall',
      date: '2028-02-10',
      time: null,
      venue: 'Pikes Peak Library, Library 21c, Community Room',
      city: null,
      quote: '| Feb 10, 2028 | "Licensed to Work" panel with three small business owners | Pikes Peak Library, Library 21c, Community Room |',
    },
    {
      title: 'First Saturday block walk',
      kind: 'canvass',
      date: '2028-03-04',
      time: '10:00',
      venue: 'High Plains Brewing Supply',
      city: 'Colorado Springs',
      quote: '| Mar 4, 2028 | First Saturday block walk | High Plains Brewing Supply |',
    },
    // The same walk, from the volunteer paragraph: one event, not two.
    { title: 'Block walks', kind: 'canvass', date: '2028-03-04', time: '10:00', venue: 'High Plains Brewing Supply', city: null, quote: 'Block walks: every Saturday from March 4, 2028, 10 a.m., meeting at High Plains Brewing Supply' },
    // The brief says the convention's date is not set: a guessed one is refused.
    { title: 'State convention', kind: 'meetup', date: '2028-04-15', time: null, venue: 'TBA', city: null, quote: '| Apr 2028 | State convention | Date and city TBA by the state party; do not guess |' },
  ],
  keyDates: [{ label: 'General election', date: '2028-11-07', quote: 'General election: Tuesday, November 7, 2028.' }],
};

describe('PW-249: endorsements, events and key dates from the brief', () => {
  it('keeps the confirmed endorsements and drops the ones the brief denies, defers or keeps internal', () => {
    const m = mergeFacts(NO_FORM, RUIZ_ANSWER, { brief: RUIZ });
    expect(m.facts.endorsements.map((e) => e.name)).toEqual([
      'Arizona Water Workers Local 112',
      'Southern Arizona Building Trades Council',
      'Dolores Arteaga',
      'Hal Brennan',
      'Arizona Nurses for Rural Care',
      'Tucson Firefighters Association',
    ]);
    expect(m.facts.endorsements.find((e) => e.name === 'Dolores Arteaga')).toMatchObject({ kind: 'person', role: 'Mayor of Santa Lucía' });
    // The role is what the quote says; his party is kept, as he asked.
    expect(m.facts.endorsements.find((e) => e.name === 'Hal Brennan')?.role).toBe('Former CAWCD board president, a registered Republican');
    const why = (name: string) => m.dropped.find((d) => d.fact === 'endorsements' && d.reason.includes(name))?.reason;
    expect(why('Farm Bureau')).toMatch(/not say it is a confirmed endorsement/);
    expect(why('Education Association')).toMatch(/marked internal/);
    expect(why('Teachers Union')).toMatch(/not in the brief/);
    expect(m.missing).not.toContain('endorsements');
  });

  it('keeps key dates whose quote gives them, and only on an election weekday for an election', () => {
    const m = mergeFacts(NO_FORM, RUIZ_ANSWER, { brief: RUIZ });
    expect(m.facts.keyDates.map((k) => [k.label, k.date])).toEqual([
      ['Primary election', '2028-08-01'],
      ['General election', '2028-11-07'],
      ['Voter registration deadline', '2028-10-10'],
    ]);
    expect(m.dropped).toContainEqual({ fact: 'keyDates', reason: '"Early voting begins": its quote does not give the full date' });

    const text = 'The primary is on Wednesday, August 2, 2028.';
    const bad = mergeFacts(NO_FORM, { ...nothing, keyDates: [{ label: 'Primary election', date: '2028-08-02', quote: text }] }, { brief: text });
    expect(bad.facts.keyDates).toEqual([]);
    expect(bad.dropped[0].reason).toMatch(/Wednesday, when no election is held/);
  });

  it('keeps events with a full date and a place, once each, and drops one whose date the brief has not set', () => {
    const m = mergeFacts(NO_FORM, DELACROIX_ANSWER, { brief: DELACROIX });
    expect(m.facts.events.map((e) => [e.date, e.title])).toEqual([
      ['2028-01-20', 'Meet Marcus, open house'],
      ['2028-02-10', '"Licensed to Work" panel with three small business owners'],
      ['2028-03-04', 'First Saturday block walk'],
    ]);
    // The table gives no time and no city for the walk: neither is kept.
    expect(m.facts.events[2]).not.toHaveProperty('time');
    expect(m.facts.events[2]).not.toHaveProperty('city');
    expect(m.dropped.find((d) => d.reason.startsWith('"State convention"'))?.reason).toMatch(/full date/);
    // "Will consider endorsing" is not an endorsement.
    expect(m.facts.endorsements).toEqual([]);
  });

  it('reads dates in the forms briefs use, and finds the heading above a quote', () => {
    expect(quoteGivesDate('Tuesday, November 7, 2028', '2028-11-07')).toBe(true);
    expect(quoteGivesDate('on 11/7/2028', '2028-11-07')).toBe(true);
    expect(quoteGivesDate('the 7th of Nov., 2028', '2028-11-07')).toBe(true);
    expect(quoteGivesDate('November 2028', '2028-11-07')).toBe(false);
    expect(quoteGivesDate('November 7, 2027', '2028-11-07')).toBe(false);
    expect(whereQuoted('We are still waiting on the Arizona Education Association', RUIZ)?.heading).toMatch(/internal only/);
    expect(whereQuoted('Arizona Nurses for Rural Care', RUIZ)?.heading).toMatch(/^## endorsements/);
  });
});

const ruizFacts = () => mergeFacts({ ...NO_FORM, electionDate: '2028-11-07' }, RUIZ_ANSWER, { brief: RUIZ }).facts;
const delacroixFacts = () => mergeFacts(NO_FORM, DELACROIX_ANSWER, { brief: DELACROIX }).facts;
const base = { extraNav: 0, today: '2027-06-01' };
const TEMPLATE_PAGES = [{ slug: '' }, { slug: 'about' }, { slug: 'issues' }, { slug: 'contact' }];

describe('PW-249: the pages built from them', () => {
  it('builds an Endorsements and a Vote page for Ruiz, each a valid hero and section', () => {
    const r = factPages({ ...base, facts: ruizFacts(), pages: TEMPLATE_PAGES, who: 'Elena Ruiz-Halvorsen', electionDate: '2028-11-07' });
    expect(r.pages.map((p) => p.slug)).toEqual(['endorsements', 'vote']);
    for (const p of r.pages) for (const s of p.sections) expect(pageSection.safeParse(s).success, `${p.slug} ${s.type}`).toBe(true);

    const [endorse, vote] = r.pages;
    expect(endorse.sections[0].content).toMatchObject({ headline: 'Standing with Elena Ruiz-Halvorsen', subhead: '4 organizations and 2 leaders have endorsed Elena Ruiz-Halvorsen.' });
    expect(endorse.sections[1]).toMatchObject({ type: 'endorsements', variant: 'logoWall' });
    expect((endorse.sections[1].content as { items: unknown[] }).items).toContainEqual({ kind: 'person', name: 'Dolores Arteaga', role: 'Mayor of Santa Lucía' });

    expect(vote.sections[1]).toMatchObject({ type: 'votingInfo', variant: 'keyDates' });
    // The general election is in the key dates already: listed once, in date order.
    expect((vote.sections[1].content as { dates: Array<{ date: string }> }).dates.map((d) => d.date)).toEqual(['2028-08-01', '2028-10-10', '2028-11-07']);
    expect(vote.sections[0].content).toMatchObject({ subhead: 'Election day is Tuesday, November 7, 2028.' });
    expect(r.footerLinks).toEqual([]);
  });

  it('builds an Events page for Delacroix with the events ahead, and a checklist when only election day is known', () => {
    const r = factPages({ ...base, today: '2028-02-01', facts: delacroixFacts(), pages: TEMPLATE_PAGES, who: 'Marcus Delacroix-Byrne', electionDate: '2028-11-07' });
    expect(r.pages.map((p) => p.slug)).toEqual(['events', 'vote']);
    const events = r.pages[0].sections[1].content as { items: Array<{ title: string; start: string; allDay?: boolean }> };
    // The open house on January 20 is over.
    expect(events.items.map((e) => e.title)).toEqual(['"Licensed to Work" panel with three small business owners', 'First Saturday block walk']);
    expect(events.items[0]).toMatchObject({ start: '2028-02-10T00:00:00Z', allDay: true });
    expect(r.notes).toContain('Left out 1 event from the brief that is already over.');

    expect(r.pages[1].sections[1]).toMatchObject({ type: 'votingInfo', variant: 'checklist' });
    for (const p of r.pages) for (const s of p.sections) expect(pageSection.safeParse(s).success).toBe(true);
  });

  it('never replaces a page the site has, and links from the footer the pages the menu has no room for', () => {
    const facts = { ...ruizFacts(), events: delacroixFacts().events };
    const taken = factPages({ ...base, facts, pages: [...TEMPLATE_PAGES, { slug: 'vote' }], who: 'Elena', electionDate: '2028-11-07' });
    expect(taken.pages.map((p) => p.slug)).toEqual(['endorsements', 'events']);
    expect(taken.notes).toContain("Kept the site's own How to vote page; the brief's how to vote were not added to it.");

    const full = factPages({ ...base, facts, pages: TEMPLATE_PAGES, extraNav: 2, who: 'Elena', electionDate: '2028-11-07' });
    // Three pages and two extra links leave room for one more in a menu of NAV_MAX_ITEMS.
    expect(NAV_MAX_ITEMS).toBe(6);
    expect(full.pages.map((p) => [p.slug, p.hideFromNav ?? false])).toEqual([
      ['endorsements', false],
      ['events', true],
      ['vote', true],
    ]);
    expect(full.footerLinks).toEqual([
      { label: 'Events', href: '/events' },
      { label: 'How to vote', href: '/vote' },
    ]);
  });

  it('uses cards for fewer than four endorsements without their words, and the carousel for quoted ones', () => {
    const one = ruizFacts().endorsements.slice(0, 1);
    const r1 = factPages({ ...base, facts: { endorsements: one, events: [], keyDates: [] }, pages: TEMPLATE_PAGES, who: 'Elena', electionDate: null });
    expect(r1.pages[0].sections[1]).toMatchObject({ type: 'layout', variant: 'stack' });
    expect(r1.pages[0].sections[0].content).toMatchObject({ subhead: '1 organization has endorsed Elena.' });

    const quoted = ruizFacts().endorsements.slice(0, 3).map((e) => ({ ...e, statement: `${e.name} stands with Elena on water.` }));
    const r2 = factPages({ ...base, facts: { endorsements: quoted, events: [], keyDates: [] }, pages: TEMPLATE_PAGES, who: 'Elena', electionDate: null });
    expect(r2.pages[0].sections[1]).toMatchObject({ type: 'endorsements', variant: 'quoteCarousel' });
    for (const s of [...r1.pages[0].sections, ...r2.pages[0].sections]) expect(pageSection.safeParse(s).success).toBe(true);
  });

  it('makes no pages from facts saved before PW-249, or from an election already held', () => {
    expect(factPages({ ...base, facts: {} as never, pages: TEMPLATE_PAGES, who: 'Elena', electionDate: null }).pages).toEqual([]);
    expect(factPages({ ...base, today: '2029-01-01', facts: ruizFacts(), pages: TEMPLATE_PAGES, who: 'Elena', electionDate: '2028-11-07' }).pages.map((p) => p.slug)).toEqual(['endorsements']);
  });

  it('the plan keeps the built pages whole, as staff-written pages', () => {
    const r = factPages({ ...base, facts: ruizFacts(), pages: TEMPLATE_PAGES, who: 'Elena Ruiz-Halvorsen', electionDate: '2028-11-07' });
    const home = { slug: '', title: 'Home', sections: [{ type: 'hero', variant: 'statement', content: { headline: '[Headline]', primaryCta: { label: 'Donate', target: 'donate' } } }] };
    const input: PlanInput = {
      pages: [home, ...r.pages.map((p) => ({ slug: p.slug, title: p.title, sections: p.sections }))],
      facts: { electionDate: true, bio: false, issues: 0 } as PlanInput['facts'],
      assets: [],
      direction: { locked: null, chosen: null, current: 'civic-classic' },
    };
    const plan = finalizePlan(input, draftProposal(input));
    for (const slug of ['endorsements', 'vote']) {
      const page = plan.pages.find((p) => p.slug === slug)!;
      expect(page.sections.map((s) => [s.mode, s.type, s.from])).toEqual([
        ['keep', 'hero', 0],
        ['keep', slug === 'vote' ? 'votingInfo' : 'endorsements', 1],
      ]);
    }
  });
});

describe('PW-249: the showcase facts', () => {
  it('hold only the lists ingest would keep from their briefs', () => {
    for (const [facts, text] of [
      ['01-ruiz-halvorsen-senate.json', RUIZ],
      ['06-delacroix-byrne-congress.json', DELACROIX],
    ] as const) {
      const frozen = JSON.parse(readFileSync(join(__dirname, '..', 'eval', 'facts', facts), 'utf8')).facts as MergedCampaignFacts;
      const answer: ExtractedFacts = {
        ...nothing,
        endorsements: frozen.endorsements.map((e) => ({ name: e.name, kind: e.kind, role: e.role ?? null, statement: e.statement ?? null, quote: e.quote })),
        events: frozen.events.map((e) => ({ title: e.title, kind: e.kind, date: e.date, time: e.time ?? null, venue: e.venue, city: e.city ?? null, quote: e.quote })),
        keyDates: frozen.keyDates.map((k) => ({ label: k.label, date: k.date, quote: k.quote })),
      };
      const m = mergeFacts(NO_FORM, answer, { brief: text });
      expect(m.dropped, facts).toEqual([]);
      expect({ endorsements: m.facts.endorsements, events: m.facts.events, keyDates: m.facts.keyDates }).toEqual({
        endorsements: frozen.endorsements,
        events: frozen.events,
        keyDates: frozen.keyDates,
      });
    }
  });
});
