/**
 * @jest-environment node
 *
 * MOB-8: Expo's BUILD and SUBMIT webhooks. A delivery is stored only with a
 * valid `expo-signature` under EXPO_WEBHOOK_SECRET; without the secret nothing
 * is accepted. Values are checked and capped, links kept only on expo.dev, an
 * older delivery never overwrites a newer one, and the history behind the ops
 * page needs its own claim.
 */
import { createHmac } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';

const db = {
  mobileBuild: { updateMany: jest.fn(), create: jest.fn(), findMany: jest.fn() },
  mobileSubmission: { updateMany: jest.fn(), create: jest.fn(), findMany: jest.fn() },
  serverLog: { create: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
const requireAdmin = jest.fn();
jest.mock('@/lib/require-admin', () => ({ requireAdmin: (claim: string) => requireAdmin(claim) }));

import { expoLink, parseBuild, parseSubmission, receiveExpoWebhook } from '@/lib/expo-webhooks';
import { readBodyLimited } from '@/lib/webhook-intake';
import { POST } from '@/app/api/webhooks/expo/route';
import { GET as history } from '@/app/api/admin/mobile/history/route';

const SECRET = 'expo-webhook-secret-0123456789';
const PROJECT = '0a3b6c2e-0000-4000-8000-000000000001';
const BUILD_ID = '147a3212-49fd-446f-b4e3-a6519acf264a';
const SUB_ID = '0374430d-7776-44ad-be7d-8513629adc54';

const build = (over: Record<string, unknown> = {}) => ({
  id: BUILD_ID,
  accountName: 'someone',
  projectName: 'campaignsites',
  buildDetailsPageUrl: `https://expo.dev/accounts/someone/projects/campaignsites/builds/${BUILD_ID}`,
  appId: PROJECT,
  platform: 'android',
  status: 'errored',
  artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/abc.aab', logsS3KeyPrefix: 'production/x' },
  metadata: {
    appName: 'CampaignSites',
    appVersion: '1.0.0',
    appBuildVersion: '7',
    buildProfile: 'production',
    distribution: 'store',
    gitCommitHash: '564B61EBDD4C10C6E1A4A7B6B9C2E7F6A1B2C3D4',
    gitCommitMessage: 'MOB-9: first screens\n\nCo-Authored-By: someone',
    runtimeVersion: 'abc123fingerprint',
    channel: 'production',
  },
  error: { message: 'Unknown error. Please see logs.', errorCode: 'UNKNOWN_ERROR' },
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:20:00.000Z',
  completedAt: '2026-12-08T10:19:00.000Z',
  ...over,
});

const submission = (over: Record<string, unknown> = {}) => ({
  id: SUB_ID,
  accountName: 'someone',
  projectName: 'campaignsites',
  submissionDetailsPageUrl: `https://expo.dev/accounts/someone/projects/campaignsites/submissions/${SUB_ID}`,
  appId: PROJECT,
  archiveUrl: 'http://archive.url/abc.apk',
  turtleBuildId: BUILD_ID,
  platform: 'ios',
  status: 'finished',
  submissionInfo: { logsUrl: 'https://expo.dev/submissions/logs' },
  createdAt: '2026-12-08T11:00:00.000Z',
  updatedAt: '2026-12-08T11:05:00.000Z',
  completedAt: '2026-12-08T11:05:00.000Z',
  ...over,
});

const sign = (body: string, secret = SECRET) => `sha1=${createHmac('sha1', secret).update(body).digest('hex')}`;
const deliver = (payload: unknown, signature?: string | null) => {
  const rawBody = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const headers = new Headers();
  const sig = signature === undefined ? sign(rawBody) : signature;
  if (sig !== null) headers.set('expo-signature', sig);
  return receiveExpoWebhook({ headers, rawBody });
};

// Refusal logging is throttled to once a minute per reason: each test starts a few minutes later.
let clock = Date.parse('2026-12-08T12:00:00Z');
beforeEach(() => {
  clock += 5 * 60_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  process.env.EXPO_WEBHOOK_SECRET = SECRET;
  delete process.env.EXPO_PROJECT_ID;
  db.mobileBuild.updateMany.mockResolvedValue({ count: 0 });
  db.mobileBuild.create.mockResolvedValue({});
  db.mobileSubmission.updateMany.mockResolvedValue({ count: 0 });
  db.mobileSubmission.create.mockResolvedValue({});
  db.serverLog.create.mockResolvedValue({});
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.EXPO_WEBHOOK_SECRET;
  delete process.env.EXPO_PROJECT_ID;
  jest.clearAllMocks();
});

describe('authentication', () => {
  it('accepts nothing while EXPO_WEBHOOK_SECRET is unset, and answers as for a bad signature', async () => {
    delete process.env.EXPO_WEBHOOK_SECRET;
    const res = await deliver(build());
    expect(res).toEqual({ status: 401, body: { error: 'Unauthorized' } });
    expect(db.mobileBuild.create).not.toHaveBeenCalled();
    expect(db.mobileBuild.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['no signature', null],
    ['a signature under another secret', sign(JSON.stringify(build()), 'another-secret-0123456789')],
    ['a bare hex digest without sha1=', sign(JSON.stringify(build())).slice(5)],
    ['a truncated signature', sign(JSON.stringify(build())).slice(0, 20)],
  ])('refuses and logs %s', async (_label, signature) => {
    const res = await deliver(build(), signature);
    expect(res.status).toBe(401);
    expect(db.mobileBuild.create).not.toHaveBeenCalled();
    expect(db.serverLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ level: 'WARN', source: 'webhooks' }) }));
  });

  it('logs a burst of refusals once a minute, so unsigned requests cannot fill the log', async () => {
    for (let i = 0; i < 20; i++) await deliver(build(), 'sha1=bad');
    expect(db.serverLog.create).toHaveBeenCalledTimes(1);
    clock += 61_000;
    await deliver(build(), 'sha1=bad');
    expect(db.serverLog.create).toHaveBeenCalledTimes(2);
  });

  it('reads a body sent without a content-length only up to the limit', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(64 * 1024));
        if (pulled > 1000) controller.close();
      },
    });
    const req = new Request('https://campaign-sites.com/api/webhooks/expo', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    expect(req.headers.get('content-length')).toBeNull();
    expect(await readBodyLimited(req, 256 * 1024)).toBeNull();
    expect(pulled).toBeLessThan(10);
    expect(await readBodyLimited(new Request('https://x.test', { method: 'POST', body: 'hello' }), 10)).toBe('hello');
  });

  it('refuses a body changed after signing', async () => {
    const body = JSON.stringify(build());
    const res = await receiveExpoWebhook({ headers: new Headers({ 'expo-signature': sign(body) }), rawBody: body.replace('errored', 'finished') });
    expect(res.status).toBe(401);
  });

  it('refuses an oversized body before checking anything else', async () => {
    const res = await deliver('x'.repeat(256 * 1024 + 1));
    expect(res.status).toBe(413);
  });

  it('the route refuses a declared oversized body without reading it', async () => {
    const req = new NextRequest('https://campaign-sites.com/api/webhooks/expo', {
      method: 'POST',
      headers: { 'content-length': String(10 * 1024 * 1024) },
      body: '{}',
    });
    expect((await POST(req)).status).toBe(413);
  });
});

