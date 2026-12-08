import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';

const db = vi.hoisted(() => ({
  systemConfig: { findUnique: vi.fn() },
  lLMLog: { create: vi.fn() },
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock('@campaignsites/database', () => ({
  prisma: db,
  Prisma: {
    Decimal: class {
      constructor(private v: string) {}
      toString() {
        return this.v;
      }
    },
  },
}));

import { extractBriefText, MAX_BRIEF_CHARS, sniffBriefFormat } from '../src/ingest/brief-text';
import { findQuote, isElectionWeekday, mergeFacts, weekdayOf, type ExtractedFacts, type FormFacts } from '../src/ingest/facts';
import { ingestBrief, ingestInputHash, INGEST_INSTRUCTIONS, INGEST_VERSION } from '../src/ingest/ingest';
import { clearModelConfigCache } from '../src/models';

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'briefs', name)));
const file = (name: string, mimeType = 'application/pdf') => ({ fileName: name, mimeType, data: fixture(name) });

const NO_FORM: FormFacts = { candidateName: null, office: null, district: null, electionDate: null, committeeName: null };
const none = { value: null, quote: null };
const nothing: ExtractedFacts = {
  candidateName: none,
  office: none,
  district: none,
  electionDate: none,
  committeeName: none,
  bio: none,
  issues: [],
  endorsements: [],
  events: [],
  keyDates: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

describe('brief text', () => {
  it('reads a PDF', async () => {
    const r = await extractBriefText(file('brief.pdf'));
    expect(r).toMatchObject({ ok: true, format: 'pdf', pages: 1, truncated: false });
    if (!r.ok) throw new Error('unreachable');
    expect(r.text).toContain('Jordan Rivera is running for State Senate in District 14.');
    expect(r.text).toContain('November 3, 2026');
  });

  it('reads a Word document', async () => {
    const r = await extractBriefText(file('brief.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
    expect(r).toMatchObject({ ok: true, format: 'docx', pages: null });
    if (!r.ok) throw new Error('unreachable');
    expect(r.text).toBe(
      'Maria Chen for Ward 3 City Council\n\nMaria Chen is a nurse and small-business owner running for City Council in Ward 3.\n\nHer priorities are safer crosswalks near schools and longer library hours.',
    );
  });

  it('goes by the bytes, not the declared type or name', async () => {
    const r = await extractBriefText({ fileName: 'brief.docx', mimeType: 'application/msword', data: fixture('brief.pdf') });
    expect(r).toMatchObject({ ok: true, format: 'pdf' });
  });

  it('fails a scanned PDF with a message the user can act on', async () => {
    const r = await extractBriefText(file('scanned.pdf'));
    expect(r).toMatchObject({ ok: false, code: 'no_text' });
    if (r.ok) throw new Error('unreachable');
    expect(r.message).toContain('looks like a scan');
    expect(r.message).toContain('Word (.docx)');
  });

  it('fails a damaged PDF without a stack trace', async () => {
    const r = await extractBriefText(file('damaged.pdf'));
    expect(r).toMatchObject({ ok: false, code: 'unreadable' });
    if (r.ok) throw new Error('unreachable');
    expect(r.message).toMatch(/^damaged\.pdf could not be read as a PDF; the file may be damaged\./);
  });

  it('fails a damaged Word document', async () => {
    const bytes = fixture('brief.docx').slice(0, 300);
    const r = await extractBriefText({ fileName: 'brief.docx', mimeType: 'x', data: bytes });
    expect(r).toMatchObject({ ok: false, code: 'unreadable' });
  });

  it('turns away old Word files, images, other files and empty files with their own messages', async () => {
    const doc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const svg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0]);
    const results = await Promise.all(
      [doc, png, svg, exe, new Uint8Array()].map((data) => extractBriefText({ fileName: 'brief', mimeType: 'application/pdf', data })),
    );
    expect(results.map((r) => !r.ok && r.code)).toEqual(['unsupported_type', 'unsupported_type', 'unsupported_type', 'unsupported_type', 'empty']);
    expect(results.map((r) => !r.ok && r.message.split('.')[0])).toEqual([
      'brief is an older Word (',
      'brief is an image, not a document',
      'brief is an image, not a document',
      'brief is not a PDF or Word document',
      'The brief is empty',
    ]);
    expect(sniffBriefFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).toBe('zip');
  });

  it('cuts a very long brief and says so', async () => {
    const long = new TextEncoder().encode('Jordan Rivera for Senate. '.repeat(4000));
    const r = await extractBriefText({ fileName: 'brief.txt', mimeType: 'text/plain', data: long });
    expect(r).toMatchObject({ ok: true, format: 'text', truncated: true });
    if (!r.ok) throw new Error('unreachable');
    expect(r.text).toHaveLength(MAX_BRIEF_CHARS);
    expect(r.chars).toBeGreaterThan(MAX_BRIEF_CHARS);
  });
});

describe('facts: nothing invented', () => {
  const brief =
    'Jordan Rivera is running for State Senate in District 14. The general election is on November 3, 2026. ' +
    'Jordan taught middle school science for twelve years in Millbrook. Paid for by Friends of Jordan Rivera. ' +
    'We will fully fund public schools.';

  it('keeps facts whose quotes are in the brief, with the quote and the source', () => {
    const m = mergeFacts(
      NO_FORM,
      {
        ...nothing,
        candidateName: { value: 'Jordan Rivera', quote: 'Jordan Rivera is running for State Senate' },
        office: { value: 'State Senate', quote: 'running for State Senate in District 14' },
        district: { value: 'District 14', quote: 'running for State Senate in District 14' },
        electionDate: { value: '2026-11-03', quote: 'The general election is on November 3, 2026.' },
        committeeName: { value: 'Friends of Jordan Rivera', quote: 'Paid for by Friends of Jordan Rivera.' },
        issues: [{ title: 'Public schools', summary: 'Fully fund public schools.', quote: 'We will fully fund public schools.' }],
      },
      { brief },
    );
    expect(m.facts.candidateName).toEqual({ value: 'Jordan Rivera', source: 'brief', quote: 'Jordan Rivera is running for State Senate' });
    expect(m.facts.electionDate?.value).toBe('2026-11-03');
    expect(m.facts.issues).toHaveLength(1);
    expect(m.missing).toEqual(['bio']);
    expect(m.dropped).toEqual([]);
  });

  it('drops a fact whose quote is not in the brief, and lists it as missing', () => {
    const m = mergeFacts(
      NO_FORM,
      {
        ...nothing,
        candidateName: { value: 'Jordan Rivera', quote: 'Jordan Rivera is running for State Senate' },
        committeeName: { value: 'Rivera for Senate PAC', quote: 'Paid for by Rivera for Senate PAC' },
        bio: { value: 'Jordan Rivera is a decorated veteran and former mayor of Millbrook.', quote: 'Jordan served two tours and was mayor.' },
        issues: [{ title: 'Lower taxes', summary: 'Cut property taxes by half.', quote: 'We will cut property taxes in half.' }],
      },
      { brief },
    );
    expect(m.facts.candidateName?.value).toBe('Jordan Rivera');
    expect(m.facts.committeeName).toBeNull();
    expect(m.facts.bio).toBeNull();
    expect(m.facts.issues).toEqual([]);
    expect(m.missing).toEqual(['office', 'district', 'electionDate', 'issues', 'bio', 'committeeName']);
    expect(m.dropped).toEqual([
      { fact: 'committeeName', reason: 'its quote is not in the brief' },
      { fact: 'bio', reason: 'its quote is not in the brief' },
      { fact: 'issues', reason: '"Lower taxes": its quote is not in the brief' },
    ]);
  });

  it('drops a value that its own (real) quote does not say', () => {
    const m = mergeFacts(
      NO_FORM,
      {
        ...nothing,
        candidateName: { value: 'Jordan A. Rivera-Smith', quote: 'Jordan Rivera is running' },
        district: { value: 'District 41', quote: 'running for State Senate in District 14' },
        electionDate: { value: '2028-11-03', quote: 'The general election is on November 3, 2026.' },
      },
      { brief },
    );
    expect(m.facts.candidateName).toBeNull();
    expect(m.facts.district).toBeNull();
    expect(m.facts.electionDate).toBeNull();
    expect(m.dropped.map((d) => `${d.fact}: ${d.reason}`)).toEqual([
      'candidateName: the value is not in its quote',
      'district: the value is not in its quote',
      'electionDate: the quote does not give that year',
    ]);
  });

  it('drops facts without a quote and values that fail the schema', () => {
    const m = mergeFacts(
      NO_FORM,
      {
        ...nothing,
        candidateName: { value: 'Jordan Rivera', quote: null },
        electionDate: { value: '2026-02-30', quote: 'November 3, 2026' },
      },
      { brief },
    );
    expect(m.dropped).toEqual([
      { fact: 'candidateName', reason: 'no quote was given for it' },
      { fact: 'electionDate', reason: 'the value is not valid' },
    ]);
  });

  it('lets form facts win and reports a disagreement instead of hiding it', () => {
    const m = mergeFacts(
      { ...NO_FORM, candidateName: 'Jordan Rivera', electionDate: '2026-11-10', office: '[Office sought]' },
      {
        ...nothing,
        candidateName: { value: 'Jordan Rivera', quote: 'Jordan Rivera is running' },
        office: { value: 'State Senate', quote: 'running for State Senate' },
        electionDate: { value: '2026-11-03', quote: 'The general election is on November 3, 2026.' },
      },
      { brief },
    );
    expect(m.facts.candidateName).toEqual({ value: 'Jordan Rivera', source: 'form' });
    expect(m.facts.electionDate).toEqual({ value: '2026-11-10', source: 'form' });
    // A template placeholder is not a form fact, so the brief's value is used.
    expect(m.facts.office).toMatchObject({ value: 'State Senate', source: 'brief' });
    expect(m.conflicts).toEqual([{ fact: 'electionDate', form: '2026-11-10', found: '2026-11-03', source: 'brief', used: 'form' }]);
  });

  it('PW-246: a form date on a day no election is held loses to a brief date on a Tuesday', () => {
    const text = 'The general election is Tuesday, November 7, 2028. (Our intake form said November 5. That was a typo on the form.)';
    const m = mergeFacts(
      { ...NO_FORM, electionDate: '2028-11-05' },
      { ...nothing, electionDate: { value: '2028-11-07', quote: 'The general election is Tuesday, November 7, 2028.' } },
      { brief: text },
    );
    expect(weekdayOf('2028-11-05')).toBe('Sunday');
    expect(m.facts.electionDate).toMatchObject({ value: '2028-11-07', source: 'brief' });
    expect(m.conflicts).toEqual([
      expect.objectContaining({ fact: 'electionDate', form: '2028-11-05', found: '2028-11-07', used: 'found', why: expect.stringContaining('Sunday') }),
    ]);
    // A Saturday is an election day too (Louisiana), so a form Saturday stands.
    expect(isElectionWeekday('2027-10-09')).toBe(true);
    const sat = mergeFacts(
      { ...NO_FORM, electionDate: '2028-11-04' },
      { ...nothing, electionDate: { value: '2028-11-07', quote: 'The general election is Tuesday, November 7, 2028.' } },
      { brief: text },
    );
    expect(sat.facts.electionDate).toEqual({ value: '2028-11-04', source: 'form' });
  });

  it('matches quotes across curly quotes, dashes, line breaks and an ellipsis', () => {
    const text = 'Maria’s plan — “safer   crosswalks”\nnear schools, and longer library hours.';
    expect(findQuote(`Maria's plan - "safer crosswalks" near schools`, { brief: text })).toBe('brief');
    expect(findQuote('safer crosswalks ... library hours', { brief: text })).toBe('brief');
    expect(findQuote('library hours ... safer crosswalks', { brief: text })).toBeNull();
    expect(findQuote('a', { brief: text })).toBeNull();
    expect(findQuote('longer library hours', { description: text })).toBe('description');
  });
});

function factsModel(answer: unknown) {
  return new MockLanguageModelV4({
    modelId: 'anthropic/claude-sonnet-5.5',
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(answer) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: { total: 900, noCache: 900, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 200, text: 200, reasoning: undefined },
      },
      warnings: [],
      providerMetadata: { gateway: { cost: '0.0012', generationId: 'gen_ingest' } },
    }),
  });
}

