/**
 * @jest-environment node
 *
 * MOB-34: App releases in the admin workspace: the app's builds and store
 * submissions as Expo's webhooks reported them, read as the web's Mobile App
 * Operations page reads them (lib/mobile-history), behind requireMobileAdmin
 * with the web's mobile:read claim. Read only.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const mockGuard = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({
  CAPABILITY_CLAIMS: { releases: 'system_admin_portal:mobile:read' },
  requireMobileAdmin: (...a: unknown[]) => mockGuard(...a),
}));
const db = {
  mobileBuild: { findMany: jest.fn(), findUnique: jest.fn() },
  mobileSubmission: { findMany: jest.fn(), findUnique: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { GET as LIST } from '@/app/api/mobile/admin/releases/route';
import { GET as ONE } from '@/app/api/mobile/admin/releases/[id]/route';

type Res = { status: number; body: Record<string, unknown> };
const ME = { ok: true, userId: 'admin1', deviceId: 'dev-mine' };
const get = (url: string) => ({ nextUrl: new URL(url, 'https://campaign-sites.com') }) as never;
const B1 = '11111111-1111-1111-1111-111111111111';
const S1 = '22222222-2222-2222-2222-222222222222';
const BUILD = {
  id: B1,
  platform: 'android',
  status: 'finished',
  profile: 'preview',
  distribution: 'internal',
  appVersion: '1.4.0',
  buildNumber: '52',
  runtimeVersion: 'fp:abc',
  channel: 'preview',
  gitCommitHash: 'abcdef0123456789abcdef0123456789abcdef01',
  gitCommitMessage: 'MOB-33: websites',
  detailsUrl: 'https://expo.dev/accounts/x/projects/y/builds/1',
  artifactUrl: 'https://expo.dev/artifacts/eas/1.apk',
  errorCode: null,
  errorMessage: null,
  expoCreatedAt: new Date('2026-12-10T10:00:00Z'),
  completedAt: new Date('2026-12-10T10:20:00Z'),
  expoUpdatedAt: new Date('2026-12-10T10:20:00Z'),
  receivedAt: new Date('2026-12-10T10:20:01Z'),
};
const SUB = {
  id: S1,
  platform: 'ios',
  status: 'errored',
  buildId: B1,
  detailsUrl: 'https://expo.dev/s/1',
  logsUrl: null,
  errorCode: 'MISSING_COMPLIANCE',
  errorMessage: null,
  expoCreatedAt: new Date('2026-12-10T11:00:00Z'),
  completedAt: null,
  expoUpdatedAt: new Date('2026-12-10T11:00:00Z'),
  receivedAt: new Date('2026-12-10T11:00:01Z'),
};
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV, EXPO_PROJECT_ID: 'p', EXPO_WEBHOOK_SECRET: 's'.repeat(20) };
  mockGuard.mockResolvedValue(ME);
  db.mobileBuild.findMany.mockResolvedValue([BUILD]);
  db.mobileSubmission.findMany.mockResolvedValue([SUB]);
  db.mobileBuild.findUnique.mockResolvedValue(BUILD);
  db.mobileSubmission.findUnique.mockResolvedValue(SUB);
});
afterAll(() => {
  process.env = ENV;
});

it('each route asks for the web’s mobile:read claim', async () => {
  const refusal = { status: 403, body: { code: 'missing_claim' } };
  mockGuard.mockResolvedValue({ ok: false, error: refusal });
  expect(await LIST(get('/x'))).toBe(refusal);
  expect(await ONE(get('/x'), { params: { id: B1 } })).toBe(refusal);
  expect(mockGuard.mock.calls.map((c) => c[1])).toEqual(['system_admin_portal:mobile:read', 'system_admin_portal:mobile:read']);
  expect(db.mobileBuild.findMany).not.toHaveBeenCalled();
});

describe('the list', () => {
  it('builds, newest first, the latest 25, filtered as asked; shaped for the phone', async () => {
    // A cursor isn't read: the phone shows the newest page.
    const res = (await LIST(get(`/x?kind=builds&platform=android&profile=preview&after=${B1}`))) as unknown as Res;
    expect(db.mobileBuild.findMany).toHaveBeenCalledWith({ where: { platform: 'android', profile: 'preview' }, orderBy: [{ expoCreatedAt: 'desc' }, { id: 'desc' }], take: 26 });
    expect(res.body).toStrictEqual({
      configured: { projectId: true, webhookSecret: true },
      more: false,
      kind: 'builds',
      items: [
        {
          id: B1,
          platform: 'android',
          status: 'finished',
          profile: 'preview',
          distribution: 'internal',
          appVersion: '1.4.0',
          buildNumber: '52',
          runtimeVersion: 'fp:abc',
          channel: 'preview',
          commit: 'abcdef0',
          commitMessage: 'MOB-33: websites',
          detailsUrl: 'https://expo.dev/accounts/x/projects/y/builds/1',
          error: null,
          startedAt: '2026-12-10T10:00:00.000Z',
          completedAt: '2026-12-10T10:20:00.000Z',
        },
      ],
    });
  });

  it('never sends a file to install (every profile shares the store app’s id); an error only on a failure; more when there are older ones', async () => {
    db.mobileBuild.findMany.mockResolvedValue([
      { ...BUILD, id: 'b2', status: 'errored', errorMessage: 'Gradle failed' },
      ...Array.from({ length: 25 }, (_, i) => ({ ...BUILD, id: `x${i}` })),
    ]);
    const res = (await LIST(get('/x'))) as unknown as Res;
    const items = res.body.items as { error: string | null }[];
    expect(items).toHaveLength(25);
    expect([items[0].error, items[1].error]).toEqual(['Gradle failed', null]);
    expect(JSON.stringify(res.body)).not.toContain('artifacts');
    expect(res.body.more).toBe(true);
  });

  it('store submissions; an unknown status reads as in progress', async () => {
    db.mobileSubmission.findMany.mockResolvedValue([SUB, { ...SUB, id: 's2', status: 'in-progress' }]);
    const res = (await LIST(get('/x?kind=submissions&platform=android'))) as unknown as Res;
    expect(db.mobileSubmission.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { platform: 'android' } }));
    // Each with its build's version, read once for the page.
    expect(db.mobileBuild.findMany).toHaveBeenCalledWith({ where: { id: { in: [B1] } }, select: { id: true, appVersion: true, buildNumber: true } });
    expect(res.body.items).toEqual([
      { id: S1, platform: 'ios', status: 'errored', buildId: B1, version: '1.4.0 (52)', detailsUrl: 'https://expo.dev/s/1', logsUrl: null, error: 'MISSING_COMPLIANCE', startedAt: '2026-12-10T11:00:00.000Z', completedAt: null },
      expect.objectContaining({ id: 's2', status: 'other', error: null, version: '1.4.0 (52)' }),
    ]);
  });

  it('says what isn’t set up, never a value', async () => {
    delete process.env.EXPO_WEBHOOK_SECRET;
    const res = (await LIST(get('/x'))) as unknown as Res;
    expect(res.body.configured).toEqual({ projectId: true, webhookSecret: false });
    expect(JSON.stringify(res.body)).not.toContain('s'.repeat(20));
  });

  it('refuses what it can’t read; an error is a plain 500', async () => {
    for (const q of ['kind=releases', 'platform=web', 'kind=submissions&profile=preview', 'profile=a%20b']) {
      expect(((await LIST(get(`/x?${q}`))) as unknown as Res).status).toBe(400);
    }
    db.mobileBuild.findMany.mockRejectedValue(new Error('db down: secret'));
    expect(await LIST(get('/x'))).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t load the app’s releases. Try again.' } }));
  });
});

describe('one', () => {
  it('a build with the submissions that sent it to a store', async () => {
    const res = (await ONE(get('/x?kind=builds'), { params: { id: B1 } })) as unknown as Res;
    expect(db.mobileSubmission.findMany).toHaveBeenCalledWith({ where: { buildId: B1 }, orderBy: [{ expoCreatedAt: 'desc' }, { id: 'desc' }], take: 10 });
    expect(res.body).toMatchObject({ kind: 'builds', build: { id: B1, commit: 'abcdef0' }, submissions: [{ id: S1, status: 'errored' }] });
  });

  it('a submission with its build', async () => {
    const res = (await ONE(get('/x?kind=submissions'), { params: { id: S1 } })) as unknown as Res;
    expect(db.mobileBuild.findUnique).toHaveBeenCalledWith({ where: { id: B1 } });
    expect(res.body).toMatchObject({ kind: 'submissions', submission: { id: S1 }, build: { id: B1 } });
  });

  it('a submission whose build isn’t reported, or that came from none', async () => {
    db.mobileBuild.findUnique.mockResolvedValue(null);
    expect(((await ONE(get('/x?kind=submissions'), { params: { id: S1 } })) as unknown as Res).body).toMatchObject({ build: null });
    db.mobileBuild.findUnique.mockClear();
    db.mobileSubmission.findUnique.mockResolvedValue({ ...SUB, buildId: null });
    expect(((await ONE(get('/x?kind=submissions'), { params: { id: S1 } })) as unknown as Res).body).toMatchObject({ build: null });
    expect(db.mobileBuild.findUnique).not.toHaveBeenCalled();
  });

  it('what isn’t an Expo id, or isn’t there, is a 404; an unknown kind a 400; an error a plain 500', async () => {
    db.mobileSubmission.findUnique.mockRejectedValueOnce(new Error('db down: secret'));
    expect(await ONE(get('/x?kind=submissions'), { params: { id: S1 } })).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t load this. Try again.' } }));
    expect(((await ONE(get('/x'), { params: { id: '../etc' } })) as unknown as Res).status).toBe(404);
    expect(db.mobileBuild.findUnique).not.toHaveBeenCalled();
    db.mobileBuild.findUnique.mockResolvedValue(null);
    expect(await ONE(get('/x'), { params: { id: B1 } })).toEqual(expect.objectContaining({ status: 404, body: { error: 'Build not found' } }));
    expect(((await ONE(get('/x?kind=updates'), { params: { id: B1 } })) as unknown as Res).status).toBe(400);
  });
});
