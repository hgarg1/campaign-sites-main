import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CAPABILITIES,
  CONTENT_SECTIONS,
  ENGAGE_VARIANTS,
  ENTRY_FEATURES,
  FORM_DEFS,
  FORM_KINDS,
  LIVE_FEEDS,
  SECTION_VARIANTS,
  WALL_CONSENT,
  STAFF_ONLY_CONTENT,
  VARIANT_LIMITS,
  capabilityParts,
  isEntryFeature,
  optionKeys,
  fieldOrigin,
  isFormKind,
  isSubmissionKind,
  pageLiveFeeds,
  sectionContentForm,
  siteSpec,
  specForms,
  specReadsFeed,
  type Capability,
  type SectionType,
} from '../src';

const TYPES = Object.keys(SECTION_VARIANTS) as SectionType[];
const contentKeys = (type: string): string[] => {
  const schema = CONTENT_SECTIONS.find((s) => (s.shape.type as z.ZodLiteral<string>).value === type)!;
  return Object.keys((schema.shape.content as z.ZodObject<z.ZodRawShape>).shape);
};
const cap = (t: SectionType) => CAPABILITIES[t] as Capability<SectionType>;

describe('capability registry (PW-218)', () => {
  it('has exactly one entry per section type, each with a summary and limits for every variant', () => {
    expect(Object.keys(CAPABILITIES).sort()).toEqual([...TYPES].sort());
    for (const t of TYPES) {
      expect(cap(t).summary.length, t).toBeGreaterThan(10);
      for (const v of SECTION_VARIANTS[t]) expect(VARIANT_LIMITS[`${t}.${v}`], `${t}.${v}`).toBeDefined();
    }
  });

  it('declares origins only for fields the section has', () => {
    for (const t of TYPES) {
      const keys = contentKeys(t);
      for (const field of Object.keys(cap(t).origins ?? {})) {
        if (field === '*') continue;
        expect(keys, `${t}.${field}`).toContain(field);
      }
    }
  });

  it('names only registered live feeds', () => {
    for (const t of TYPES) {
      const live = cap(t).live;
      if (live) expect(Object.keys(LIVE_FEEDS), t).toContain(live);
    }
  });

  it('derives the staff-only fields from staff origins', () => {
    expect(STAFF_ONLY_CONTENT).toMatchObject({
      votingInfo: '*',
      endorsements: ['items'],
      events: ['items'],
      testimonials: ['items'],
      donationGoal: ['goal', 'raised', 'asOf', 'deadline'],
      supporterWall: ['consent'],
      eventRsvp: ['title', 'start', 'end', 'venue', 'address', 'capacity', 'consent'],
    });
    // Consent wording is legal text: wherever a section has it, only staff set it.
    for (const t of TYPES) if (contentKeys(t).includes('consent') && t !== 'signup') expect(STAFF_ONLY_CONTENT[t], t).toContain('consent');
  });

  it('defaults to design, and a whole-content origin covers every field', () => {
    expect(fieldOrigin('hero', 'headline')).toBe('design');
    expect(fieldOrigin('hero', 'countdownTo')).toBe('fact');
    expect(fieldOrigin('votingInfo', 'heading')).toBe('staff');
    expect(fieldOrigin('layout', 'cards')).toBe('design');
  });

  it('labels fact and staff fields in the editor form', () => {
    const contact = sectionContentForm('contact', 'simple');
    expect(contact.fields.find((f) => f.key === 'email')).toMatchObject({ origin: 'fact' });
    expect(contact.fields.find((f) => f.key === 'email')!.staffOnly).toBeUndefined();
    expect(contact.fields.find((f) => f.key === 'heading')!.origin).toBeUndefined();
    expect(sectionContentForm('events', 'list').fields.find((f) => f.key === 'items')).toMatchObject({ origin: 'staff', staffOnly: true });
  });
});

