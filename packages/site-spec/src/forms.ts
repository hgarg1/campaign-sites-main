/**
 * PW-116, PW-218: the form kinds and their fixed field sets. The spec picks a
 * kind; it can never add fields. The renderer prints these, the web app
 * accepts exactly these. Which sections print which kind is declared in the
 * capability registry (`capabilities.ts`).
 */

/** `datetime`, `number` and `url` appear only in staff forms in the dashboard (`ENTRY_FEATURES`). */
export type FormFieldType = 'text' | 'email' | 'tel' | 'zip' | 'textarea' | 'choice' | 'date' | 'datetime' | 'number' | 'url';
export interface FormField {
  name: string;
  label: string;
  type: FormFieldType;
  autoComplete: string;
  max: number;
  optional?: boolean;
  wide?: boolean;
  /** `choice` with fixed options. */
  options?: readonly { value: string; label: string }[];
  /**
   * `choice` whose options come from the section that prints the form (poll
   * options, topics; carried in `SpecForm.choices`) or from live data the
   * server checks itself (volunteer shifts).
   */
  optionsFrom?: 'section' | 'live';
}

/** System pages a visitor can land on after sending a form (see site-components `SYSTEM_PAGES`). */
export type FormLanding = 'thanks' | 'message-received';

export interface FormDef {
  /** What staff call these entries in the dashboard. */
  label: string;
  fields: FormField[];
  /**
   * Where entries are kept: the shared form-submissions table, or a table the
   * capability owns (with its own review lifecycle).
   */
  store: 'submission' | 'capability';
  /** Where the visitor lands once the form is accepted. */
  landing: FormLanding;
  /**
   * Capability kinds: whether what the visitor wrote is held for review
   * before any of it is public (`moderated`), or kept privately and at most
   * counted (`received`). Unreviewed visitor text is never shown.
   */
  review?: 'moderated' | 'received';
  /** The platform's consent wording when the section sets none; `null`: the form asks for no consent. */
  defaultConsent?: string | null;
}

/** Consent wording the platform supplies; staff may replace it per section. */
export const CONSENT = {
  contact: 'By sending this, you agree the campaign may contact you about this request. Your details are never sold or shown publicly.',
  publish: 'By sending this, you agree the campaign may show your name, town and words on this site. Everything is reviewed before it appears.',
  petition: 'By signing, you agree the campaign may count your signature and email you about this petition and the campaign. Your name is never shown publicly.',
  pledge: 'By pledging, you agree the campaign may send you voting reminders. Your name is never shown publicly.',
  concern: 'The campaign reads every note. Leave an email only if you would like a reply.',
  /** PW-206: the email consent a generated signup section carries. */
  signup: 'By signing up, you agree to receive email from the campaign. You can unsubscribe at any time, and your details are never sold.',
} as const;

/** The kinds a signup section, a signup card or the footer can print; all stored as submissions. */
export const SUBMISSION_FORM_KINDS = ['volunteer', 'updates', 'contact'] as const;
export type SubmissionFormKind = (typeof SUBMISSION_FORM_KINDS)[number];

