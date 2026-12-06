import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CAPABILITIES,
  CONTENT_SECTIONS,
  FORM_DEFS,
  FORM_KINDS,
  LIVE_FEEDS,
  SECTION_VARIANTS,
  WALL_CONSENT,
  STAFF_ONLY_CONTENT,
  VARIANT_LIMITS,
  capabilityParts,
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
    expect(STAFF_ONLY_CONTENT).toEqual({
      votingInfo: '*',
      endorsements: ['items'],
      events: ['items'],
      testimonials: ['items'],
      donationGoal: ['goal', 'raised', 'asOf', 'deadline'],
      supporterWall: ['consent'],
    });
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

  it('knows every kind it prints: signup and the supporter wall print forms, the wall alone reads a feed', () => {
    for (const t of TYPES) expect(capabilityParts(t).publicWrite, t).toBe(t === 'signup' || t === 'supporterWall');
    for (const t of TYPES) expect(capabilityParts(t).liveRead, t).toBe(t === 'supporterWall');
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
