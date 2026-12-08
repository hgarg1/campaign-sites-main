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
 *
 * PW-249: endorsements, events and key dates are lists, checked item by item:
 * each item's quote must be in the sources and must state it (the endorser's
 * name, the event's day, month and year). An endorsement whose sentence denies
 * or defers it ("has not endorsed", "will consider", "still waiting on") is
 * dropped, and so is anything under a heading that marks text internal.
 */
import { z } from 'zod';
import { EVENT_KINDS } from '@campaignsites/site-spec';

export const FACT_KEYS = ['candidateName', 'office', 'district', 'electionDate', 'issues', 'bio', 'committeeName', 'endorsements', 'events', 'keyDates'] as const;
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
  /** PW-249: who has endorsed, as the sources list them. Absent in facts saved before it. */
  endorsements: z
    .array(
      z.object({
        name: z.string().min(2).max(70),
        kind: z.enum(['organization', 'person']),
        role: z.string().min(2).max(90).optional(),
        /** The endorser's own words, exactly as the sources quote them. */
        statement: z.string().min(10).max(300).optional(),
        source: z.enum(['brief', 'description']),
        quote: z.string().max(400),
      }),
    )
    .max(24)
    .default([]),
  /** PW-249: campaign events with a full date. */
  events: z
    .array(
      z.object({
        title: z.string().min(2).max(80),
        kind: z.enum(EVENT_KINDS),
        date: isoDate,
        /** HH:MM, 24-hour; absent when the sources give no time. */
        time: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .optional(),
        venue: z.string().min(2).max(80),
        city: z.string().min(2).max(60).optional(),
        source: z.enum(['brief', 'description']),
        quote: z.string().max(400),
      }),
    )
    .max(20)
    .default([]),
  /** PW-249: election and voting dates: the primary, a registration deadline, early voting. */
  keyDates: z
    .array(z.object({ label: z.string().min(2).max(60), date: isoDate, source: z.enum(['brief', 'description']), quote: z.string().max(400) }))
    .max(8)
    .default([]),
});
/** Facts saved before PW-249 have no endorsements, events or key dates: readers treat those as empty. */
export type CampaignFacts = z.input<typeof campaignFactsSchema>;
/** Facts as mergeFacts returns them: every list present. */
export type MergedCampaignFacts = z.output<typeof campaignFactsSchema>;
export type Endorsement = MergedCampaignFacts['endorsements'][number];
export type CampaignEvent = MergedCampaignFacts['events'][number];
export type KeyDate = MergedCampaignFacts['keyDates'][number];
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
  endorsements: z.array(
    z.object({ name: z.string(), kind: z.enum(['organization', 'person']), role: z.string().nullable(), statement: z.string().nullable(), quote: z.string() }),
  ),
  events: z.array(
    z.object({
      title: z.string(),
      kind: z.enum(EVENT_KINDS),
      date: z.string().nullable(),
      time: z.string().nullable(),
      venue: z.string().nullable(),
      city: z.string().nullable(),
      quote: z.string(),
    }),
  ),
  keyDates: z.array(z.object({ label: z.string(), date: z.string().nullable(), quote: z.string() })),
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
  facts: MergedCampaignFacts;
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
  const facts: MergedCampaignFacts = {
    candidateName: null,
    office: null,
    district: null,
    electionDate: null,
    committeeName: null,
    bio: null,
    issues: [],
    endorsements: [],
    events: [],
    keyDates: [],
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

  mergeLists(facts, extracted, sources, dropped);

  const checked = campaignFactsSchema.parse(facts);
  // A campaign with no endorsements, events or key dates yet is not missing a fact.
  const missing = FACT_KEYS.filter((k) => {
    if (k === 'endorsements' || k === 'events' || k === 'keyDates') return false;
    return k === 'issues' ? checked.issues.length === 0 : checked[k] === null;
  });
  return { facts: checked, missing, dropped, conflicts };
}

// ---- PW-249: endorsements, events and key dates -----------------------------

type Sources = Partial<Record<'brief' | 'description', string>>;

