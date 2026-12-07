/**
 * PW-223: the audit's warnings from a run, as the owner reads them.
 *
 * The audit (AUDITOR_1) saves each round's findings on its BuildJob row as
 * `output.rounds[n]`, rules and review apart. Critical findings stop the
 * build and are shown as its error; warnings let it go on, so before this
 * nobody saw them. These are the last round's warnings, each with where it is.
 */

export interface AuditWarning {
  /** Where on the site, in words: "Compliance settings", "Home page", … */
  where: string;
  message: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

const AREAS: Array<[RegExp, string]> = [
  [/^compliance\b/, 'Compliance settings'],
  [/^integrations\b/, 'Integrations'],
  [/^chrome\.header\b/, 'Header'],
  [/^chrome\.footer\b/, 'Footer'],
  [/^chrome\.announcement\b/, 'Announcement bar'],
  [/^site\b/, 'Site details'],
  [/^theme\b/, 'Design'],
];

/** "electionDate" → "the election date". */
const field = (path: string) => `the ${path.split('.').pop()!.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`;

/** A page as the site lists it: its slug ('' for home) and title. */
export interface PageName {
  slug: string;
  title: string;
}

function place(f: Obj, pages: PageName[]): string {
  const section = typeof f.section === 'string' ? f.section : null;
  const at = section?.lastIndexOf('#') ?? -1;
  if (section && at > 0) {
    // Section keys are `${slug || 'home'}#${index}` (ai-pipeline sectionKey).
    const key = section.slice(0, at);
    const index = Number(section.slice(at + 1));
    const page = pages.find((p) => (p.slug || 'home') === key);
    const title = page?.title ?? (key === 'home' ? 'Home' : key);
    return `${title} page${Number.isInteger(index) ? `, section ${index + 1}` : ''}`;
  }
  const path = typeof f.path === 'string' ? f.path : '';
  return AREAS.find(([re]) => re.test(path))?.[1] ?? 'The site';
}

function message(f: Obj): string {
  const text = typeof f.message === 'string' ? f.message.trim() : '';
  // Staff-only warnings name a spec path; say what was set instead.
  if (f.rule === 'staff-only' && typeof f.path === 'string') {
    return `The build filled in ${field(f.path)} from your campaign details. Check that it is right.`;
  }
  const quote = typeof f.quote === 'string' && f.quote.trim() ? `"${f.quote.trim()}": ` : '';
  return `${quote}${text}`;
}

/** The last audit round's warnings, without repeats. `output` is the AUDITOR_1 row's output. */
export function auditWarnings(output: unknown, pages: PageName[] = []): AuditWarning[] {
  const rounds = obj(output).rounds;
  if (!Array.isArray(rounds) || rounds.length === 0) return [];
  const last = obj(rounds[rounds.length - 1]);
  const findings = [...(Array.isArray(last.rules) ? last.rules : []), ...(Array.isArray(last.review) ? last.review : [])].map(obj);
  const seen = new Set<string>();
  const out: AuditWarning[] = [];
  for (const f of findings) {
    if (f.severity !== 'warning') continue;
    const w = { where: place(f, pages), message: message(f) };
    if (!w.message) continue;
    const key = `${w.where}|${w.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out;
}
