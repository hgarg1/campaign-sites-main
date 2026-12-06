import { consentHash, FORM_FIELDS, HONEYPOT_FIELD, isSubmissionKind, specForms, type SiteSpec, type SpecIssue, type SubmissionFormKind } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';

/**
 * PW-116: what a form submission may contain and how fast one visitor may
 * send them. Only the fixed fields for the kind are kept, whatever the
 * request holds. The consent wording stored is the text from the live
 * release whose fingerprint the form carried, never text from the request.
 */

export type RawFields = Record<string, string | string[] | undefined>;

export type SubmissionCheck =
  | { ok: true; dropped: true }
  | { ok: true; dropped?: false; fields: Record<string, string | string[]>; emailConsentText: string; smsConsentText: string | null }
  | { ok: false; status: 400 | 404; issues: SpecIssue[] };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ZIP = /^\d{5}(-\d{4})?$/;
// Control characters, except tab and newline in a message.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? '' : v ?? '').replace(CONTROL, '').trim();
const issue = (path: string, message: string): SpecIssue => ({ severity: 'error', path, message });

/** Kinds the submissions screen and export may ask for (the ones kept in form_submissions). */
export const isFormKind = isSubmissionKind;

export function checkSubmission(spec: SiteSpec, kind: SubmissionFormKind, raw: RawFields): SubmissionCheck {
  // A filled honeypot is a bot: accept quietly, store nothing.
  if (one(raw[HONEYPOT_FIELD])) return { ok: true, dropped: true };

  const forms = specForms(spec).filter((f) => f.kind === kind);
  if (!forms.length) return { ok: false, status: 404, issues: [issue('kind', 'This site has no such form')] };

  const issues: SpecIssue[] = [];
  const fields: Record<string, string | string[]> = {};
  for (const f of FORM_FIELDS[kind]) {
    let v = one(raw[f.name]);
    if (!v) {
      if (!f.optional) issues.push(issue(f.name, `${f.label} is required`));
      continue;
    }
    if (v.length > f.max) issues.push(issue(f.name, `${f.label} is too long`));
    if (f.type === 'email') {
      v = v.toLowerCase();
      if (!EMAIL.test(v)) issues.push(issue(f.name, 'Enter a valid email address'));
    } else if (f.type === 'zip' && !ZIP.test(v)) {
      issues.push(issue(f.name, 'Enter a 5-digit ZIP code'));
    } else if (f.type === 'tel') {
      const digits = v.replace(/[^\d]/g, '');
      if (digits.length < 10 || digits.length > 15) issues.push(issue(f.name, 'Enter a valid phone number'));
      v = (v.trim().startsWith('+') ? '+' : '') + digits;
    } else if (f.type !== 'textarea') {
      v = v.replace(/\s+/g, ' ');
    }
    fields[f.name] = v;
  }

  // Interests must be ones the site offers.
  const offered = new Set(forms.flatMap((f) => f.interests));
  const picked = [...new Set((Array.isArray(raw.interests) ? raw.interests : raw.interests ? [raw.interests] : []).map((x) => one(x)).filter(Boolean))];
  if (picked.length) {
    if (picked.some((p) => !offered.has(p)) || picked.length > 6) issues.push(issue('interests', 'Pick from the listed options'));
    else fields.interests = picked;
  }

  const emailForm = forms.find((f) => consentHash(f.consent) === one(raw._c));
  if (!emailForm) issues.push(issue('consent', 'This form is out of date. Reload the page and try again.'));

  let smsConsentText: string | null = null;
  if (one(raw.smsConsent) === 'yes') {
    const smsForm = forms.find((f) => f.smsConsent && consentHash(f.smsConsent) === one(raw._cs));
    if (!smsForm) issues.push(issue('smsConsent', 'This form is out of date. Reload the page and try again.'));
    else if (!fields.phone) issues.push(issue('phone', 'Add a mobile number to get texts'));
    else smsConsentText = smsForm.smsConsent!;
  }

  if (issues.length) return { ok: false, status: 400, issues };
  return { ok: true, fields, emailConsentText: emailForm!.consent, smsConsentText };
}

/** Per visitor: 5 forms in 10 minutes. Per site: 300 an hour (a flood, not a busy day). */
export const RATE_LIMITS = { perVisitor: { max: 5, windowMs: 10 * 60_000 }, perSite: { max: 300, windowMs: 60 * 60_000 } } as const;

export async function overRateLimit(websiteId: string, ipHash: string, now = Date.now()): Promise<boolean> {
  const [visitor, site] = await Promise.all([
    prisma.formSubmission.count({ where: { websiteId, ipHash, createdAt: { gte: new Date(now - RATE_LIMITS.perVisitor.windowMs) } } }),
    prisma.formSubmission.count({ where: { websiteId, createdAt: { gte: new Date(now - RATE_LIMITS.perSite.windowMs) } } }),
  ]);
  return visitor >= RATE_LIMITS.perVisitor.max || site >= RATE_LIMITS.perSite.max;
}

/** CSV with every cell quoted, and formula-leading cells defused so spreadsheets do not run them. */
export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