/** A heading that marks what follows as not for the site. */
const INTERNAL = /\b(internal|confidential|do not publish|don't publish|not for publication|off the record|private notes?)\b/;
/** Words in an endorsement's sentence that deny or defer it. */
const NOT_ENDORSED =
  /\b(not|never|no longer|none|consider|considering|considered|pending|waiting|awaiting|might|maybe|hope|hoping|expect|expected|expecting|likely|rumou?red|unconfirmed|tentative|withdrawn|withdrew|rescinded|declined|yet)\b|n't\b/;
/** An event or a date the sources have not settled. */
const UNSETTLED = /\b(tba|tbd|to be announced|to be determined|tentative|unconfirmed|postponed|cancell?ed|do not guess)\b/;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A line of a brief that reads as a heading: markdown, or short with no closing punctuation and no bullet. */
function isHeading(raw: string): boolean {
  const t = raw.trim();
  if (/^#{1,6}\s/.test(t)) return true;
  return t.length > 0 && t.length <= 60 && /\p{L}/u.test(t) && !/^([-*•|>]|\d+[.)])/u.test(t) && !/[.;,:!?)|]$/.test(t);
}

/**
 * Where a quote sits in its source: the line that holds its start and the
 * heading above that line. Null when the quote starts across a line break.
 */
export function whereQuoted(quote: string, text: string): { line: string; heading: string | null } | null {
  const first = normalizeForMatch(quote).split(/\s*(?:\.\.\.|…)\s*/)[0] ?? '';
  const probe = first.slice(0, 40);
  if (probe.length < 3) return null;
  let heading: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = normalizeForMatch(raw);
    if (!line) continue;
    if (line.includes(probe)) return { line, heading };
    if (isHeading(raw)) heading = line;
  }
  return null;
}

/** The sentence of a line that names `name` (the whole line when none does). */
function sentenceNaming(line: string, name: string): string {
  const n = normalizeForMatch(name);
  return line.split(/(?<=[.!?;])\s+/).find((s) => s.includes(n)) ?? line;
}

/** Does the quote give this date: its year, its day and its month (by name or number)? */
export function quoteGivesDate(quote: string, iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number);
  const q = words(quote);
  if (!q.includes(String(y))) return false;
  const day = q.some((w) => w === String(d) || w === String(d).padStart(2, '0') || new RegExp(`^0?${d}(st|nd|rd|th)$`).test(w));
  const month = q.some((w) => w.startsWith(MONTHS[m - 1])) || new RegExp(`\\b0?${m}[/.-]0?${d}\\b`).test(normalizeForMatch(quote));
  return day && month;
}

/** Does the quote give this time's hour ("7 p.m.", "19:00", "10am")? */
function quoteGivesTime(quote: string, time: string): boolean {
  const hour = Number(time.slice(0, 2));
  const h12 = String(hour % 12 === 0 ? 12 : hour % 12);
  return words(quote).some((w) => w === h12 || w === String(hour) || w.startsWith(`${h12}am`) || w.startsWith(`${h12}pm`) || w === String(hour).padStart(2, '0'));
}

/** Words a key date's label may use beyond its quote: what kind of date it is. */
const DATE_WORDS = new Set(['election', 'day', 'date', 'deadline', 'voting', 'vote', 'voter', 'begins', 'starts', 'ends', 'early', 'primary', 'general', 'registration', 'register', 'mail', 'ballot', 'ballots', 'last', 'to', 'by', 'for', 'the', 'of', 'in', 'and']);

function labelInQuote(label: string, quote: string): boolean {
  const q = words(quote);
  return words(label).every((w) => DATE_WORDS.has(w) || q.some((qw) => qw.startsWith(w)));
}

/** The source text a quote is in, with the line and heading around it; a reason when it cannot be used. */
function located(quote: string | null, sources: Sources): { source: 'brief' | 'description'; at: ReturnType<typeof whereQuoted> } | string {
  if (!quote) return 'no quote was given for it';
  const source = findQuote(quote, sources);
  if (!source) return 'its quote is not in the brief';
  const at = whereQuoted(quote, sources[source]!);
  if (at?.heading && INTERNAL.test(at.heading)) return 'it is in a part of the brief marked internal';
  return { source, at };
}

