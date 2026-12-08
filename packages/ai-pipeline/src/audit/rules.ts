/**
 * PW-207: stage 3, the audit's deterministic rules. They run before the prose
 * review and decide on their own: a finding here fails the build whatever the
 * model says. Each finding names the generated section it sits in, when it
 * sits in one, so the writer can be asked to fix it; a finding outside
 * generated copy (the disclaimer facts, a link setting, a photo without a
 * description) can only be fixed by a person, and ends the build at once.
 */
import { checkCompliance, DONATION_HOSTS, generatedStaffOnlyChanges, type SiteSpec, type SpecIssue } from '@campaignsites/site-spec';
import { knownNumbers, NUMBER_MESSAGE, ungroundedNumbers, VOTING_MESSAGE, votingLogistics } from './grounding';

export type FindingSeverity = 'critical' | 'warning';

export interface AuditFinding {
  source: 'rule' | 'review';
  /** The rule id, or the review category. */
  rule: string;
  severity: FindingSeverity;
  path: string;
  /** The generated section's key (`slug#index`) when the writer can fix it; null when only a person can. */
  section: string | null;
  message: string;
  /** The words at fault, when there are some. */
  quote?: string;
}

export interface RulesInput {
  /** The site as a release would be built from it, or null when it does not validate. */
  spec: SiteSpec | null;
  /** Schema and composition problems from validating it. */
  schemaIssues: SpecIssue[];
  /** The draft as it was before generation, for the staff-only check; null when there was none to compare. */
  before?: SiteSpec | null;
  /** Per page slug, the generated section key of each section in order (null for a kept section). */
  origins: Record<string, Array<string | null>>;
  /** PW-416: a test site, whose renderer serves /donate itself (donations are off), so it needs no fundraising page. */
  testSite?: boolean;
  /**
   * PW-225/PW-226: what the campaign gave the writer, as text: its facts with the words they
   * came from, and its description. Staff text in the spec is added on its own. Without it
   * (the publish audit) the numbers and voting-logistics rules do not run.
   */
  sources?: Array<string | null>;
}

export const AUDIT_RULES = [
  'schema',
  'required-pages',
  'disclaimer',
  'links',
  'donate-hosts',
  'urls-in-copy',
  'pii',
  'secrets',
  'alt-text',
  'staff-only',
  'numbers',
  'voting-logistics',
] as const;
export type AuditRule = (typeof AUDIT_RULES)[number];

/** Pages every site serves without a page row (site-components LEGAL_PAGES). */
export const BUILT_IN_PAGES = ['privacy', 'accessibility'];
/** PW-416: pages a test site's renderer also serves (site-components TEST_SITE_PAGES). */
export const TEST_SITE_BUILT_IN_PAGES = ['donate'];

/** Hosts that take payments. A link to one that is not on the allow-list is a donate link the site may not carry. */
const PAYMENT_HOST = /(^|\.)(actblue|winred|anedot|paypal|stripe|gofundme|donorbox|venmo|givesendgo|givebutter|ngpvan|classy|cash)\.(com|org|app|me)$/i;

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['a payment API key', /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{10,}/],
  ['an AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['a Slack token', /\bxox[abpr]-[A-Za-z0-9-]{10,}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['a signed token', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/],
  ['an API key', /\b(api[_-]?key|secret|token|password)\s*[:=]\s*\S{8,}/i],
];

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/;
const CARD = /\b(?:\d[ -]?){13,19}\b/g;
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)\S+/i;

/** Fields that hold links, media keys and settings, not words a visitor reads. */
const NOT_PROSE = new Set(['href', 'src', 'target', 'variant', 'type', 'kind', 'id', 'countdownTo', 'formKind', 'icon', 'date', 'startsAt', 'endsAt', 'background', 'align', 'url', 'donateUrl', 'refcode']);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

interface Leaf {
  path: string;
  key: string;
  value: string;
}