describe('forms through the registry (PW-218)', () => {
  const v1 = JSON.parse(readFileSync(join(__dirname, 'fixtures/v1.json'), 'utf8'));

  it('knows every kind it prints, and which sections need no endpoint at all', () => {
    const specOnly = TYPES.filter((t) => !capabilityParts(t).publicWrite && !capabilityParts(t).liveRead);
    expect(specOnly.sort()).toEqual(['bio', 'contact', 'donate', 'donationGoal', 'endorsements', 'events', 'faq', 'hero', 'issues', 'merch', 'news', 'stats', 'testimonials', 'video', 'votingInfo'].sort());
    expect(FORM_KINDS).toEqual(Object.keys(FORM_DEFS));
    expect(isFormKind('updates')).toBe(true);
    expect(isFormKind('toString')).toBe(false);
    expect(isSubmissionKind('contact')).toBe(true);
  });

  it('collects the forms of signup sections, signup cards and the footer', () => {
    const spec = siteSpec.parse({
      ...v1,
      chrome: { ...v1.chrome, footer: { ...v1.chrome.footer, variant: 'expanded', signup: { heading: 'Stay close', submitLabel: 'Join', consent: 'Footer consent.' } } },
      pages: [
        {
          ...v1.pages[0],
          sections: [
            ...v1.pages[0].sections,
            { type: 'signup', variant: 'card', content: { heading: 'Volunteer', formKind: 'volunteer', submitLabel: 'Count me in', interests: ['Canvass'], consent: { email: 'Email consent.', sms: 'SMS consent.' } } },
          ],
        },
        ...v1.pages.slice(1),
      ],
    });
    const forms = specForms(spec);
    expect(forms).toContainEqual({ kind: 'volunteer', consent: 'Email consent.', smsConsent: 'SMS consent.', interests: ['Canvass'] });
    expect(forms).toContainEqual({ kind: 'updates', consent: 'Footer consent.', interests: [] });
  });

  it('finds no live feeds on pages whose sections declare none', () => {
    for (const p of v1.pages) expect(pageLiveFeeds(p)).toEqual([]);
    expect(specReadsFeed(v1, 'supporterWall')).toBe(false);
  });
});

describe('supporter wall capability (PW-219)', () => {
  const v1 = JSON.parse(readFileSync(join(__dirname, 'fixtures/v1.json'), 'utf8'));
  const wall = (extra: Record<string, unknown> = {}) => ({ type: 'supporterWall', variant: 'grid', content: { heading: 'Why we’re in', formHeading: 'Add your voice', submitLabel: 'Send', ...extra } });
  const withWall = (extra?: Record<string, unknown>) =>
    siteSpec.parse({ ...v1, pages: [v1.pages[0], { ...v1.pages[1], sections: [...v1.pages[1].sections, wall(extra), wall(extra)] }] });

  it('prints its form with the platform consent unless staff replaced it, and none once closed', () => {
    expect(specForms(withWall()).filter((f) => f.kind === 'supporterWall')).toContainEqual({ kind: 'supporterWall', consent: WALL_CONSENT, interests: [] });
    expect(specForms(withWall({ consent: 'Our own words.' })).find((f) => f.kind === 'supporterWall')!.consent).toBe('Our own words.');
    expect(specForms(withWall({ closed: true })).some((f) => f.kind === 'supporterWall')).toBe(false);
    expect(FORM_DEFS.supporterWall).toMatchObject({ store: 'capability', landing: 'message-received' });
    expect(isSubmissionKind('supporterWall')).toBe(false);
  });

  it('reads its feed once per page, only on pages that have it', () => {
    const spec = withWall();
    expect(pageLiveFeeds(spec.pages[0])).toEqual([]);
    expect(pageLiveFeeds(spec.pages[1])).toEqual(['supporterWall']);
    expect(specReadsFeed(spec, 'supporterWall')).toBe(true);
  });

  it('feeds only the public projection: an extra field is refused, not passed on', () => {
    const schema = LIVE_FEEDS.supporterWall.schema;
    const msg = { id: 'm1', name: 'Dana', town: 'Elm Park', message: 'For my kids’ schools.', approvedAt: '2028-09-14T09:00:00.000Z' };
    expect(schema.safeParse({ messages: [msg], total: 1 }).success).toBe(true);
    expect(schema.safeParse({ messages: [{ ...msg, ipHash: 'abc' }], total: 1 }).success).toBe(false);
    expect(schema.safeParse({ messages: [msg], total: 1, reviewer: 'x' }).success).toBe(false);
  });

  it('never lets generation set the consent wording', () => {
    expect(fieldOrigin('supporterWall', 'consent')).toBe('staff');
    expect(fieldOrigin('supporterWall', 'heading')).toBe('design');
  });
});

