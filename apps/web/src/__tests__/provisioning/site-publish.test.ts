/**
 * @jest-environment node
 */

const db = {
  siteRelease: { findFirst: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
  website: { updateMany: jest.fn(), findUnique: jest.fn(async () => ({ name: 'Avery for Senate', testSite: false })) },
  siteDomain: { findMany: jest.fn() },
  releaseApproval: { findUnique: jest.fn(async () => null) },
  additionRequest: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 1 })) },
  opsJob: { create: jest.fn(async () => ({})) },
  $transaction: jest.fn(),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@campaignsites/provisioning-core/src/renderer', () => ({ revalidateSite: jest.fn(), rendererHasComponents: jest.fn(async () => ({ ok: true, checked: false })) }));
jest.mock('@campaignsites/provisioning-core/src/site-release', () => ({ createRelease: jest.fn(), upgradeStoredSpec: (s: unknown) => s }));
jest.mock('@campaignsites/provisioning-core/src/publish-audit', () => ({ auditForPublish: jest.fn(async () => ({ blocking: [], warnings: [] })), contentHash: jest.fn() }));

import { auditForPublish, createRelease, publishWebsite, rendererHasComponents, revalidateSite, unpublishWebsite } from '@campaignsites/provisioning-core';

const site = { id: 'w1', slug: 'avery', organizationId: 'o1', liveReleaseId: 'rel_new' as string | null };
const older = { id: 'rel_old', websiteId: 'w1', status: 'SUPERSEDED', createdAt: new Date('2026-11-01'), publishedAt: new Date('2026-11-01') };
const newer = { id: 'rel_new', websiteId: 'w1', status: 'LIVE', createdAt: new Date('2026-12-01'), publishedAt: new Date('2026-12-01') };
const draft = { id: 'rel_draft', websiteId: 'w1', status: 'READY', createdAt: new Date('2026-12-03'), publishedAt: null };

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.website.updateMany.mockResolvedValue({ count: 1 });
  db.siteRelease.updateMany.mockResolvedValue({ count: 1 });
  db.siteRelease.update.mockImplementation(({ where, data }) =>
    Promise.resolve({ ...[older, newer, draft].find((r) => r.id === where.id), ...data }),
  );
  db.siteRelease.findUnique.mockImplementation(({ where }) => Promise.resolve([older, newer, draft].find((r) => r.id === where.id)));
  db.siteDomain.findMany.mockResolvedValue([{ hostname: 'averyforsenate.com' }]);
  (revalidateSite as jest.Mock).mockResolvedValue(true);
  (rendererHasComponents as jest.Mock).mockResolvedValue({ ok: true, checked: false });
});