describe('payloads', () => {
  it('stores a build with its checked fields', async () => {
    const res = await deliver(build());
    expect(res).toEqual({ status: 200, body: { ok: true, kind: 'build', outcome: 'stored' } });
    const row = db.mobileBuild.create.mock.calls[0][0].data;
    expect(row).toEqual(
      expect.objectContaining({
        id: BUILD_ID,
        platform: 'android',
        status: 'errored',
        profile: 'production',
        distribution: 'store',
        appVersion: '1.0.0',
        buildNumber: '7',
        channel: 'production',
        gitCommitHash: '564b61ebdd4c10c6e1a4a7b6b9c2e7f6a1b2c3d4',
        gitCommitMessage: 'MOB-9: first screens Co-Authored-By: someone',
        artifactUrl: 'https://expo.dev/artifacts/eas/abc.aab',
        errorCode: 'UNKNOWN_ERROR',
        errorMessage: 'Unknown error. Please see logs.',
        expoUpdatedAt: new Date('2026-12-08T10:20:00.000Z'),
      }),
    );
  });

  it('stores a submission, and never keeps a link off expo.dev', async () => {
    const res = await deliver(submission());
    expect(res.body).toEqual({ ok: true, kind: 'submission', outcome: 'stored' });
    const row = db.mobileSubmission.create.mock.calls[0][0].data;
    expect(row).toEqual(expect.objectContaining({ id: SUB_ID, platform: 'ios', status: 'finished', buildId: BUILD_ID, logsUrl: 'https://expo.dev/submissions/logs' }));
    expect(JSON.stringify(row)).not.toContain('archive.url');
  });

  it.each([
    ['javascript:alert(1)', null],
    ['http://expo.dev/x', null],
    ['https://expo.dev.evil.com/x', null],
    ['https://user:pw@expo.dev/x', null],
    ['https://evil.com/?https://expo.dev', null],
    ['https://expo.dev/accounts/a/builds/b', 'https://expo.dev/accounts/a/builds/b'],
    ['https://u.expo.dev/x', 'https://u.expo.dev/x'],
  ])('keeps the link %s only on expo.dev over https', (link, kept) => {
    expect(expoLink(link)).toBe(kept);
  });

  it('caps long text and drops malformed values', () => {
    const row = parseBuild(
      build({ metadata: { gitCommitMessage: 'a'.repeat(5000), buildProfile: 'prod<script>', gitCommitHash: 'not-a-hash', appVersion: { x: 1 } }, error: { message: 'e'.repeat(5000) } }),
    )!;
    expect(row.gitCommitMessage!.length).toBe(200);
    expect(row.errorMessage!.length).toBe(500);
    expect(row.profile).toBeNull();
    expect(row.gitCommitHash).toBeNull();
    expect(row.appVersion).toBeNull();
  });

  it('keeps no invisible characters that reorder or hide text, nor C1 or line separators', () => {
    const row = parseBuild(build({ metadata: { gitCommitMessage: 'fix\u202e lmth.exe\u200b\u2028next\u0085line\u2066x\u2069' } }))!;
    expect(row.gitCommitMessage).toBe('fix lmth.exe next linex');
  });

  it.each([
    ['a non-UUID id', { id: 'abc' }],
    ['an unknown platform', { platform: 'windows' }],
    ['no createdAt', { createdAt: undefined }],
    ['a status with markup', { status: '<b>x</b>' }],
    // Dated ahead, it would sit at the top of the history for good (MOB-34).
    ['a createdAt in the future', { createdAt: new Date(Date.now() + 3_600_000).toISOString() }],
    ['an updatedAt in the future', { updatedAt: '2099-01-01T00:00:00.000Z' }],
  ])('refuses a build with %s', async (_label, over) => {
    expect(parseBuild(build(over))).toBeNull();
    const res = await deliver(build(over));
    expect(res.status).toBe(400);
  });

  it('refuses a signed body that is not JSON, or neither kind', async () => {
    expect((await deliver('not json')).status).toBe(400);
    expect((await deliver({ id: BUILD_ID, platform: 'ios' })).status).toBe(400);
    expect((await deliver([1, 2])).status).toBe(400);
  });

  it('parseSubmission keeps its error from submissionInfo', () => {
    const row = parseSubmission(submission({ status: 'errored', submissionInfo: { error: { message: 'Old version code', errorCode: 'SUBMISSION_SERVICE_ANDROID_OLD_VERSION_CODE_ERROR' } } }))!;
    expect(row.errorCode).toBe('SUBMISSION_SERVICE_ANDROID_OLD_VERSION_CODE_ERROR');
    expect(row.errorMessage).toBe('Old version code');
  });
});