describe('engagement pack (PW-220)', () => {
  const v1 = JSON.parse(readFileSync(join(__dirname, 'fixtures/v1.json'), 'utf8'));
  const ENGAGE = Object.keys(ENGAGE_VARIANTS) as SectionType[];
  const withSections = (...sections: unknown[]) => siteSpec.parse({ ...v1, pages: [v1.pages[0], { ...v1.pages[1], sections: [...v1.pages[1].sections, ...sections] }] });
  const poll = (extra: Record<string, unknown> = {}) => ({
    type: 'issuePoll',
    variant: 'ballot',
    content: { heading: 'Quick poll', question: 'What first?', options: [{ label: 'Roads' }, { key: 'schools', label: 'Schools' }], submitLabel: 'Vote', ...extra },
  });

  it('every section in the pack needs the registry: a form, a feed, or both', () => {
    for (const t of ENGAGE) {
      const parts = capabilityParts(t);
      expect(parts.publicWrite || parts.liveRead, t).toBe(true);
    }
  });

  it('keeps every form kind of the pack out of the generic submissions table', () => {
    for (const k of FORM_KINDS) {
      if (FORM_DEFS[k].store === 'capability') expect(isSubmissionKind(k), k).toBe(false);
    }
    // A kind whose entries can become public waits for a person.
    for (const k of ['askCandidate', 'storyShare', 'communityEndorser'] as const) expect(FORM_DEFS[k].review, k).toBe('moderated');
  });

  it('gives each visitor entry feature a form kind of the same name, and each feed a reader', () => {
    for (const [name, def] of Object.entries(ENTRY_FEATURES)) {
      if (def.source === 'visitor') expect(isFormKind(name), name).toBe(true);
      else expect((def as { staffFields?: unknown[] }).staffFields?.length, name).toBeGreaterThan(0);
      const feed = (def as { feed?: string }).feed;
      if (feed) expect(Object.keys(LIVE_FEEDS), name).toContain(feed);
    }
    expect(isEntryFeature('constructor')).toBe(false);
  });

  it('names the instance and the allowed choices on the form, with stable fallbacks', () => {
    const spec = withSections(poll(), poll({ key: 'second', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] }));
    const polls = specForms(spec).filter((f) => f.kind === 'issuePoll');
    expect(polls.map((f) => f.ref)).toEqual(['main', 'second']);
    expect(polls[0].choices).toEqual({ choice: ['o1', 'schools'] });
    expect(optionKeys([{}, { key: 'y' }, {}])).toEqual(['o1', 'y', 'o3']);
    // A poll records no personal data, so it carries no consent wording.
    expect(polls[0].consent).toBe('');
  });

  it('prints no form once a section is closed, but keeps reading its feed', () => {
    const spec = withSections(poll({ closed: true }));
    expect(specForms(spec).some((f) => f.kind === 'issuePoll')).toBe(false);
    expect(pageLiveFeeds(spec.pages[1])).toContain('issuePoll');
  });

  it('feeds staff-written sections without any visitor form', () => {
    const spec = withSections({ type: 'liveUpdates', variant: 'timeline', content: { heading: 'Latest' } }, { type: 'factCheck', variant: 'cards', content: { heading: 'Facts' } });
    expect(pageLiveFeeds(spec.pages[1])).toEqual(expect.arrayContaining(['liveUpdates', 'factCheck']));
    expect(capabilityParts('liveUpdates')).toEqual({ publicWrite: false, liveRead: true });
  });

  it('refuses anything private in a public feed', () => {
    const q = { id: 'q1', question: 'Bus routes?', name: 'Sam', town: null, answer: 'Yes.', answeredAt: '2028-09-14T09:00:00.000Z' };
    expect(LIVE_FEEDS.askCandidate.schema.safeParse({ items: [q] }).success).toBe(true);
    expect(LIVE_FEEDS.askCandidate.schema.safeParse({ items: [{ ...q, email: 'x@y.z' }] }).success).toBe(false);
    expect(LIVE_FEEDS.petition.schema.safeParse({ counts: { main: 12 } }).success).toBe(true);
    expect(LIVE_FEEDS.petition.schema.safeParse({ counts: { main: -1 } }).success).toBe(false);
  });

  it('times out count feeds instead of revalidating on every entry', () => {
    for (const f of ['petition', 'pledge', 'issuePoll', 'eventRsvp'] as const) expect(LIVE_FEEDS[f].maxAgeSeconds, f).toBeGreaterThan(0);
    expect((LIVE_FEEDS.askCandidate as { maxAgeSeconds?: number }).maxAgeSeconds).toBeUndefined();
  });
});
