/**
 * PW-225 and PW-226: what generated copy may say only when the campaign said it.
 *
 * - Numbers (PW-225). Every number in generated words (a count, amount,
 *   percentage, year, day of the month) must appear in what the campaign gave:
 *   its facts and the words they came from, its description, what staff
 *   entered. A wrong statistic is the most damaging thing a writer can invent,
 *   and checking it needs no judgement, so code decides it, not the reviewer.
 * - Voting logistics (PW-226). Copy that tells people how, when or where to
 *   register or vote (deadlines, polling places, ballots by mail, ID) must be
 *   the campaign's own words, exactly. Wrong voting information can keep
 *   someone from voting.
 *
 * Both are checked against the campaign's materials as the writer saw them,
 * not the whole brief: a long brief holds so many numbers that an invented
 * one would usually match something in it.
 */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SPELLED = new RegExp(
  `\\b(?:(${Object.keys(TENS).join('|')})(?:[\\s-](${Object.keys(UNITS).filter((w) => UNITS[w] > 0 && UNITS[w] < 10).join('|')}))?|(${Object.keys(UNITS).join('|')}))\\b`,
  'gi',
);
const DIGITS = /\d[\d,]*(?:\.\d+)?/g;

/** "2,214" → "2214", "1.50" → "1.5", "04298" → "4298". */
const canonical = (n: number) => String(n);

export interface NumberToken {
  /** The words as written ("61", "sixty-one"). */
  text: string;
  value: string;
  /** Spelled out rather than in digits. */
  spelled: boolean;
}

/** Every number in a text, in digits or spelled out (up to ninety-nine). */
export function numbersIn(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(DIGITS)) {
    const raw = m[0].replace(/[,.]+$/, '');
    const n = Number(raw.replace(/,/g, ''));
    if (raw && Number.isFinite(n)) out.push({ text: raw, value: canonical(n), spelled: false });
  }
  for (const m of text.matchAll(SPELLED)) {
    const n = m[1] ? TENS[m[1].toLowerCase()] + (m[2] ? UNITS[m[2].toLowerCase()] : 0) : UNITS[m[3].toLowerCase()];
    out.push({ text: m[0], value: canonical(n), spelled: true });
  }
  return out;
}

/** The numbers a set of source texts gives, as canonical values. */
export function knownNumbers(sources: Array<string | null | undefined>): Set<string> {
  const known = new Set<string>();
  for (const s of sources) if (s) for (const t of numbersIn(s)) known.add(t.value);
  return known;
}

/**
 * The numbers in generated words that no source gives. Spelled-out numbers
 * below ten ("one community", "three ways to help") are ordinary language and
 * are not checked; digits always are.
 */
export function ungroundedNumbers(text: string, known: Set<string>): NumberToken[] {
  const seen = new Set<string>();
  return numbersIn(text).filter((t) => {
    if (t.spelled && Number(t.value) < 10) return false;
    if (known.has(t.value) || seen.has(t.text)) return false;
    seen.add(t.text);
    return true;
  });
}

/** Phrases that tell people how, when or where to register or vote. */
const VOTING_LOGISTICS =
  /\b(register(?:ed|ing)? to vote|voter registration|registration deadline|same[- ]day registration|register at the polls|polling (?:place|location|station|site)s?|polls? (?:are |will be )?(?:open|close)s?|precincts?|early voting|absentee|mail[- ]in ballots?|mail ballots?|ballots? by mail|vote by mail|drop[- ]?box(?:es)?|ballot drop|(?:photo|voter) id\b|proof of (?:identity|residency|address)|identification to vote|deadline to (?:register|vote|request)|eligible to vote)/i;

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/**
 * Sentences of a text, roughly: enough to quote the one at fault. A sentence
 * ends before a capital, so "7:00 a.m. to 9:00 p.m." stays one sentence.
 */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=["“‘']?[A-Z0-9])/).map((s) => s.trim()).filter(Boolean);
}

/** Whether a sentence appears in the sources whole: not just its start ("Polls open at 7" in "…at 7:30"). */
function saidWhole(sentence: string, haystack: string): boolean {
  if (!sentence) return false;
  for (let at = haystack.indexOf(sentence); at !== -1; at = haystack.indexOf(sentence, at + 1)) {
    const before = haystack[at - 1];
    const after = haystack[at + sentence.length];
    if ((before === undefined || !/[\w:]/.test(before)) && (after === undefined || !/[\w:]/.test(after))) return true;
  }
  return false;
}

/**
 * Sentences in generated words that give voting logistics the sources do not
 * give word for word. Each comes with the phrase that marked it.
 */
export function votingLogistics(text: string, sources: Array<string | null | undefined>): Array<{ sentence: string; phrase: string }> {
  const haystack = norm(sources.filter(Boolean).join('\n'));
  const out: Array<{ sentence: string; phrase: string }> = [];
  for (const sentence of sentences(text)) {
    const m = VOTING_LOGISTICS.exec(sentence);
    if (!m) continue;
    const bare = norm(sentence).replace(/[.!?]+$/, '');
    if (saidWhole(bare, haystack)) continue;
    out.push({ sentence, phrase: m[0] });
  }
  return out;
}

export const NUMBER_MESSAGE = (n: string) =>
  `"${n}" is a number the campaign did not give. Use only the numbers in the campaign's facts, as they are written there, or leave it out.`;
export const VOTING_MESSAGE =
  'Copy may not tell people how, when or where to register or vote unless the campaign\'s own words say exactly that. Leave it out; the campaign can add details confirmed by the election office in a section it writes itself.';