describe('storing', () => {
  it('updates a stored build only when the delivery is not older', async () => {
    db.mobileBuild.updateMany.mockResolvedValue({ count: 1 });
    const res = await deliver(build());
    expect(res.body).toEqual(expect.objectContaining({ outcome: 'stored' }));
    expect(db.mobileBuild.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BUILD_ID, expoUpdatedAt: { lte: new Date('2026-12-08T10:20:00.000Z') } } }),
    );
    expect(db.mobileBuild.create).not.toHaveBeenCalled();
  });

  it('answers 200 for an older delivery, so Expo does not retry it, and stores nothing', async () => {
    db.mobileBuild.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique constraint', { code: 'P2002', clientVersion: 'test' }));
    const res = await deliver(build());
    expect(res).toEqual({ status: 200, body: { ok: true, kind: 'build', outcome: 'stale' } });
  });

  it('applies a newer delivery that lost a race to create the row', async () => {
    db.mobileBuild.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    db.mobileBuild.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique constraint', { code: 'P2002', clientVersion: 'test' }));
    const res = await deliver(build());
    expect(res.body).toEqual({ ok: true, kind: 'build', outcome: 'stored' });
    expect(db.mobileBuild.updateMany).toHaveBeenCalledTimes(2);
  });

  it('lets a database failure through, so the route answers 503 and Expo retries', async () => {
    db.mobileBuild.create.mockRejectedValue(new Error('connection reset'));
    await expect(deliver(build())).rejects.toThrow('connection reset');
    const body = JSON.stringify(build());
    const req = new NextRequest('https://campaign-sites.com/api/webhooks/expo', { method: 'POST', headers: { 'expo-signature': sign(body) }, body });
    expect((await POST(req)).status).toBe(503);
  });

  it('ignores another Expo project when EXPO_PROJECT_ID is set', async () => {
    process.env.EXPO_PROJECT_ID = PROJECT;
    const res = await deliver(build({ appId: '99999999-0000-4000-8000-000000000000' }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ignored: 'another project' });
    expect(db.mobileBuild.create).not.toHaveBeenCalled();
    expect((await deliver(build())).body).toEqual(expect.objectContaining({ outcome: 'stored' }));
  });
});

