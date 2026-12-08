/**
 * PW-205: campaign facts, and the rules that keep them from being invented.
 *
 * The model must return, with every fact, the exact words of the source that
 * state it. Code then checks each quote against the source text and that the
 * value is what the quote says; a fact that fails is dropped and listed as
 * missing, with the reason. Facts the user typed into a form (the create
 * wizard, the intake) win over what the brief says, and a disagreement is
 * reported rather than silently resolved. One exception (PW-246): an election
 * date typed on a day no election is held is a typo, and a brief that gives a
 * date on an election weekday wins over it.
 */
import { z } from 'zod';

export const FACT_KEYS = ['candidateName', 'office', 'district', 'electionDate', 'issues', 'bio', 'committeeName'] as const;
export type FactKey = (typeof FACT_KEYS)[number];

export type FactSource = 'form' | 'brief' | 'description';

/** What the user typed into a form: trusted as theirs, preferred over the brief. */
export interface FormFacts {
  candidateName: string | null;
  office: string | null;
  district: string | null;
  /** YYYY-MM-DD. */
  electionDate: string | null;
  committeeName: string | null;
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a calendar date');

const fact = <T extends z.ZodTypeAny>(value: T) =>
  z.object({ value, source: z.enum(['form', 'brief', 'description']), quote: z.string().max(400).optional() }).nullable();

export const campaignFactsSchema = z.object({
  candidateName: fact(z.string().min(2).max(80)),
  office: fact(z.string().min(2).max(120)),
  district: fact(z.string().min(1).max(120)),
  electionDate: fact(isoDate),
  committeeName: fact(z.string().min(2).max(160)),
  bio: fact(z.string().min(20).max(1500)),
  issues: z
    .array(
      z.object({
        title: z.string().min(2).max(80),
        summary: z.string().min(10).max(400),
        source: z.enum(['brief', 'description']),
        quote: z.string().max(400),
      }),
    )
    .max(8),
});
export type CampaignFacts = z.infer<typeof campaignFactsSchema>;
export type Fact = NonNullable<CampaignFacts['candidateName']>;

/** What the model is asked for: every value nullable, every value with its quote. */
const quoted = z.object({ value: z.string().nullable(), quote: z.string().nullable() });
export const extractedFactsSchema = z.object({
  candidateName: quoted,
  office: quoted,
  district: quoted,
  electionDate: quoted,
  committeeName: quoted,
  bio: quoted,
  issues: z.array(z.object({ title: z.string(), summary: z.string(), quote: z.string() })),
});
export type ExtractedFacts = z.infer<typeof extractedFactsSchema>;

export interface Dropped {
  fact: FactKey;
  reason: string;
}
export interface Conflict {
  fact: FactKey;
  form: string;
  found: string;
  source: 'brief' | 'description';
  /** Which value the site uses: the form's, unless the form's cannot be right. */
  used: 'form' | 'found';
  why?: string;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** The day of the week of a YYYY-MM-DD date. */
export function weekdayOf(iso: string): (typeof WEEKDAYS)[number] {
  return WEEKDAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()];
}

/**
 * PW-246: elections in the United States are held on a Tuesday (federal and
 * most state and local) or a Saturday (Louisiana, Hawaii's primary, some
 * cities). A date on another day is almost certainly a typo.
 */
export function isElectionWeekday(iso: string): boolean {
  const day = weekdayOf(iso);
  return day === 'Tuesday' || day === 'Saturday';
}

/** Lowercase, one kind of quote mark and dash, single spaces: how quotes are compared. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′`]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/-\s*\n\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The source that contains the quote, or null. A quote may skip words with an
 * ellipsis; its pieces must then appear in order.
 */
export function findQuote(quote: string, sources: Partial<Record<'brief' | 'description', string>>): 'brief' | 'description' | null {
  const pieces = normalizeForMatch(quote)
    .split(/\s*(?:\.\.\.|…)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (pieces.length === 0 || pieces.join(' ').length < 3) return null;
  for (const key of ['brief', 'description'] as const) {
    const text = sources[key];
    if (!text) continue;
    const haystack = normalizeForMatch(text);
    let from = 0;
    let found = true;
    for (const piece of pieces) {
      const at = haystack.indexOf(piece, from);
      if (at < 0) {
        found = false;
        break;
      }
      from = at + piece.length;
    }
    if (found) return key;
  }
  return null;
}

function words(s: string): string[] {
  return normalizeForMatch(s).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Every word of the value starts a word of the quote ("4" matches "4th"; "senate" matches "Senate"). */
function wordsInQuote(value: string, quote: string): boolean {
  const q = words(quote);
  const v = words(value);
  return v.length > 0 && v.every((w) => q.some((qw) => qw.startsWith(w)));
}

function clean(s: string | null | undefined): string | null {
  if (typeof s !== 'string') return null;
  const t = s.replace(/\s+/g, ' ').trim();
  // Template placeholders such as "[Candidate name]" are not facts.
  if (!t || /^\[.*\]$/.test(t)) return null;
  return t;
}

const SINGLE_KEYS = ['candidateName', 'office', 'district', 'electionDate', 'committeeName', 'bio'] as const;
type SingleKey = (typeof SINGLE_KEYS)[number];

/** Is this value what its quote says? Names must appear as written; others word by word. */
function valueMatchesQuote(key: SingleKey, value: string, quote: string): string | null {
  switch (key) {
    case 'candidateName':
    case 'committeeName':
      return normalizeForMatch(quote).includes(normalizeForMatch(value)) ? null : 'the value is not in its quote';
    case 'office':
    case 'district':
      return wordsInQuote(value, quote) ? null : 'the value is not in its quote';
    case 'electionDate':
      return quote.includes(value.slice(0, 4)) ? null : 'the quote does not give that year';
    case 'bio':
      return null;
  }
}

const LIMITS: Record<SingleKey, z.ZodTypeAny> = {
  candidateName: z.string().min(2).max(80),
  office: z.string().min(2).max(120),
  district: z.string().min(1).max(120),
  electionDate: isoDate,
  committeeName: z.string().min(2).max(160),
  bio: z.string().min(20).max(1500),
};

function sameValue(key: SingleKey, a: string, b: string): boolean {
  if (key === 'electionDate') return a === b;
  const x = normalizeForMatch(a);
  const y = normalizeForMatch(b);
  return x === y || x.includes(y) || y.includes(x);
}

export interface MergedFacts {
  facts: CampaignFacts;
  missing: FactKey[];
  dropped: Dropped[];
  conflicts: Conflict[];
}

/**
 * Form facts first; then each extracted fact whose quote is in the sources and
 * whose value matches its quote. The result is checked against the schema.
 */
export function mergeFacts(
  form: FormFacts,
  extracted: ExtractedFacts | null,
  sources: Partial<Record<'brief' | 'description', string>>,
): MergedFacts {
  const dropped: Dropped[] = [];
  const conflicts: Conflict[] = [];
  const facts: CampaignFacts = {
    candidateName: null,
    office: null,
    district: null,
    electionDate: null,
    committeeName: null,
    bio: null,
    issues: [],
  };

  for (const key of SINGLE_KEYS) {
    const fromForm = key === 'bio' ? null : clean(form[key]);
    const formOk = fromForm !== null && LIMITS[key].safeParse(fromForm).success ? fromForm : null;

    let found: { value: string; quote: string; source: 'brief' | 'description' } | null = null;
    const got = extracted?.[key];
    const value = clean(got?.value);
    if (value !== null) {
      const quote = clean(got?.quote);
      const source = quote ? findQuote(quote, sources) : null;
      const mismatch = quote && source ? valueMatchesQuote(key, value, quote) : null;
      if (!quote) dropped.push({ fact: key, reason: 'no quote was given for it' });
      else if (!source) dropped.push({ fact: key, reason: 'its quote is not in the brief' });
      else if (mismatch) dropped.push({ fact: key, reason: mismatch });
      else if (!LIMITS[key].safeParse(value).success) dropped.push({ fact: key, reason: 'the value is not valid' });
      else found = { value, quote: quote.slice(0, 400), source };
    }

    if (formOk !== null && found && !sameValue(key, formOk, found.value)) {
      if (key === 'electionDate' && !isElectionWeekday(formOk) && isElectionWeekday(found.value)) {
        facts[key] = { value: found.value, source: found.source, quote: found.quote };
        conflicts.push({
          fact: key,
          form: formOk,
          found: found.value,
          source: found.source,
          used: 'found',
          why: `the form's date is a ${weekdayOf(formOk)}, when no election is held; the ${found.source}'s is a ${weekdayOf(found.value)}`,
        });
      } else {
        facts[key] = { value: formOk, source: 'form' };
        conflicts.push({ fact: key, form: formOk, found: found.value, source: found.source, used: 'form' });
      }
    } else if (formOk !== null) {
      facts[key] = { value: formOk, source: 'form' };
    } else if (found) {
      facts[key] = { value: found.value, source: found.source, quote: found.quote };
    }
  }

  for (const issue of extracted?.issues ?? []) {
    const title = clean(issue.title);
    const summary = clean(issue.summary);
    const quote = clean(issue.quote);
    const source = quote ? findQuote(quote, sources) : null;
    if (!title || !summary || !quote || !source) {
      dropped.push({ fact: 'issues', reason: `"${(title ?? 'untitled').slice(0, 60)}": its quote is not in the brief` });
      continue;
    }
    if (facts.issues.length >= 8) break;
    if (title.length > 80 || summary.length < 10 || summary.length > 400) {
      dropped.push({ fact: 'issues', reason: `"${title.slice(0, 60)}": the title or summary is out of range` });
      continue;
    }
    facts.issues.push({ title, summary, source, quote: quote.slice(0, 400) });
  }

  const checked = campaignFactsSchema.parse(facts);
  const missing = FACT_KEYS.filter((k) => (k === 'issues' ? checked.issues.length === 0 : checked[k] === null));
  return { facts: checked, missing, dropped, conflicts };
}