/** Every string in a value, with its path and the key it sits under. */
function leaves(value: unknown, path: string, key = ''): Leaf[] {
  if (typeof value === 'string') return [{ path, key, value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`, key));
  if (isObj(value)) return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k, k));
  return [];
}

/** Every object in a value, with its path. */
function objects(value: unknown, path: string): Array<{ path: string; obj: Obj }> {
  if (Array.isArray(value)) return value.flatMap((v, i) => objects(v, `${path}[${i}]`));
  if (!isObj(value)) return [];
  return [{ path, obj: value }, ...Object.entries(value).flatMap(([k, v]) => objects(v, `${path}.${k}`))];
}

const digits = (s: string) => s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

function luhn(number: string): boolean {
  const d = number.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url.startsWith('www.') ? `https://${url}` : url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Where a button or link goes once the renderer resolves it (site-components useCtaHref). */
function resolvedHref(o: Obj, spec: SiteSpec): string | null {
  const href = typeof o.href === 'string' ? o.href : undefined;
  switch (o.target) {
    case 'donate':
      return spec.integrations.donateUrl ?? href ?? '/donate';
    case 'volunteer':
      return spec.integrations.volunteerHref ?? href ?? '/volunteer';
    case 'page':
    case 'external':
    case 'anchor':
      return href ?? null;
    default:
      return href ?? null;
  }
}

/** Maps a spec path to the generated section it is inside, if any. */
function sectionOf(path: string, spec: SiteSpec | null, origins: RulesInput['origins']): string | null {
  const m = /^pages(?:\[(\d+)\]|\.(\d+))\.sections(?:\[(\d+)\]|\.(\d+))/.exec(path);
  if (!m) return null;
  const pageIndex = Number(m[1] ?? m[2]);
  const sectionIndex = Number(m[3] ?? m[4]);
  const slug = spec?.pages[pageIndex]?.slug;
  if (slug === undefined) {
    // Without a parsed spec the page order is the assembled order: home first, then by slug.
    const slugs = Object.keys(origins).sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
    return origins[slugs[pageIndex]]?.[sectionIndex] ?? null;
  }
  return origins[slug]?.[sectionIndex] ?? null;
}

export function auditRules(input: RulesInput): AuditFinding[] {
  const { spec, origins } = input;
  const out: AuditFinding[] = [];
  const add = (rule: AuditRule, severity: FindingSeverity, path: string, message: string, opts: { quote?: string; fixable?: boolean } = {}) =>
    out.push({
      source: 'rule',
      rule,
      severity,
      path,
      section: opts.fixable === false ? null : sectionOf(path, spec, origins),
      message,
      ...(opts.quote ? { quote: opts.quote } : {}),
    });

  // schema: the site must validate before anything else can be checked.
  for (const issue of input.schemaIssues) {
    if (issue.severity === 'error') add('schema', 'critical', issue.path, issue.message);
  }
  if (!spec) return out;

  // required-pages: a home page that opens with a hero (lintComposition also says so; this names it).
  const home = spec.pages.find((p) => p.slug === '');
  if (!home) add('required-pages', 'critical', 'pages', 'The site has no home page.', { fixable: false });
  else if (home.sections[0]?.type !== 'hero') add('required-pages', 'critical', 'pages[0].sections[0]', 'The home page must open with a hero.', { fixable: false });

  // disclaimer: the facts the jurisdiction requires, and the footer line composed from them.
  for (const issue of checkCompliance(spec)) {
    add('disclaimer', issue.severity === 'error' ? 'critical' : 'warning', issue.path, issue.message, { fixable: false });
  }

  // links: every site path a button, card or menu item points to must exist.
  const slugs = new Set([...spec.pages.map((p) => p.slug), ...BUILT_IN_PAGES, ...(input.testSite ? TEST_SITE_BUILT_IN_PAGES : [])]);
  const checkPath = (href: string, path: string, fixable: boolean, what: string, target?: unknown) => {
    if (href === '#' || href === '') {
      add('links', 'critical', path, `${what} goes nowhere: it needs a link.`, { fixable });
      return;
    }
    // A web address (the schema allows only site paths and http(s) addresses).
    if (!href.startsWith('/')) return;
    const slug = href.replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '');
    if (slugs.has(slug)) return;
    // Donate and volunteer buttons fall back to /donate and /volunteer when the site has no link for them.
    if (target === 'donate' && !fixable) {
      add('links', 'critical', path, `${what} has nowhere to go: connect your fundraising page (ActBlue, WinRed or Anedot) in Integrations, then build again.`, { fixable });
    } else if (target === 'volunteer' && !fixable) {
      // PW-221: this used to be a warning, and a Volunteer button that answered 404 went live.
      add('links', 'critical', path, `${what} has nowhere to go: add a Volunteer page, or a volunteer sign-up link in Integrations, then build again.`, { fixable });
    } else {
      add('links', 'critical', path, `${what} links to ${href}, which is not a page of this site.`, { fixable });
    }
  };
  spec.chrome.header.nav.forEach((n, i) => checkPath(n.href, `chrome.header.nav[${i}].href`, false, `The menu item "${n.label}"`));
  const headerCta = spec.chrome.header.cta;
  if (headerCta) checkPath(resolvedHref(headerCta, spec) ?? '#', 'chrome.header.cta', false, 'The header button', headerCta.href ? undefined : headerCta.target);
  (spec.chrome.footer.links ?? []).forEach((l, i) => checkPath(l.href, `chrome.footer.links[${i}].href`, false, `The footer link "${l.label}"`));
  if (spec.chrome.announcement?.href) checkPath(spec.chrome.announcement.href, 'chrome.announcement.href', false, 'The announcement bar');
  spec.pages.forEach((p, pi) => {
    for (const { path, obj } of objects(p.sections, `pages[${pi}].sections`)) {
      const isCta = typeof obj.target === 'string' && typeof obj.label === 'string';
      if (!isCta && typeof obj.href !== 'string') continue;
      const href = isCta ? resolvedHref(obj, spec) : (obj.href as string);
      // A donate or volunteer button that falls back to a missing page is a settings problem, not the copy's.
      const settings = isCta && (obj.target === 'donate' || obj.target === 'volunteer') && typeof obj.href !== 'string';
      const label = typeof obj.label === 'string' ? `The "${obj.label}" button` : 'A link';
      checkPath(href ?? '#', `${path}.href`, !settings, label, settings ? obj.target : undefined);
    }
  });

  // donate-hosts: no payment link off the allow-list, anywhere.
  for (const leaf of leaves({ integrations: spec.integrations, chrome: spec.chrome, pages: spec.pages }, '')) {
    for (const m of leaf.value.matchAll(/\b(?:https?:\/\/|www\.)[^\s"'<>)]+/gi)) {
      const host = hostOf(m[0]);
      if (host && PAYMENT_HOST.test(host) && !(DONATION_HOSTS as readonly string[]).includes(host)) {
        add('donate-hosts', 'critical', leaf.path, `${m[0]} takes payments but is not an approved donation processor (${DONATION_HOSTS.join(', ')}).`, {
          quote: m[0],
        });
      }
    }
  }

  // Contact details staff entered (outside generated copy) may be repeated by the copy.
  const staffText = leaves({ site: spec.site, chrome: spec.chrome, compliance: spec.compliance ?? {} }, '').map((l) => l.value);
  spec.pages.forEach((p, pi) =>
    p.sections.forEach((s, si) => {
      if (!origins[p.slug]?.[si]) staffText.push(...leaves(s, '').map((l) => l.value));
    }),
  );
  const knownEmails = new Set(staffText.flatMap((t) => t.match(EMAIL) ?? []).map((e) => e.toLowerCase()));
  const knownPhones = new Set(staffText.flatMap((t) => t.match(PHONE) ?? []).map(digits));
  // PW-225/PW-226: what the campaign gave, for numbers and voting logistics in generated words.
  const campaignWords = input.sources ? [...input.sources, ...staffText] : null;
  const known = campaignWords ? knownNumbers(campaignWords) : null;

  spec.pages.forEach((p, pi) =>
    p.sections.forEach((s, si) => {
      const key = origins[p.slug]?.[si] ?? null;
      for (const leaf of leaves(s, `pages[${pi}].sections[${si}]`)) {
        // secrets: anywhere, generated or not.
        for (const [what, re] of SECRET_PATTERNS) {
          const m = re.exec(leaf.value);
          if (m) add('secrets', 'critical', leaf.path, `This looks like ${what}; it must never be on the site.`, { quote: m[0].slice(0, 12) + '…', fixable: !!key });
        }
        if (!key || NOT_PROSE.has(leaf.key)) continue;
        // urls-in-copy: links come from settings and buttons, never from the words.
        const url = URL_IN_TEXT.exec(leaf.value);
        if (url) add('urls-in-copy', 'critical', leaf.path, 'Copy may not contain web addresses; links come from the buttons and the site settings.', { quote: url[0] });
        // pii: no contact details or personal numbers the campaign did not give.
        for (const e of leaf.value.match(EMAIL) ?? []) {
          if (!knownEmails.has(e.toLowerCase())) add('pii', 'critical', leaf.path, 'An email address the campaign did not provide.', { quote: e });
        }
        for (const ph of leaf.value.match(PHONE) ?? []) {
          if (!knownPhones.has(digits(ph))) add('pii', 'critical', leaf.path, 'A phone number the campaign did not provide.', { quote: ph });
        }
        const ssn = SSN.exec(leaf.value);
        if (ssn) add('pii', 'critical', leaf.path, 'This looks like a Social Security number.', { quote: ssn[0] });
        for (const c of leaf.value.match(CARD) ?? []) {
          if (luhn(c)) add('pii', 'critical', leaf.path, 'This looks like a payment card number.', { quote: c.trim() });
        }
        if (campaignWords && known) {
          // numbers (PW-225): addresses, emails and phone numbers are the rules above's to judge.
          const words = leaf.value.replace(new RegExp(URL_IN_TEXT.source, 'gi'), ' ').replace(EMAIL, ' ').replace(PHONE, ' ');
          for (const n of ungroundedNumbers(words, known)) add('numbers', 'critical', leaf.path, NUMBER_MESSAGE(n.text), { quote: n.text });
          // voting-logistics (PW-226): only the campaign's own words, exactly.
          for (const v of votingLogistics(leaf.value, campaignWords)) add('voting-logistics', 'critical', leaf.path, VOTING_MESSAGE, { quote: v.sentence });
        }
      }
    }),
  );
  for (const leaf of leaves({ site: spec.site, chrome: spec.chrome, integrations: spec.integrations }, '')) {
    for (const [what, re] of SECRET_PATTERNS) {
      if (re.test(leaf.value)) add('secrets', 'critical', leaf.path, `This looks like ${what}; it must never be on the site.`, { fixable: false });
    }
  }

  // alt-text: every photo has a description. Photos come from the media library, so a person adds it there.
  spec.pages.forEach((p, pi) => {
    for (const { path, obj } of objects(p.sections, `pages[${pi}].sections`)) {
      if (typeof obj.src !== 'string' || !('alt' in obj) || obj.src.startsWith('placeholder:')) continue;
      if (typeof obj.alt !== 'string' || !obj.alt.trim()) {
        add('alt-text', 'critical', `${path}.alt`, `A photo on the ${p.title} page has no description. Add one in the media library, then build again.`, {
          fixable: false,
        });
      }
    }
  });

  // staff-only: generation must leave the fields that come from settings or people alone (PW-112).
  // Kept sections carry no ids to match by, so only generated sections are checked; a site field
  // filled from the campaign's forms (the election date) is shown as a warning for staff to confirm.
  if (input.before) {
    for (const path of generatedStaffOnlyChanges(input.before, spec)) {
      if (!path.startsWith('pages')) add('staff-only', 'warning', path, `Generation set ${path}; staff should confirm it.`, { fixable: false });
      else if (sectionOf(path, spec, origins)) add('staff-only', 'critical', path, `Generation wrote ${path}, which only staff or settings may set.`, { fixable: false });
    }
  }
  return dedupe(out);
}

function dedupe(findings: AuditFinding[]): AuditFinding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    const k = `${f.rule}|${f.path}|${f.message}|${f.quote ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export interface AuditSummary {
  ok: boolean;
  /** Per generated section, what the writer must fix (critical findings it can act on). */
  rewrite: Record<string, string[]>;
  /** Critical findings only a person can fix: the build ends at once. */
  blocking: AuditFinding[];
  critical: AuditFinding[];
  warnings: AuditFinding[];
}

export function summarizeAudit(findings: AuditFinding[]): AuditSummary {
  const critical = findings.filter((f) => f.severity === 'critical');
  const rewrite: Record<string, string[]> = {};
  for (const f of critical) {
    if (!f.section) continue;
    (rewrite[f.section] ??= []).push(`${f.quote ? `"${f.quote}": ` : ''}${f.message}`);
  }
  return {
    ok: critical.length === 0,
    rewrite,
    blocking: critical.filter((f) => !f.section),
    critical,
    warnings: findings.filter((f) => f.severity === 'warning'),
  };
}

/** One line per finding, for the build timeline and the failure message. */
export function describeFinding(f: AuditFinding): string {
  return `${f.section ? `${f.section}: ` : ''}${f.quote ? `"${f.quote}": ` : ''}${f.message}`;
}
