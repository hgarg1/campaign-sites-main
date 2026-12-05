import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  website: { findUnique: vi.fn() },
  getStartedIntake: { findFirst: vi.fn() },
  storedFile: { findFirst: vi.fn() },
}));
vi.mock('@campaignsites/database', () => ({ prisma: db }));

import { loadIngestSource } from '../src/ingest-source';

const SITE = {
  organizationId: 'org_1',
  electionDate: null,
  campaignInfo: { templateKey: 'local', organization: 'Friends of Jordan', stateDistrict: 'District 14', description: ' A teacher. ' },
  siteDraft: { site: { name: 'Jordan for Senate', candidateName: 'Jordan Rivera', office: '[Office sought]' } },
};
const INTAKE = { id: 'intake_1', officeSought: 'State Senate', electionDate: '2026-11-03', campaignBriefFilePath: 'stored-file:file_1' };
const FILE = { id: 'file_1', fileName: 'brief.pdf', mimeType: 'application/pdf', sha256: 'abc', data: Buffer.from('%PDF-1.4') };

beforeEach(() => {
  vi.clearAllMocks();
  db.website.findUnique.mockResolvedValue(SITE);
  db.getStartedIntake.findFirst.mockResolvedValue(INTAKE);
  db.storedFile.findFirst.mockResolvedValue(FILE);
});

describe('loadIngestSource', () => {
  it("reads the org's latest intake brief and the form facts, skipping template placeholders", async () => {
    const r = await loadIngestSource('site_1');
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r.source.form).toEqual({
      candidateName: 'Jordan Rivera',
      office: 'State Senate',
      district: 'District 14',
      electionDate: '2026-11-03',
      committeeName: 'Friends of Jordan',
    });
    expect(r.source.description).toBe('A teacher.');
    expect(r.source.brief).toMatchObject({ fileName: 'brief.pdf', mimeType: 'application/pdf' });
    expect(Buffer.from(r.source.brief!.data).toString()).toBe('%PDF-1.4');
    expect(r.source.briefRef).toEqual({ intakeId: 'intake_1', storedFileId: 'file_1', sha256: 'abc' });
    expect(db.getStartedIntake.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org_1' } }));
  });

  it('only ever reads an intake of the same org, and only its brief file', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, campaignInfo: { ...SITE.campaignInfo, briefIntakeId: 'intake_other_org' } });
    db.getStartedIntake.findFirst.mockResolvedValue(null);
    const r = await loadIngestSource('site_1');
    expect(db.getStartedIntake.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org_1', id: 'intake_other_org' } }),
    );
    expect(r.ok && r.source.brief).toBeNull();
    expect(db.storedFile.findFirst).not.toHaveBeenCalled();

    db.getStartedIntake.findFirst.mockResolvedValue(INTAKE);
    await loadIngestSource('site_1');
    expect(db.storedFile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'file_1', purpose: 'intake.brief' } }));
  });

  it('prefers the website election date and works without any intake', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, electionDate: new Date('2026-11-04T00:00:00Z') });
    db.getStartedIntake.findFirst.mockResolvedValue(null);
    const r = await loadIngestSource('site_1');
    expect(r.ok && r.source).toMatchObject({ brief: null, briefRef: null, form: { electionDate: '2026-11-04', office: null } });
  });

  it('fails with an actionable message when the brief file is gone', async () => {
    db.storedFile.findFirst.mockResolvedValue(null);
    expect(await loadIngestSource('site_1')).toEqual({
      ok: false,
      reason: 'brief_missing',
      message: 'The campaign brief from your intake could not be found. Upload the brief again.',
    });
    db.getStartedIntake.findFirst.mockResolvedValue({ ...INTAKE, campaignBriefFilePath: '/uploads/old.pdf' });
    expect(await loadIngestSource('site_1')).toMatchObject({ ok: false, reason: 'brief_missing' });
  });

  it('reports a deleted website', async () => {
    db.website.findUnique.mockResolvedValue(null);
    expect(await loadIngestSource('site_1')).toMatchObject({ ok: false, reason: 'not_found' });
  });
});