describe('publishWebsite (PW-108)', () => {
  it('refuses a release that still holds template text or placeholder images (PW-106)', async () => {
    const templated = {
      ...draft,
      spec: {
        site: { name: 'Avery', candidateName: '[Candidate name]' },
        pages: [{ slug: '', sections: [{ type: 'hero', content: { headline: 'Real', media: { src: 'placeholder:portrait', alt: 'x' } } }] }],
      },
    };
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: templated, warnings: [] });
    const r = await publishWebsite(site, 'u1');
    expect(r).toMatchObject({ ok: false, status: 422 });
    if (r.ok) throw new Error('unreachable');
    expect(r.issues?.map((i) => i.path)).toEqual(['site.candidateName', 'pages[0].sections[0].content.media.src']);
    expect(db.website.updateMany).not.toHaveBeenCalled();
    expect(revalidateSite).not.toHaveBeenCalled();
  });

  it('refuses a release that failed its verification (PW-208), and allows one that passed or was never verified', async () => {
    const failed = { ...draft, verification: { ok: false, failures: ['/: the "Paid for by" disclaimer is missing'] } };
    db.siteRelease.findFirst.mockResolvedValueOnce(failed);
    const r = await publishWebsite(site, 'u1', { releaseId: 'rel_draft' });
    expect(r).toMatchObject({
      ok: false,
      status: 422,
      error: 'This release did not pass verification',
      issues: [{ severity: 'error', path: 'verification', message: '/: the "Paid for by" disclaimer is missing' }],
    });
    expect(db.website.updateMany).not.toHaveBeenCalled();

    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: { ...draft, verification: { ok: true, failures: [] } }, warnings: [] });
    await expect(publishWebsite(site, 'u1')).resolves.toMatchObject({ ok: true });
  });

  it('audits a release made from the editor draft before it first goes live (PW-215)', async () => {
    const description = 'Avery Lee is running for state senate to fund schools, fix roads and keep rents fair for working families.';
    const edited = { ...draft, runId: null, spec: { site: { name: 'Avery' }, pages: [{ slug: '', description, sections: [] }] } };
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: edited, warnings: [] });
    (auditForPublish as jest.Mock).mockResolvedValueOnce({
      blocking: [{ severity: 'error', path: 'pages[0].sections[0].content.primaryCta.href', message: 'The "Read more" button links to /platform, which is not a page of this site.' }],
      warnings: [{ severity: 'warning', path: 'chrome.header.cta', message: 'Add a Volunteer page.' }],
    });
    const blocked = await publishWebsite(site, 'u1');
    expect(blocked).toMatchObject({ ok: false, status: 422, error: 'The site did not pass the audit' });
    if (blocked.ok) throw new Error('unreachable');
    expect(blocked.issues?.map((i) => i.severity)).toEqual(['error', 'warning']);
    expect(auditForPublish).toHaveBeenCalledWith('w1', edited.spec);
    expect(db.website.updateMany).not.toHaveBeenCalled();

    (auditForPublish as jest.Mock).mockResolvedValueOnce({ blocking: [], warnings: [{ severity: 'warning', path: 'x', message: 'Check this.' }] });
    await expect(publishWebsite(site, 'u1')).resolves.toMatchObject({ ok: true, warnings: [{ message: 'Check this.' }] });
  });

  it('does not audit again what a run audited, nor a release that was live before (a rollback)', async () => {
    const fromRun = { ...draft, runId: 'run_1', spec: { pages: [] } };
    db.siteRelease.findFirst.mockResolvedValueOnce(fromRun);
    await publishWebsite(site, 'u1', { releaseId: 'rel_draft' });
    db.siteRelease.findFirst.mockResolvedValueOnce({ ...older, spec: { pages: [] } });
    await publishWebsite(site, 'u1', { releaseId: 'rel_old' });
    expect(auditForPublish).not.toHaveBeenCalled();
  });

  it('builds a release from the draft and moves the pointer conditionally', async () => {
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: draft, warnings: [] });
    const r = await publishWebsite(site, 'u1');
    expect(r).toMatchObject({ ok: true, action: 'publish', previousReleaseId: 'rel_new', cacheRefreshed: true });
    expect(db.website.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', liveReleaseId: 'rel_new' },
      data: expect.objectContaining({ liveReleaseId: 'rel_draft', status: 'PUBLISHED' }),
    });
    expect(db.siteRelease.updateMany).toHaveBeenCalledWith({
      where: { websiteId: 'w1', status: 'LIVE', id: { not: 'rel_draft' } },
      data: { status: 'SUPERSEDED' },
    });
    expect(db.siteRelease.update).toHaveBeenCalledWith({
      where: { id: 'rel_draft' },
      data: { status: 'LIVE', publishedAt: expect.any(Date) },
    });
    expect(revalidateSite).toHaveBeenCalledWith({ slug: 'avery', hostnames: ['averyforsenate.com'] }, { immediate: true });
  });

  it('calls publishing an older release a rollback and keeps its first publish time', async () => {
    db.siteRelease.findFirst.mockResolvedValue(older);
    const r = await publishWebsite(site, 'u1', { releaseId: 'rel_old' });
    expect(r).toMatchObject({ ok: true, action: 'rollback' });
    expect(db.siteRelease.update).toHaveBeenCalledWith({
      where: { id: 'rel_old' },
      data: { status: 'LIVE', publishedAt: older.publishedAt },
    });
  });

  it('returns 409 when the pointer moved underneath it', async () => {
    db.siteRelease.findFirst.mockResolvedValue(older);
    db.website.updateMany.mockResolvedValue({ count: 0 });
    const r = await publishWebsite(site, 'u1', { releaseId: 'rel_old' });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(db.siteRelease.update).not.toHaveBeenCalled();
    expect(revalidateSite).not.toHaveBeenCalled();
  });

  it('does nothing when the release is already live', async () => {
    db.siteRelease.findFirst.mockResolvedValue(newer);
    const r = await publishWebsite(site, 'u1', { releaseId: 'rel_new' });
    expect(r).toMatchObject({ ok: true, action: 'unchanged' });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(revalidateSite).not.toHaveBeenCalled();
  });

  it('puts a release that was sent to approvers live only once they approve it, whoever publishes it (ADD-1)', async () => {
    db.siteRelease.findFirst.mockResolvedValue(draft);
    for (const [status, error] of [
      ['PENDING', /waiting for an approver/],
      ['REJECTED', /rejected this release/],
      ['EXPIRED', /Nobody approved this release in time/],
      ['CANCELLED', /cancelled before anyone approved it/],
    ] as const) {
      db.releaseApproval.findUnique.mockResolvedValueOnce({ status });
      const r = await publishWebsite(site, 'u1', { releaseId: 'rel_draft' });
      expect(r).toMatchObject({ ok: false, status: 409 });
      if (r.ok) throw new Error('unreachable');
      expect(r.error).toMatch(error);
    }
    // The draft path too: an unchanged draft reuses the release that is waiting.
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: draft, warnings: [] });
    db.releaseApproval.findUnique.mockResolvedValueOnce({ status: 'CANCELLED' });
    await expect(publishWebsite(site, 'u1')).resolves.toMatchObject({ ok: false, status: 409 });
    expect(db.website.updateMany).not.toHaveBeenCalled();

    db.releaseApproval.findUnique.mockResolvedValueOnce({ status: 'APPROVED' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: true });
  });

  it('puts a site addition\'s release live only while its request is approved, and only after its checks (ADD-1, ADD-10)', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ ...draft, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValueOnce(null);
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/site addition that has not been approved/) });
    expect(db.additionRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { previewReleaseId: 'rel_draft', websiteId: 'w1', status: 'APPROVED' } }));
    expect(db.website.updateMany).not.toHaveBeenCalled();

    // ADD-23: approved, then withdrawn by its requester: says so.
    db.additionRequest.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'add_1' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: false, status: 409, reason: 'addition_withdrawn', error: expect.stringMatching(/withdrawn/) });
    expect(db.website.updateMany).not.toHaveBeenCalled();

    db.siteRelease.findFirst.mockResolvedValue({ ...draft, origin: 'ADDITION', verification: null });
    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_1', baseReleaseId: 'rel_new' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/still being checked/) });

    db.siteRelease.findFirst.mockResolvedValue({ ...draft, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_1', baseReleaseId: 'rel_new' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: true });
  });

  it('puts an approved addition live only over the live release it was made on, and marks it LIVE in the same swap', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ ...draft, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_1', baseReleaseId: 'rel_older' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: false, status: 409, reason: 'addition_stale' });
    expect(db.website.updateMany).not.toHaveBeenCalled();

    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_1', baseReleaseId: 'rel_new' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: true });
    expect(db.website.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'w1', liveReleaseId: 'rel_new' } }));
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'add_1', status: 'APPROVED', previewReleaseId: 'rel_draft', baseReleaseId: 'rel_new' }, data: { status: 'LIVE', liveAt: expect.any(Date) } });
  });

  it('undoes the publish when the addition moved meanwhile (withdrawn as it went live)', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ ...draft, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_1', baseReleaseId: 'rel_new' });
    db.additionRequest.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/changed while it was being published/) });
    expect(db.siteRelease.update).not.toHaveBeenCalled();
  });

  it('asks before a draft publish takes a live site addition off the site, and remembers when it was on purpose (ADD-10)', async () => {
    const description = 'Avery Lee is running for state senate to fund schools, fix roads and keep rents fair for working families.';
    const edited = { ...draft, runId: null, spec: { site: { name: 'Avery' }, pages: [{ slug: '', description, sections: [{ id: 'add-kept', type: 'bio' }] }] } };
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: edited, warnings: [] });
    const liveAdditions = [
      { id: 'kept', title: 'Kept', fit: { sectionId: 'add-kept' } },
      { id: 'lost', title: 'Schools plan', fit: { sectionId: 'add-lost' } },
      { id: 'gone', title: 'Removed before', fit: { sectionId: 'add-gone', removedFromSite: '2026-12-01T00:00:00Z' } },
    ];
    db.additionRequest.findMany.mockResolvedValueOnce(liveAdditions).mockResolvedValueOnce(liveAdditions);
    const refused = await publishWebsite(site, 'u1');
    expect(refused).toMatchObject({ ok: false, status: 409, reason: 'drops_additions', additions: [{ id: 'lost', title: 'Schools plan' }], error: expect.stringContaining('“Schools plan”') });
    expect(db.website.updateMany).not.toHaveBeenCalled();
    expect(db.additionRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { websiteId: 'w1', status: 'LIVE' } }));

    // The first lookup is the "is this an unapproved addition's preview" check; the second reads the dropped one.
    db.additionRequest.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ fit: { sectionId: 'add-lost' } });
    await expect(publishWebsite(site, 'u1', { dropAdditions: true })).resolves.toMatchObject({ ok: true, additionWentLive: null });
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'lost', websiteId: 'w1', status: 'LIVE' }, data: { fit: { sectionId: 'add-lost', removedFromSite: expect.any(String) } } });
  });

  it('says which addition went live, only the first time', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ ...draft, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_1', baseReleaseId: 'rel_new' });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: true, additionWentLive: 'add_1' });
    db.siteRelease.findFirst.mockResolvedValue({ ...older, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_old' })).resolves.toMatchObject({ ok: true, action: 'rollback', additionWentLive: null });
  });

  it('never publishes an addition release no request points at any more: a replaced preview, or one made as its request was withdrawn', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ ...draft, id: 'rel_orphan', origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValue(null);
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_orphan' })).resolves.toMatchObject({ ok: false, status: 409 });
    expect(db.website.updateMany).not.toHaveBeenCalled();
  });

  it('still rolls back to an addition release that was live before', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ ...older, origin: 'ADDITION', verification: { ok: true, failures: [] } });
    db.additionRequest.findFirst.mockResolvedValue(null);
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_old' })).resolves.toMatchObject({ ok: true, action: 'rollback' });
  });

  it('refuses a rejected release reached through an unchanged draft', async () => {
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: { ...draft, status: 'REJECTED' }, warnings: [] });
    await expect(publishWebsite(site, 'u1')).resolves.toEqual({ ok: false, status: 409, error: 'A rejected release cannot go live' });
  });

  it('refuses a build\'s release whose checks have not run yet, but not one that was live before (ADD-1)', async () => {
    db.siteRelease.findFirst.mockResolvedValueOnce({ ...draft, runId: 'wrun_1', verification: null });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_draft' })).resolves.toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/still being checked/) });
    db.siteRelease.findFirst.mockResolvedValueOnce({ ...older, runId: 'wrun_0', verification: null });
    await expect(publishWebsite(site, 'u1', { releaseId: 'rel_old' })).resolves.toMatchObject({ ok: true, action: 'rollback' });
  });

  it('refuses rejected, foreign and invalid releases', async () => {
    db.siteRelease.findFirst.mockResolvedValueOnce({ ...older, status: 'REJECTED' });
    expect(await publishWebsite(site, 'u1', { releaseId: 'rel_old' })).toMatchObject({ ok: false, status: 409 });
    db.siteRelease.findFirst.mockResolvedValueOnce(null);
    expect(await publishWebsite(site, 'u1', { releaseId: 'rel_x' })).toMatchObject({ ok: false, status: 404 });
    const issues = [{ path: 'site.name', message: 'Required' }];
    (createRelease as jest.Mock).mockResolvedValue({ ok: false, reason: 'invalid', issues });
    expect(await publishWebsite(site, 'u1')).toMatchObject({ ok: false, status: 422, issues });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('never points a site at a release the deployed renderer cannot draw, rollbacks included (ADD-14)', async () => {
    (rendererHasComponents as jest.Mock).mockResolvedValue({ ok: false, missing: ['rides.board'], reason: 'The deployed site renderer (abc) cannot draw rides.board yet.' });
    db.siteRelease.findFirst.mockResolvedValueOnce({ ...older, components: ['hero.statement', 'rides.board'] });
    const r = await publishWebsite(site, 'u1', { releaseId: 'rel_old' });
    expect(r).toMatchObject({ ok: false, status: 409, reason: 'renderer_missing', issues: [{ path: 'components', message: 'The renderer cannot draw rides.board' }] });
    expect(rendererHasComponents).toHaveBeenCalledWith(['hero.statement', 'rides.board']);
    expect(db.website.updateMany).not.toHaveBeenCalled();
  });

  it('reports a failed cache purge without failing the publish', async () => {
    db.siteRelease.findFirst.mockResolvedValue(older);
    (revalidateSite as jest.Mock).mockResolvedValue(false);
    expect(await publishWebsite(site, 'u1', { releaseId: 'rel_old' })).toMatchObject({ ok: true, cacheRefreshed: false });
    // SEO-43: and queues a retry for the hourly sweep.
    expect(db.opsJob.create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: 'site.purge', subjectId: 'w1', status: 'PENDING', input: { slug: 'avery', hostnames: ['averyforsenate.com'] } }) });
  });
});

