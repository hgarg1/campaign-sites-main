/**
 * PW-215: the editor's per-section AI actions ("tighten", "more urgent",
 * "regenerate", "translate").
 *
 * Each runs one section through a single-section step, the same way the
 * build writes copy (PW-206): the model gets the section's rewritable text
 * (site-spec `aiTextSlots`) as quoted data and answers with new text for each
 * slot, nothing else. Code puts the words back, and the result is checked
 * against the section schema and the variant's limits; an answer that does
 * not fit goes back with what was wrong, up to MAX_ATTEMPTS writer calls.
 *
 * A section that fits is then audited like generated copy (PW-207): the
 * deterministic copy rules (no web addresses, contact details or secrets in
 * the words) and the prose review by another model family, judged against the
 * campaign's facts and the section's own words before the edit. A critical
 * finding goes back to the writer within the same attempts.
 *
 * Staff-only content never reaches the model: sections staff write, staff
 * cards in layouts, facts, figures, quotes and settings are not slots.
 * Every call is logged and charged through the gateway (callModel).
 */
import { z } from 'zod';
import {
  aiActionBlocked,
  aiTextSlots,
  LOCALE_NAMES,
  pageSection,
  withSlotTexts,
  type AiTextSlot,
  type PageSection,
  type SectionAiAction,
  type TranslateLocale,
} from '@campaignsites/site-spec';
import { callModel, type CallContext, type CallOptions } from '../gateway';
import { COPY_INSTRUCTIONS, MAX_ATTEMPTS, sectionProblems } from '../generate/copy';
import { reviewProse } from '../audit/review';
import { describeFinding, type AuditFinding } from '../audit/rules';
import { knownNumbers, NUMBER_MESSAGE, ungroundedNumbers, VOTING_MESSAGE, votingLogistics } from '../audit/grounding';

export interface SectionActionInput {
  section: PageSection;
  action: SectionAiAction;
  /** For translate: the language to translate into. */
  locale?: TranslateLocale;
  page: { slug: string; title: string };
  /** The campaign's facts as text (art-direction `factsText`), or what the site settings hold. */
  factsText: string;
  /** The campaign's own description from the wizard: untrusted, like the brief. */
  description: string | null;
}

export type SectionActionResult =
  | {
      ok: true;
      section: PageSection;
      /** Content paths whose words changed. */
      changed: string[];
      /** Audit warnings for staff to look at; nothing critical is left. */
      warnings: AuditFinding[];
      attempts: number;
      logIds: string[];
    }
  | { ok: false; error: string; attempts: number; logIds: string[]; findings?: AuditFinding[] };

export interface SectionActionOptions {
  /** Tests only: the writer's and the reviewer's models. */
  write?: CallOptions;
  review?: CallOptions;
}

const ACTION_TASKS: Record<SectionAiAction, (locale: TranslateLocale | undefined) => string> = {
  tighten: () =>
    'Tighten this copy: cut filler and repetition and make each text shorter and sharper, keeping its meaning, every fact and its language. No text may be longer than it is now.',
  urgent: () =>
    'Make this copy more urgent: give readers a clear reason to act now, with stronger verbs and a direct ask. Keep every fact and the language. Do not invent deadlines, dates, numbers or consequences that the facts do not give.',
  regenerate: () =>
    'Write this copy afresh from the campaign facts: new wording for every text, different from the current version, in the same language. Texts in square brackets are template slots to fill: their words say what belongs there.',
  translate: (locale) =>
    `Translate this copy into ${LOCALE_NAMES[locale ?? 'es-US']} as spoken in the United States: natural, plain campaign language, not word for word. Keep names of people, places and organizations as they are.`,
};

/** URLs, emails and phone numbers may not appear in copy (they come from settings and buttons). */
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|org|net|gov|us|io|co)\b(?:\/\S*)?/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const digits = (s: string) => s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

/**
 * The deterministic copy rules for one section: what the new words may not contain that the old
 * ones did not. PW-225/PW-226: nor a number, or voting logistics, that neither the old words nor
 * the campaign's facts and description give.
 */
export function copyRuleProblems(slots: AiTextSlot[], texts: string[], campaign: Array<string | null> = []): string[] {
  const before = slots.map((s) => s.text).join('\n');
  const sources = [before, ...campaign];
  const known = knownNumbers(sources);
  const knownEmails = new Set((before.match(EMAIL) ?? []).map((e) => e.toLowerCase()));
  const knownPhones = new Set((before.match(PHONE) ?? []).map(digits));
  const out: string[] = [];
  texts.forEach((t, i) => {
    const where = slots[i].path;
    const url = URL_IN_TEXT.exec(t);
    if (url && !before.includes(url[0])) out.push(`${where}: remove the web address "${url[0]}"; links come from the buttons and settings.`);
    for (const e of t.match(EMAIL) ?? []) if (!knownEmails.has(e.toLowerCase())) out.push(`${where}: remove the email address ${e}; the campaign did not give it.`);
    for (const p of t.match(PHONE) ?? []) if (!knownPhones.has(digits(p))) out.push(`${where}: remove the phone number ${p}; the campaign did not give it.`);
    const words = t.replace(new RegExp(URL_IN_TEXT.source, 'gi'), ' ').replace(EMAIL, ' ').replace(PHONE, ' ');
    for (const n of ungroundedNumbers(words, known)) out.push(`${where}: ${NUMBER_MESSAGE(n.text)}`);
    for (const v of votingLogistics(t, sources)) out.push(`${where}: "${v.sentence}": ${VOTING_MESSAGE}`);
  });
  return out;
}

