/**
 * PW-116, PW-218: the form kinds and their fixed field sets. The spec picks a
 * kind; it can never add fields. The renderer prints these, the web app
 * accepts exactly these. Which sections print which kind is declared in the
 * capability registry (`capabilities.ts`).
 */

export type FormFieldType = 'text' | 'email' | 'tel' | 'zip' | 'textarea';
export interface FormField {
  name: string;
  label: string;
  type: FormFieldType;
  autoComplete: string;
  max: number;
  optional?: boolean;
  wide?: boolean;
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
}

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
  /**
   * The consent wording the form shows and the visitor accepts by sending it:
   * permission to be emailed for sign-ups, permission to publish for the
   * supporter wall. Its fingerprint travels as `_c`.
   */
  consent: string;
  /** Optional, separately ticked SMS consent; its fingerprint travels as `_cs`. */
  smsConsent?: string;
  interests: string[];
}
