import { z } from 'zod';
import RULES_JSON from './compliance-rules.json';
import { text } from './common';
import type { SiteSpec, SpecIssue } from './site';

/**
 * PW-110: the legal disclaimer. Campaign staff enter the committee details in
 * Compliance settings; the "Paid for by" line in the footer is composed from
 * them with the jurisdiction's template, and a release is refused while a
 * fact the jurisdiction requires is missing.
 *
 * The rules and every message live in compliance-rules.json, which counsel
 * maintains (D2). Nothing here knows what a jurisdiction requires.
 */

export const AUTHORIZATIONS = ['candidate-committee', 'authorized-by-candidate', 'not-authorized'] as const;
export type Authorization = (typeof AUTHORIZATIONS)[number];

/** 'US-FED' for federal races, 'US-' + the state's postal code otherwise. */
export const JURISDICTION_KEY = /^US-(FED|[A-Z]{2})$/;

export const compliance = z
  .object({
    jurisdiction: z.string().regex(JURISDICTION_KEY),
    authorization: z.enum(AUTHORIZATIONS),
    committeeName: text(120).optional(),
    authorizedBy: text(120).optional(),
    treasurer: text(80).optional(),
    address: text(200).optional(),
    phone: z.string().trim().regex(/^[0-9+().\- ]{7,25}$/).optional(),
    website: text(120).optional(),
  })
  .strict();
export type Compliance = z.infer<typeof compliance>;

const FIELDS = ['committeeName', 'authorizedBy', 'treasurer', 'address', 'phoneOrWebsite'] as const;
const rule = z.object({ template: z.string().min(1), required: z.array(z.enum(FIELDS)) });
const ruleSet = z.object({
  version: z.string(),
  jurisdictions: z.record(
    z.object({
      name: z.string(),
      reviewed: z.object({ by: z.string(), on: z.string() }).nullable(),
      authorizations: z.object({ 'candidate-committee': rule, 'authorized-by-candidate': rule, 'not-authorized': rule }),
      /** SEO-24: the statute or official guidance the rule comes from. */
      source: z.object({ title: z.string().min(1), url: z.string().url() }).optional(),
      /** SEO-24: when counsel last checked the rule against the source (YYYY-MM-DD). */
      checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      /** SEO-24: what this jurisdiction asks beyond the template, in plain words (size, placement, and so on). */
      notes: z.array(z.string().min(1)).optional(),
    }),
  ),
  messages: z.record(z.string()),
});
export type ComplianceRules = z.infer<typeof ruleSet>;

/** The shipped rules, validated once so a bad edit fails every test and build. */
export const COMPLIANCE_RULES: ComplianceRules = ruleSet.parse(RULES_JSON);

const fill = (tpl: string, vars: Record<string, string | undefined>) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

export function jurisdictionRules(key: string, rules: ComplianceRules = COMPLIANCE_RULES) {
  if (!JURISDICTION_KEY.test(key)) return null;
  return rules.jurisdictions[key] ?? rules.jurisdictions.DEFAULT ?? null;
}

function has(c: Compliance, field: (typeof FIELDS)[number]): boolean {
  if (field === 'phoneOrWebsite') return !!(c.phone || c.website);
  return !!c[field]?.trim();
}

/** The "Paid for by" line for these details, or null if the jurisdiction is unknown. */
export function disclaimerText(c: Compliance, rules: ComplianceRules = COMPLIANCE_RULES): string | null {
  const j = jurisdictionRules(c.jurisdiction, rules);
  if (!j) return null;
  const contact = [c.address, c.phone ?? c.website].filter(Boolean).join(', ');
  return fill(j.authorizations[c.authorization].template, { ...c, contact }).replace(/\s+/g, ' ').trim();
}

/**
 * Every disclaimer fact the jurisdiction requires that the spec lacks, as
 * release-blocking errors with the exact message from the rules, and a
 * warning while the rules are unreviewed.
 */
export function checkCompliance(
  spec: Pick<SiteSpec, 'compliance' | 'chrome'>,
  jurisdiction: string | undefined = spec.compliance?.jurisdiction,
  rules: ComplianceRules = COMPLIANCE_RULES,
): SpecIssue[] {
  const msg = (k: string, name = '') => fill(rules.messages[k] ?? k, { jurisdiction: name });
  const c = spec.compliance;
  if (!c) return [{ severity: 'error', path: 'compliance', message: msg('missing') }];
  const j = jurisdiction ? jurisdictionRules(jurisdiction, rules) : null;
  if (!j) return [{ severity: 'error', path: 'compliance.jurisdiction', message: msg('unknownJurisdiction') }];

  const issues: SpecIssue[] = j.authorizations[c.authorization].required
    .filter((f) => !has(c, f))
    .map((f) => ({ severity: 'error' as const, path: `compliance.${f === 'phoneOrWebsite' ? 'phone' : f}`, message: msg(f, j.name) }));

  const expected = disclaimerText({ ...c, jurisdiction: jurisdiction! }, rules);
  if (!issues.length && expected && spec.chrome.footer.paidForBy.trim() !== expected) {
    issues.push({ severity: 'error', path: 'chrome.footer.paidForBy', message: msg('footer') });
  }
  if (!j.reviewed) issues.push({ severity: 'warning', path: 'compliance', message: msg('unreviewed', j.name) });
  return issues;
}

export type JurisdictionRule = ComplianceRules['jurisdictions'][string];

/**
 * SEO-24: the jurisdictions whose disclaimer guide may be published at
 * /guides/paid-for-by-disclaimer: reviewed by counsel, with a cited source and
 * a date checked. A state whose rule says nothing the DEFAULT rule does not
 * (same templates, same facts, no notes) is left out: its page would differ
 * from the others only in the state's name.
 */
export function publishableGuides(rules: ComplianceRules = COMPLIANCE_RULES): Array<{ key: string; rule: JurisdictionRule }> {
  const base = rules.jurisdictions.DEFAULT;
  const same = (a: JurisdictionRule, b: JurisdictionRule | undefined) => !!b && JSON.stringify(a.authorizations) === JSON.stringify(b.authorizations);
  return Object.entries(rules.jurisdictions)
    .filter(([key, rule]) => key !== 'DEFAULT' && rule.reviewed && rule.source && rule.checked)
    .filter(([key, rule]) => key === 'US-FED' || (rule.notes?.length ?? 0) > 0 || !same(rule, base))
    .map(([key, rule]) => ({ key, rule }));
}