const answerShape = z.object({ texts: z.array(z.string()) });

export async function runSectionAction(
  ctx: Omit<CallContext, 'task'>,
  input: SectionActionInput,
  opts: SectionActionOptions = {},
): Promise<SectionActionResult> {
  const { section, action } = input;
  const logIds: string[] = [];
  const blocked = aiActionBlocked(section, action);
  if (blocked) return { ok: false, error: blocked, attempts: 0, logIds };
  const slots = aiTextSlots(section, { alt: action === 'translate', placeholders: action === 'regenerate' });

  const where = `the ${section.type} section (${section.variant}) on the ${input.page.slug === '' ? 'home' : input.page.title} page`;
  const slotLines = slots.map(
    (s, i) => `${i + 1}. ${s.path}${s.alt ? ' (an image description for screen readers)' : ''}: at most ${action === 'tighten' ? Math.min(s.max, s.text.length) : s.max} characters${s.multiline ? '' : ', one line'}`,
  );
  const data: Record<string, string> = {
    campaign_facts: input.factsText || '(none given)',
    current_copy: JSON.stringify(slots.map((s) => s.text), null, 1),
  };
  if (input.description) data.campaign_description = input.description;

  const existing = new Set(sectionProblems(section));
  let feedback: string[] = [];
  let lastError = 'no answer';
  let lastFindings: AuditFinding[] | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const task = [
      `Section: ${where}.`,
      ACTION_TASKS[action](input.locale),
      '',
      `current_copy holds the section's ${slots.length} texts in order. Answer with exactly ${slots.length} texts in "texts", one per slot, in the same order:`,
      ...slotLines,
      ...(feedback.length ? ['', 'Your previous version had these problems. Fix every one:', ...feedback.map((f) => `- ${f}`)] : []),
    ].join('\n');

    let texts: string[] | undefined;
    try {
      const call = await callModel({ ...ctx, task: 'edit' }, { instructions: COPY_INSTRUCTIONS, task, data, schema: answerShape }, opts.write);
      logIds.push(call.logId);
      texts = call.output?.texts.map((t) => t.trim());
    } catch (error) {
      const name = (error as { name?: string } | null)?.name ?? '';
      if (!/NoObjectGenerated|TypeValidation|JSONParse/.test(name)) throw error;
      feedback = ['The answer was not valid JSON in the requested shape.'];
      lastError = 'the answer did not fit the requested shape';
      continue;
    }
    if (!texts || texts.length !== slots.length) {
      feedback = [`Answer with exactly ${slots.length} texts (got ${texts?.length ?? 0}).`];
      lastError = feedback[0];
      continue;
    }

    const candidate = { ...section, content: withSlotTexts(section.content, slots, texts) };
    // Only problems the edit brought: template text staff have yet to replace elsewhere stays theirs.
    const problems = [...sectionProblems(candidate).filter((p) => !existing.has(p)), ...copyRuleProblems(slots, texts, [input.factsText, input.description])];
    if (action === 'tighten') {
      texts.forEach((t, i) => {
        if (t.length > slots[i].text.length) problems.push(`${slots[i].path}: tightened text is longer than the original (${t.length} > ${slots[i].text.length} characters).`);
      });
    }
    if (problems.length) {
      feedback = problems;
      lastError = problems.slice(0, 3).join('; ');
      continue;
    }

    const changed = slots.filter((s, i) => s.text !== texts![i]).map((s) => s.path);
    if (changed.length === 0) {
      return { ok: true, section: pageSection.parse(candidate), changed, warnings: [], attempts: attempt, logIds };
    }

    // The audit: the words the edit changed, against the facts and the section's own words before it.
    const before = slots.map((s) => `${s.path}: ${s.text}`).join('\n');
    const review = await reviewProse(
      ctx,
      {
        sections: [{ key: 'section', page: input.page.slug, type: section.type, text: Object.fromEntries(changed.map((p) => [p, texts![slots.findIndex((s) => s.path === p)]])) }],
        factsText: [input.factsText, '', "The section's words before this edit, written or approved by the campaign (anything they state is supported):", before].join('\n'),
        description: input.description,
      },
      opts.review,
    );
    if (review.logId) logIds.push(review.logId);
    const critical = review.findings.filter((f) => f.severity === 'critical');
    if (critical.length) {
      feedback = critical.map(describeFinding);
      lastFindings = critical;
      lastError = `the review found: ${feedback.slice(0, 2).join('; ')}`;
      continue;
    }
    return {
      ok: true,
      section: pageSection.parse(candidate),
      changed,
      warnings: review.findings.filter((f) => f.severity === 'warning'),
      attempts: attempt,
      logIds,
    };
  }
  return {
    ok: false,
    error: `The AI could not ${action === 'urgent' ? 'make this section more urgent' : `${action} this section`} within its limits after ${MAX_ATTEMPTS} tries: ${lastError}`,
    attempts: MAX_ATTEMPTS,
    logIds,
    ...(lastFindings ? { findings: lastFindings } : {}),
  };
}