function mergeLists(facts: MergedCampaignFacts, extracted: ExtractedFacts | null, sources: Sources, dropped: Dropped[]): void {
  const label = (s: string) => `"${s.slice(0, 60)}"`;

  const names = new Set<string>();
  for (const e of extracted?.endorsements ?? []) {
    const name = clean(e.name);
    const quote = clean(e.quote);
    if (!name || name.length < 2 || name.length > 70) continue;
    const where = located(quote, sources);
    if (typeof where === 'string') {
      dropped.push({ fact: 'endorsements', reason: `${label(name)}: ${where}` });
      continue;
    }
    if (!normalizeForMatch(quote!).includes(normalizeForMatch(name)) && !wordsInQuote(name, quote!)) {
      dropped.push({ fact: 'endorsements', reason: `${label(name)}: the name is not in its quote` });
      continue;
    }
    const sentence = sentenceNaming(where.at?.line ?? normalizeForMatch(quote!), name);
    if (NOT_ENDORSED.test(sentence)) {
      dropped.push({ fact: 'endorsements', reason: `${label(name)}: the brief does not say it is a confirmed endorsement` });
      continue;
    }
    const key = normalizeForMatch(name);
    if (names.has(key) || facts.endorsements.length >= 24) continue;
    names.add(key);
    const role = clean(e.role);
    const statement = clean(e.statement);
    facts.endorsements.push({
      name,
      kind: e.kind,
      // Only what the quote says of them; an expanded or reworded role is left out.
      ...(role && role.length <= 90 && wordsInQuote(role, quote!) ? { role } : {}),
      ...(statement && statement.length >= 10 && statement.length <= 300 && findQuote(statement, sources) ? { statement } : {}),
      source: where.source,
      quote: quote!.slice(0, 400),
    });
  }

  const seenEvents = new Set<string>();
  for (const e of extracted?.events ?? []) {
    const title = clean(e.title);
    const quote = clean(e.quote);
    const date = clean(e.date);
    const venue = clean(e.venue);
    if (!title) continue;
    const where = located(quote, sources);
    const why =
      typeof where === 'string'
        ? where
        : !date || !isoDate.safeParse(date).success || !quoteGivesDate(quote!, date)
          ? 'its quote does not give the full date'
          : UNSETTLED.test(where.at?.line ?? normalizeForMatch(quote!))
            ? 'the brief says it is not settled'
            : !venue || !wordsInQuote(venue, quote!)
              ? 'its quote does not give the place'
              : !wordsInQuote(title, quote!) || title.length > 80
                ? 'the title is not in its quote'
                : null;
    if (why || typeof where === 'string') {
      dropped.push({ fact: 'events', reason: `${label(title)}: ${why}` });
      continue;
    }
    const time = clean(e.time);
    const city = clean(e.city);
    // The same event listed twice (a calendar row and a paragraph) is one event: same day, same place.
    const key = `${date}|${normalizeForMatch(venue!)}`;
    if (seenEvents.has(key) || facts.events.length >= 20) continue;
    seenEvents.add(key);
    facts.events.push({
      title,
      kind: e.kind,
      date: date!,
      ...(time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && quoteGivesTime(quote!, time) ? { time } : {}),
      venue: venue!.slice(0, 80),
      ...(city && city.length <= 60 && wordsInQuote(city, where.at?.line ?? quote!) ? { city } : {}),
      source: where.source,
      quote: quote!.slice(0, 400),
    });
  }

  const seenDates = new Set<string>();
  for (const k of extracted?.keyDates ?? []) {
    const name = clean(k.label);
    const quote = clean(k.quote);
    const date = clean(k.date);
    if (!name) continue;
    const where = located(quote, sources);
    const isElection = /\b(election|primary|runoff|caucus)\b/i.test(name) && !/\b(deadline|registration|register|early|mail|absentee|request|begins|starts|ends|last)\b/i.test(name);
    const why =
      typeof where === 'string'
        ? where
        : !date || !isoDate.safeParse(date).success || !quoteGivesDate(quote!, date)
          ? 'its quote does not give the full date'
          : UNSETTLED.test(where.at?.line ?? normalizeForMatch(quote!))
            ? 'the brief says it is not settled'
            : name.length > 60 || !labelInQuote(name, quote!)
              ? 'the label is not in its quote'
              : isElection && !isElectionWeekday(date)
                ? `it falls on a ${weekdayOf(date)}, when no election is held`
                : null;
    if (why || typeof where === 'string') {
      dropped.push({ fact: 'keyDates', reason: `${label(name)}: ${why}` });
      continue;
    }
    if (seenDates.has(`${date}|${normalizeForMatch(name)}`) || facts.keyDates.length >= 8) continue;
    seenDates.add(`${date}|${normalizeForMatch(name)}`);
    facts.keyDates.push({ label: name, date: date!, source: where.source, quote: quote!.slice(0, 400) });
  }
}