describe('unpublishWebsite (PW-108)', () => {
  it('clears the pointer, supersedes the live release and purges', async () => {
    const r = await unpublishWebsite(site);
    expect(r).toEqual({ ok: true, changed: true, previousReleaseId: 'rel_new', cacheRefreshed: true });
    expect(db.website.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', liveReleaseId: 'rel_new' },
      data: { liveReleaseId: null, status: 'DRAFT', publishedAt: null },
    });
    expect(revalidateSite).toHaveBeenCalled();
  });

  it('is a no-op on a site that is not live', async () => {
    const r = await unpublishWebsite({ ...site, liveReleaseId: null });
    expect(r).toMatchObject({ ok: true, changed: false });
    expect(revalidateSite).not.toHaveBeenCalled();
  });

  it('returns 409 on a concurrent change', async () => {
    db.website.updateMany.mockResolvedValue({ count: 0 });
    expect(await unpublishWebsite(site)).toMatchObject({ ok: false, status: 409 });
    expect(revalidateSite).not.toHaveBeenCalled();
  });
});

describe('search checks at publish (SEO-10)', () => {
  it('blocks template text inside a sentence, and passes the other findings on as warnings', async () => {
    const page = { slug: '', title: 'Home', description: undefined as string | undefined, sections: [{ type: 'hero', content: { headline: "Meet [Candidate Name]'s plan" } }] };
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, release: { ...draft, runId: 'run_1', verification: { ok: true, failures: [] }, spec: { site: { name: 'Avery' }, pages: [page] } }, warnings: [] });
    const blocked = await publishWebsite(site, 'u1');
    expect(blocked).toMatchObject({ ok: false, status: 422, issues: [{ severity: 'error', message: 'Replace the template text [Candidate Name]' }] });

    page.sections[0].content.headline = 'Meet Avery';
    const done = await publishWebsite(site, 'u1');
    expect(done).toMatchObject({ ok: true });
    if (!done.ok) throw new Error('unreachable');
    expect(done.warnings.map((w) => w.message)).toContainEqual(expect.stringMatching(/has no search description/));
  });
});