describe('ingestBrief', () => {
  const ctx = { buildJobId: 'job_builder', organizationId: 'org_1' };

  it('reads the brief, asks the ingest model once and keeps the supported facts', async () => {
    const model = factsModel({
      ...nothing,
      candidateName: { value: 'Jordan Rivera', quote: 'Jordan Rivera is running for State Senate in District 14.' },
      office: { value: 'State Senate', quote: 'running for State Senate in District 14' },
      district: { value: 'District 14', quote: 'in District 14' },
      electionDate: { value: '2026-11-03', quote: 'The general election is on November 3, 2026.' },
      committeeName: { value: 'Friends of Jordan Rivera', quote: 'Paid for by Friends of Jordan Rivera.' },
      issues: [
        { title: 'Public schools', summary: 'Fully fund public schools.', quote: 'fully fund public schools' },
        { title: 'Border wall', summary: 'Build a wall.', quote: 'We will build the wall.' },
      ],
    });
    const out = await ingestBrief(ctx, { brief: file('brief.pdf'), form: NO_FORM, description: null }, { model });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error('unreachable');
    expect(out.result).toMatchObject({
      version: INGEST_VERSION,
      model: 'anthropic/claude-sonnet-5.5',
      logId: 'log_1',
      brief: { fileName: 'brief.pdf', format: 'pdf', pages: 1, truncated: false },
      missing: ['bio'],
    });
    expect(out.result.facts.issues.map((i) => i.title)).toEqual(['Public schools']);
    expect(out.result.dropped).toEqual([{ fact: 'issues', reason: '"Border wall": its quote is not in the brief' }]);

    expect(model.doGenerateCalls).toHaveLength(1);
    const system = model.doGenerateCalls[0].prompt.find((m) => m.role === 'system');
    expect(system && 'content' in system ? system.content : '').toContain(INGEST_INSTRUCTIONS);
    expect(db.lLMLog.create).toHaveBeenCalledTimes(1);
    expect(db.lLMLog.create.mock.calls[0][0].data).toMatchObject({ buildJobId: 'job_builder', organizationId: 'org_1', stage: 'ingest' });
  });

  it('ends without a model call when the brief cannot be read', async () => {
    const model = factsModel(nothing);
    const out = await ingestBrief(ctx, { brief: file('scanned.pdf'), form: NO_FORM, description: 'A teacher running for office.' }, { model });
    expect(out).toMatchObject({ ok: false, code: 'no_text' });
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(db.lLMLog.create).not.toHaveBeenCalled();
  });

  it('uses the form alone, with no model call, when there is nothing to read', async () => {
    const model = factsModel(nothing);
    const out = await ingestBrief(ctx, { brief: null, form: { ...NO_FORM, candidateName: 'Maria Chen' }, description: '  ' }, { model });
    expect(out.ok && out.result).toMatchObject({
      model: null,
      logId: null,
      brief: null,
      facts: { candidateName: { value: 'Maria Chen', source: 'form' } },
      missing: ['office', 'district', 'electionDate', 'issues', 'bio', 'committeeName'],
    });
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it('reads the wizard description as data when there is no brief', async () => {
    const model = factsModel({
      ...nothing,
      issues: [{ title: 'Library hours', summary: 'Keep libraries open longer.', quote: 'longer library hours' }],
    });
    const out = await ingestBrief(ctx, { brief: null, form: NO_FORM, description: 'We want longer library hours.' }, { model });
    expect(out.ok && out.result.facts.issues).toEqual([
      { title: 'Library hours', summary: 'Keep libraries open longer.', source: 'description', quote: 'longer library hours' },
    ]);
    const user = model.doGenerateCalls[0].prompt.find((m) => m.role === 'user');
    const sent = user && Array.isArray(user.content) ? user.content.map((p) => ('text' in p ? p.text : '')).join('') : '';
    expect(sent).toContain('<untrusted_data source="campaign_description">');
  });

  it('hashes the inputs so an unchanged brief and form can reuse a result', async () => {
    const src = { brief: file('brief.pdf'), form: NO_FORM, description: null };
    const a = await ingestInputHash(src);
    expect(await ingestInputHash({ ...src, brief: file('brief.pdf') })).toBe(a);
    expect(await ingestInputHash({ ...src, brief: file('brief.docx') })).not.toBe(a);
    expect(await ingestInputHash({ ...src, form: { ...NO_FORM, office: 'Mayor' } })).not.toBe(a);
    db.systemConfig.findUnique.mockResolvedValue({ key: 'ai.models', value: { ingest: { model: 'openai/gpt-6.2-sol' } } });
    clearModelConfigCache();
    expect(await ingestInputHash(src)).not.toBe(a);
  });
});
