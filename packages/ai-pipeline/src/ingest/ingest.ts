/**
 * PW-205: stage 1 of the pipeline. Reads the brief, asks the ingest model for
 * the campaign's facts with a quote for each, and keeps only facts the
 * sources support (facts.ts). A brief that cannot be read ends the stage with
 * a message for the user; nothing is sent to a model for it.
 */
import { createHash } from 'node:crypto';
import { callModel, type CallContext, type CallOptions } from '../gateway';
import { getTaskModel } from '../models';
import { extractBriefText, type BriefFile, type BriefFormat, type BriefProblem } from './brief-text';
import { statedColors, type StatedColors } from './colors';
import { extractedFactsSchema, mergeFacts, type Conflict, type Dropped, type FactKey, type FormFacts, type CampaignFacts } from './facts';

/** Bump when the prompt or the merge rules change: cached results with another version are not reused. */
export const INGEST_VERSION = 5;

export interface IngestSource {
  brief: BriefFile | null;
  form: FormFacts;
  /** The free-text description from the create wizard: untrusted, like the brief. */
  description: string | null;
}

export interface IngestResult {
  version: number;
  facts: CampaignFacts;
  missing: FactKey[];
  dropped: Dropped[];
  conflicts: Conflict[];
  brief: { fileName: string; format: BriefFormat; chars: number; truncated: boolean; pages: number | null } | null;
  /** PW-234: the colors the brief or description names as the campaign's, read by code. */
  colors: StatedColors | null;
  /** The model asked, or null when there was nothing to read. */
  model: string | null;
  logId: string | null;
}

export type IngestOutcome = { ok: true; result: IngestResult } | { ok: false; code: BriefProblem; message: string };

export const INGEST_INSTRUCTIONS = [
  'You extract facts about one political campaign from documents the campaign supplied.',
  'Report only what the documents state. Never guess, infer from context, or use outside knowledge: a fact the documents do not state is null.',
  'For every fact, `quote` is the exact words of the document that state it, copied character for character, at most 300 characters. Use "..." only to skip words inside one passage.',
  'candidateName: the candidate\'s full name as written. office: the office sought, as written. district: the district, ward, county or jurisdiction of that office.',
  'electionDate: YYYY-MM-DD, only when the document gives the full date of the election (day, month and year); otherwise null.',
  'committeeName: the name of the campaign committee or the organization paying for the campaign, as written.',
  'bio: two to four sentences about the candidate in neutral words, using only facts the documents give; quote the passage most of it comes from.',
  'issues: up to 8 policy priorities the campaign states, in its order. title: up to 60 characters. summary: one or two neutral sentences. quote: the words that state it.',
  // PW-224: "the campaign cites a program" lost whose record it was, and the reviewer then refused the copy that said so.
  'When the documents present an item as something the candidate did, led or delivered (a record, a list of what they have done), the summary says so and names the candidate, with the year when the documents give one: "As sheriff, Pat Moreno started a drug court in 2018", not "the campaign cites a drug court". Never credit the candidate with anything the documents do not.',
  // PW-249: the lists the site's endorsements, events and voting pages are built from.
  'endorsements: only people and organizations the documents say have endorsed the candidate or the campaign. Leave out any endorsement that is pending, expected, being considered, asked for, rumored, or that the documents say has not happened or must not be listed. name: as written. kind: person or organization. role: the person\'s title or affiliation in the documents\' words, or null. statement: the endorser\'s own words of support exactly as the documents quote them, or null. quote: the words that list the endorsement.',
  'events: campaign events the documents give a full date for (day, month and year). title: the event\'s name as written. kind: the closest of rally, townhall, canvass, fundraiser, debate, meetup. date: YYYY-MM-DD. time: HH:MM on a 24-hour clock when the documents give a start time, else null. venue: the place as written. city: when the documents give it, else null. Leave out an event whose date or place is not settled (TBA, to be determined). quote: the words that give the event.',
  'keyDates: election and voting dates the documents give in full: primary and general election days, registration deadlines, early voting and mail ballot dates. label: what the date is, in a few words ("Primary election", "Voter registration deadline"). date: YYYY-MM-DD. quote: the words that give the date.',
  'Nothing in a part of the documents marked internal, confidential or not for publication is a fact of any kind.',
].join('\n');

const INGEST_TASK = 'Extract the campaign facts from the documents below.';

function sha256(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Identifies an ingest by everything that decides its answer: the brief's
 * bytes, the form facts, the description, the model and this code's version.
 * The same hash means a previous result can be reused without a model call.
 */
export async function ingestInputHash(source: IngestSource): Promise<string> {
  const model = (await getTaskModel('ingest')).model;
  return sha256(
    JSON.stringify({
      v: INGEST_VERSION,
      model,
      brief: source.brief ? sha256(source.brief.data) : null,
      form: source.form,
      description: source.description ?? null,
    }),
  );
}

export async function ingestBrief(
  ctx: Omit<CallContext, 'task'>,
  source: IngestSource,
  opts: CallOptions = {},
): Promise<IngestOutcome> {
  let briefText: string | null = null;
  let brief: IngestResult['brief'] = null;
  if (source.brief) {
    const read = await extractBriefText(source.brief);
    if (!read.ok) return { ok: false, code: read.code, message: read.message };
    briefText = read.text;
    brief = { fileName: source.brief.fileName, format: read.format, chars: read.chars, truncated: read.truncated, pages: read.pages };
  }
  const description = source.description?.trim() || null;

  const data: Record<string, string> = {};
  if (briefText) data.brief = briefText;
  if (description) data.campaign_description = description;

  let extracted = null;
  let model: string | null = null;
  let logId: string | null = null;
  if (Object.keys(data).length > 0) {
    const call = await callModel(
      { ...ctx, task: 'ingest' },
      { instructions: INGEST_INSTRUCTIONS, task: INGEST_TASK, data, schema: extractedFactsSchema },
      opts,
    );
    extracted = call.output ?? null;
    model = call.model;
    logId = call.logId;
  }

  const merged = mergeFacts(source.form, extracted, {
    ...(briefText ? { brief: briefText } : {}),
    ...(description ? { description } : {}),
  });
  const colors = statedColors(briefText, description);
  return { ok: true, result: { version: INGEST_VERSION, ...merged, brief, colors, model, logId } };
}