export const FORM_DEFS = {
  volunteer: {
    label: 'Volunteers',
    store: 'submission',
    landing: 'thanks',
    fields: [
      { name: 'firstName', label: 'First name', type: 'text', autoComplete: 'given-name', max: 60 },
      { name: 'lastName', label: 'Last name', type: 'text', autoComplete: 'family-name', max: 60 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254, wide: true },
      { name: 'phone', label: 'Mobile phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
    ],
  },
  updates: {
    label: 'Sign-ups',
    store: 'submission',
    landing: 'thanks',
    fields: [
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254, wide: true },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
      { name: 'phone', label: 'Mobile phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
    ],
  },
  contact: {
    label: 'Messages',
    store: 'submission',
    landing: 'thanks',
    fields: [
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'message', label: 'Message', type: 'textarea', autoComplete: 'off', max: 4000, wide: true },
    ],
  },
  // ---- The engagement pack: entries kept in capability_entries -------------
  petition: {
    label: 'Petition signatures',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.petition,
    fields: [
      { name: 'firstName', label: 'First name', type: 'text', autoComplete: 'given-name', max: 60 },
      { name: 'lastName', label: 'Last name', type: 'text', autoComplete: 'family-name', max: 60 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
    ],
  },
  pledge: {
    label: 'Vote pledges',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.pledge,
    fields: [
      { name: 'firstName', label: 'First name', type: 'text', autoComplete: 'given-name', max: 60 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
    ],
  },
  yardSign: {
    label: 'Yard sign requests',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.contact,
    fields: [
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
      { name: 'street', label: 'Street address', type: 'text', autoComplete: 'street-address', max: 160, wide: true },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
    ],
  },
  rideToPolls: {
    label: 'Rides to the polls',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.contact,
    fields: [
      {
        name: 'role',
        label: 'I can',
        type: 'choice',
        autoComplete: 'off',
        max: 10,
        wide: true,
        options: [
          { value: 'rider', label: 'Use a ride' },
          { value: 'driver', label: 'Give rides' },
        ],
      },
      {
        name: 'when',
        label: 'When',
        type: 'choice',
        autoComplete: 'off',
        max: 12,
        wide: true,
        options: [
          { value: 'early', label: 'Early voting' },
          { value: 'electionDay', label: 'Election day' },
        ],
      },
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'phone', label: 'Mobile phone', type: 'tel', autoComplete: 'tel', max: 25 },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
    ],
  },
  issuePoll: {
    label: 'Poll votes',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: null,
    fields: [{ name: 'choice', label: 'Your answer', type: 'choice', autoComplete: 'off', max: 30, wide: true, optionsFrom: 'section' }],
  },
  neighborhoodConcern: {
    label: 'Neighborhood concerns',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.concern,
    fields: [
      { name: 'topic', label: 'Topic', type: 'choice', autoComplete: 'off', max: 40, wide: true, optionsFrom: 'section' },
      { name: 'concern', label: 'What should the campaign know?', type: 'textarea', autoComplete: 'off', max: 1500, wide: true },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254, optional: true },
    ],
  },
  askCandidate: {
    label: 'Questions',
    store: 'capability',
    review: 'moderated',
    landing: 'message-received',
    defaultConsent: CONSENT.publish,
    fields: [
      { name: 'name', label: 'Your name', type: 'text', autoComplete: 'name', max: 60 },
      { name: 'town', label: 'Town', type: 'text', autoComplete: 'address-level2', max: 60, optional: true },
      { name: 'question', label: 'Your question', type: 'textarea', autoComplete: 'off', max: 300, wide: true },
    ],
  },
  storyShare: {
    label: 'Stories',
    store: 'capability',
    review: 'moderated',
    landing: 'message-received',
    defaultConsent: CONSENT.publish,
    fields: [
      { name: 'name', label: 'Your name', type: 'text', autoComplete: 'name', max: 60 },
      { name: 'town', label: 'Town', type: 'text', autoComplete: 'address-level2', max: 60, optional: true },
      { name: 'topic', label: 'Topic', type: 'choice', autoComplete: 'off', max: 40, optional: true, optionsFrom: 'section' },
      { name: 'title', label: 'Title', type: 'text', autoComplete: 'off', max: 80, wide: true },
      { name: 'story', label: 'Your story', type: 'textarea', autoComplete: 'off', max: 1200, wide: true },
    ],
  },
  communityEndorser: {
    label: 'Community endorsers',
    store: 'capability',
    review: 'moderated',
    landing: 'message-received',
    defaultConsent: CONSENT.publish,
    fields: [
      { name: 'name', label: 'Your name', type: 'text', autoComplete: 'name', max: 60 },
      { name: 'role', label: 'What you do', type: 'text', autoComplete: 'organization-title', max: 80, optional: true },
      { name: 'town', label: 'Town', type: 'text', autoComplete: 'address-level2', max: 60, optional: true },
    ],
  },
  eventRsvp: {
    label: 'RSVPs',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.contact,
    fields: [
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      {
        name: 'guests',
        label: 'Coming with',
        type: 'choice',
        autoComplete: 'off',
        max: 2,
        options: [
          { value: '0', label: 'Just me' },
          { value: '1', label: '+1' },
          { value: '2', label: '+2' },
          { value: '3', label: '+3' },
        ],
      },
    ],
  },
  shiftSignup: {
    label: 'Shift sign-ups',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.contact,
    fields: [
      { name: 'shift', label: 'Shift', type: 'choice', autoComplete: 'off', max: 40, wide: true, optionsFrom: 'live' },
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'phone', label: 'Mobile phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
    ],
  },
  hostEvent: {
    label: 'Host requests',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.contact,
    fields: [
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', max: 25 },
      { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
      { name: 'date', label: 'Preferred date', type: 'date', autoComplete: 'off', max: 10, optional: true },
      { name: 'notes', label: 'Tell us about it', type: 'textarea', autoComplete: 'off', max: 1000, wide: true, optional: true },
    ],
  },
  pressRequest: {
    label: 'Press requests',
    store: 'capability',
    review: 'received',
    landing: 'thanks',
    defaultConsent: CONSENT.contact,
    fields: [
      { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
      { name: 'outlet', label: 'Outlet', type: 'text', autoComplete: 'organization', max: 120 },
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
      { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
      { name: 'deadline', label: 'Deadline', type: 'date', autoComplete: 'off', max: 10, optional: true },
      { name: 'request', label: 'Your request', type: 'textarea', autoComplete: 'off', max: 2000, wide: true },
    ],
  },
  // PW-219: kept in the wall's own table, published only after a person approves it.
  supporterWall: {
    label: 'Supporter wall',
    store: 'capability',
    landing: 'message-received',
    fields: [
      { name: 'name', label: 'Your name', type: 'text', autoComplete: 'name', max: 60 },
      { name: 'town', label: 'Town', type: 'text', autoComplete: 'address-level2', max: 60, optional: true },
      { name: 'message', label: 'Your message', type: 'textarea', autoComplete: 'off', max: 500, wide: true },
    ],
  },
} as const satisfies Record<string, FormDef>;

export type FormKind = keyof typeof FORM_DEFS;
export const FORM_KINDS = Object.keys(FORM_DEFS) as FormKind[];

/** Field sets by kind (the shape PW-116 shipped with). */
export const FORM_FIELDS = Object.fromEntries(FORM_KINDS.map((k) => [k, FORM_DEFS[k].fields as readonly FormField[] as FormField[]])) as Record<FormKind, FormField[]>;

export function isFormKind(kind: string): kind is FormKind {
  return Object.prototype.hasOwnProperty.call(FORM_DEFS, kind);
}

/** Kinds kept in the shared submissions table: the ones the submissions screen and export show. */
export function isSubmissionKind(kind: string): kind is SubmissionFormKind {
  return isFormKind(kind) && FORM_DEFS[kind].store === 'submission';
}

/** The honeypot field: hidden from people, filled in by bots. */
export const HONEYPOT_FIELD = 'website';
/** Hidden field naming the instance a capability form counts under (`SpecForm.ref`). */
export const REF_FIELD = '_ref';

/**
 * A short fingerprint of a consent text (FNV-1a, 32-bit). The form carries it
 * so the server can store the exact wording the person saw, taken from the
 * live release, never from the request.
 */
export function consentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export interface SpecForm {
  kind: FormKind;
  /** The section instance a repeatable form belongs to (a petition's or poll's `key`); posted as `_ref`. */
  ref?: string;
  /** Allowed values of `optionsFrom: 'section'` choice fields, by field name. */
  choices?: Record<string, string[]>;
  /**
   * The consent wording the form shows and the visitor accepts by sending it:
   * permission to be emailed for sign-ups, permission to publish for the
   * supporter wall. Its fingerprint travels as `_c`. Empty for a form that
   * asks for no consent (a poll vote stores nothing about the visitor).
   */
  consent: string;
  /** Optional, separately ticked SMS consent; its fingerprint travels as `_cs`. */
  smsConsent?: string;
  interests: string[];
}