describe('history for the ops page', () => {
  const get = (q = '') => history(new NextRequest(`https://campaign-sites.com/api/admin/mobile/history${q}`));

  it('needs system_admin_portal:mobile:read', async () => {
    requireAdmin.mockResolvedValue({ ok: false, error: NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }) });
    expect((await get()).status).toBe(403);
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:mobile:read');
    expect(db.mobileBuild.findMany).not.toHaveBeenCalled();
  });

  it('filters builds and pages by cursor', async () => {
    requireAdmin.mockResolvedValue({ ok: true, userId: 'admin1' });
    const rows = Array.from({ length: 26 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }));
    db.mobileBuild.findMany.mockResolvedValue(rows);
    const res = await get(`?platform=ios&profile=preview&after=${BUILD_ID}`);
    const body = await res.json();
    expect(body.items).toHaveLength(25);
    expect(body.next).toBe(rows[24].id);
    expect(db.mobileBuild.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { platform: 'ios', profile: 'preview' }, cursor: { id: BUILD_ID }, skip: 1, take: 26 }),
    );
  });

  it.each(['?kind=users', '?platform=web', '?kind=submissions&profile=preview', '?after=1;drop', '?profile=a%20b'])('refuses %s', async (q) => {
    requireAdmin.mockResolvedValue({ ok: true, userId: 'admin1' });
    expect((await get(q)).status).toBe(400);
  });

  it('lists submissions', async () => {
    requireAdmin.mockResolvedValue({ ok: true, userId: 'admin1' });
    db.mobileSubmission.findMany.mockResolvedValue([{ id: SUB_ID }]);
    const body = await (await get('?kind=submissions&platform=android')).json();
    expect(body).toEqual({ kind: 'submissions', items: [{ id: SUB_ID }], next: null });
    expect(db.mobileSubmission.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { platform: 'android' } }));
  });
});
