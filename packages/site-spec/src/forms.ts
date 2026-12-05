import type { SiteSpec } from './site';

/**
 * PW-116: the form kinds and their fixed field sets. The spec picks a kind;
 * it can never add fields. The renderer prints these, the web app accepts
 * exactly these.
 */

export const FORM_KINDS = ['volunteer', 'updates', 'contact'] as const;
export type FormKind = (typeof FORM_KINDS)[number];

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

export const FORM_FIELDS: Record<FormKind, FormField[]> = {
  volunteer: [
    { name: 'firstName', label: 'First name', type: 'text', autoComplete: 'given-name', max: 60 },
    { name: 'lastName', label: 'Last name', type: 'text', autoComplete: 'family-name', max: 60 },
    { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254, wide: true },
    { name: 'phone', label: 'Mobile phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
    { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
  ],
  updates: [
    { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254, wide: true },
    { name: 'zip', label: 'ZIP code', type: 'zip', autoComplete: 'postal-code', max: 10 },
    { name: 'phone', label: 'Mobile phone', type: 'tel', autoComplete: 'tel', max: 25, optional: true },
  ],
  contact: [
    { name: 'name', label: 'Name', type: 'text', autoComplete: 'name', max: 120 },
    { name: 'email', label: 'Email', type: 'email', autoComplete: 'email', max: 254 },
    { name: 'message', label: 'Message', type: 'textarea', autoComplete: 'off', max: 4000, wide: true },
  ],
};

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
  emailConsent: string;
  smsConsent?: string;
  interests: string[];
}

/** Every form a site prints, with the consent wording and interests it shows. */
export function specForms(spec: SiteSpec): SpecForm[] {
  const out: SpecForm[] = [];
  for (const page of spec.pages) {
    for (const s of page.sections) {
      if (s.type === 'signup') {
        out.push({ kind: s.content.formKind, emailConsent: s.content.consent.email, smsConsent: s.content.consent.sms, interests: s.content.interests ?? [] });
      } else if (s.type === 'layout') {
        for (const c of s.content.cards) if (c.kind === 'signup') out.push({ kind: 'updates', emailConsent: c.consent, interests: [] });
      }
    }
  }
  const footer = spec.chrome.footer;
  if (footer.variant === 'expanded' && footer.signup) out.push({ kind: 'updates', emailConsent: footer.signup.consent, interests: [] });
  return out;
}
