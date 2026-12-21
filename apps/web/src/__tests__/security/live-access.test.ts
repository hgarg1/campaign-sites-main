/**
 * @jest-environment node
 *
 * PUSH-3 security: who may open a live socket and what it may hear (docs/LIVE_PUSH_PLAN.md, P4).
 */
const mockSession = jest.fn();
const mockToken = jest.fn();
jest.mock('@/lib/request-session', () => ({
  getRequestSession: (...a: unknown[]) => mockSession(...a),
  readSessionToken: (...a: unknown[]) => mockToken(...a),
}));
const mockUser = jest.fn();
jest.mock('@/lib/session-auth', () => ({ getSessionUser: (...a: unknown[]) => mockUser(...a) }));
const mockMobileAccess = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({ readMobileAdminAccess: (...a: unknown[]) => mockMobileAccess(...a) }));
const mockPermissions = jest.fn();
jest.mock('@/lib/rbac', () => ({ resolveSystemAdminPermissions: (...a: unknown[]) => mockPermissions(...a) }));
const mockOrgs = jest.fn();
jest.mock('@/lib/cross-org-auth', () => ({ getAccessibleOrgIds: (...a: unknown[]) => mockOrgs(...a) }));
const mockWebsites = jest.fn();
const mockAddition = jest.fn();
jest.mock('@/lib/database', () => ({
  prisma: { website: { findMany: (...a: unknown[]) => mockWebsites(...a) }, additionRequest: { findUnique: (...a: unknown[]) => mockAddition(...a) } },
}));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('redis', () => ({ createClient: jest.fn() }));

import {
  TICKETS_PER_MINUTE,
  TICKET_TTL_SECONDS,
  additionOrganization,
  issueTicket,
  mayHear,
  memoryTicketStore,
  setTicketStoreForTests,
  spendTicket,
  webSessionKey,
  type LiveGrant,
} from '@/lib/live-access';

const REQ = { cookies: {}, headers: new Headers() } as never;
const WEB_TOKEN = 'web-session-token-value';
let clock = 1_000_000;

function webMember() {
  mockSession.mockResolvedValue({ userId: 'u1', method: 'password', channel: 'web', deviceId: null });
  mockToken.mockResolvedValue(WEB_TOKEN);
  mockUser.mockResolvedValue({ id: 'u1', role: 'USER' });
  mockOrgs.mockResolvedValue(['o1']);
  mockWebsites.mockResolvedValue([{ id: 'w1' }]);
}

async function grantOf(): Promise<LiveGrant> {
  const t = await issueTicket(REQ);
  if (!t.ok) throw new Error(`no ticket: ${t.status}`);
  return (await spendTicket(t.ticket))!;
}

const noAddition = async () => null;

beforeEach(() => {
  jest.clearAllMocks();
  clock = 1_000_000;
  setTicketStoreForTests(memoryTicketStore(() => clock));
  mockPermissions.mockResolvedValue({ allowedClaims: [] });
  mockMobileAccess.mockResolvedValue({ kind: 'not_app' });
});

describe('tickets', () => {
  it('a campaign member gets a ticket for their organizations and their websites, single-use', async () => {
    webMember();
    const t = await issueTicket(REQ);
    expect(t).toMatchObject({ ok: true, expiresIn: TICKET_TTL_SECONDS });
    if (!t.ok) return;
    expect(t.ticket).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(mockSession).toHaveBeenCalledWith(REQ, { allowMobile: true });
    expect(mockWebsites).toHaveBeenCalledWith({ where: { organizationId: { in: ['o1'] } }, select: { id: true } });
    const g = await spendTicket(t.ticket);
    expect(g).toEqual({ userId: 'u1', sessionKey: webSessionKey(WEB_TOKEN), admin: false, orgIds: ['o1'], siteIds: ['w1'] });
    // The ticket names the session by a hash, never by its token.
    expect(JSON.stringify(g)).not.toContain(WEB_TOKEN);
    expect(await spendTicket(t.ticket)).toBeNull();
  });

  it('no session, or an account that is gone or suspended, gets none', async () => {
    mockSession.mockResolvedValue(null);
    expect(await issueTicket(REQ)).toMatchObject({ ok: false, status: 401 });
    mockSession.mockResolvedValue({ userId: 'u1', method: 'password', channel: 'web', deviceId: null });
    mockUser.mockResolvedValue(null);
    expect(await issueTicket(REQ)).toMatchObject({ ok: false, status: 401 });
  });

  it('without the bus there are no tickets', async () => {
    webMember();
    setTicketStoreForTests(null);
    expect(await issueTicket(REQ)).toMatchObject({ ok: false, status: 503 });
    expect(mockSession).not.toHaveBeenCalled();
  });

  it('refuses a spent, expired, forged or malformed ticket', async () => {
    webMember();
    const t = await issueTicket(REQ);
    if (!t.ok) throw new Error();
    clock += TICKET_TTL_SECONDS * 1000 + 1;
    expect(await spendTicket(t.ticket)).toBeNull();
    for (const forged of ['A'.repeat(32), 'short', '', null, `${'a'.repeat(31)}!`, 'x'.repeat(33)]) expect(await spendTicket(forged)).toBeNull();
  });

  it(`allows ${TICKETS_PER_MINUTE} tickets a minute per session, then 429 until the minute is out`, async () => {
    webMember();
    for (let i = 0; i < TICKETS_PER_MINUTE; i++) expect((await issueTicket(REQ)).ok).toBe(true);
    expect(await issueTicket(REQ)).toMatchObject({ ok: false, status: 429 });
    clock += 60_001;
    expect((await issueTicket(REQ)).ok).toBe(true);
  });

  it('admin topics: a web GLOBAL_ADMIN holding a claim; not one without a claim, nor a member holding claims', async () => {
    webMember();
    mockUser.mockResolvedValue({ id: 'u1', role: 'GLOBAL_ADMIN' });
    mockPermissions.mockResolvedValue({ allowedClaims: ['system_admin_portal:users:read'] });
    expect(await grantOf()).toMatchObject({ admin: true, orgIds: [], siteIds: [] });
    mockPermissions.mockResolvedValue({ allowedClaims: [] });
    expect(await grantOf()).toMatchObject({ admin: false, orgIds: ['o1'] });
    mockUser.mockResolvedValue({ id: 'u1', role: 'USER' });
    mockPermissions.mockResolvedValue({ allowedClaims: ['system_admin_portal:users:read'] });
    expect(await grantOf()).toMatchObject({ admin: false });
  });

  it('admin topics in the app: only a session the admin workspace admits (a live passkey), named by its device', async () => {
    mockSession.mockResolvedValue({ userId: 'u1', method: 'password', channel: 'mobile', deviceId: 'dev1' });
    mockUser.mockResolvedValue({ id: 'u1', role: 'GLOBAL_ADMIN' });
    mockPermissions.mockResolvedValue({ allowedClaims: ['system_admin_portal:mobile_admin:access'] });
    mockOrgs.mockResolvedValue([]);
    mockMobileAccess.mockResolvedValue({ kind: 'ok', access: 'passkey_required' });
    const without = await grantOf();
    expect(without).toMatchObject({ admin: false, sessionKey: 'd-dev1' });
    expect(mockToken).not.toHaveBeenCalled();
    mockMobileAccess.mockResolvedValue({ kind: 'ok', access: 'granted' });
    expect(await grantOf()).toMatchObject({ admin: true, sessionKey: 'd-dev1' });
  });
});

describe('what a socket may hear', () => {
  const member: LiveGrant = { userId: 'u1', sessionKey: 'k', admin: false, orgIds: ['o1'], siteIds: ['w1'] };
  const admin: LiveGrant = { ...member, admin: true, orgIds: [], siteIds: [] };

  it('a member: their own organizations, websites and topics', async () => {
    for (const t of ['org:o1', 'org:o1:team', 'site:w1', 'site:w1:build', 'notifications', 'profile', 'devices']) expect(await mayHear(member, t, noAddition)).toBe(true);
  });

  it('a member: not another organization’s, nor admin topics, nor anyone’s user or control topics', async () => {
    for (const t of ['org:o2', 'org:o2:team', 'org:o10', 'site:w2:build', 'admin:jobs', 'admin:user:u1', 'user:u1:notifications', 'user:u2:notifications', 'control:session-ended:k', 'control:access-changed:u1', 'org', 'Org:o1', 'org:o1 ', 'secrets'])
      expect(await mayHear(member, t, noAddition)).toBe(false);
  });

  it('a member: an addition only when it belongs to one of their organizations', async () => {
    const lookup = jest.fn(async (id: string) => (id === 'a1' ? 'o1' : id === 'a2' ? 'o2' : null));
    expect(await mayHear(member, 'addition:a1', lookup)).toBe(true);
    expect(await mayHear(member, 'addition:a2', lookup)).toBe(false);
    expect(await mayHear(member, 'addition:a3', lookup)).toBe(false);
    expect(await mayHear(member, 'addition:a4', async () => Promise.reject(new Error('db down')))).toBe(false);
  });

  it('an admin: admin, organization, website and addition topics, but still no one’s user or control topics', async () => {
    const lookup = jest.fn(noAddition);
    for (const t of ['admin:jobs', 'admin:user:u9', 'org:o9:billing', 'site:w9', 'addition:a9', 'notifications']) expect(await mayHear(admin, t, lookup)).toBe(true);
    for (const t of ['user:u9:notifications', 'control:session-ended:k', 'control:access-changed:u9', 'other:x']) expect(await mayHear(admin, t, lookup)).toBe(false);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('looks an addition up by its id alone', async () => {
    mockAddition.mockResolvedValue({ organizationId: 'o1' });
    expect(await additionOrganization('a1')).toBe('o1');
    expect(mockAddition).toHaveBeenCalledWith({ where: { id: 'a1' }, select: { organizationId: true } });
  });
});

it('a ticket store that fails says so ("unavailable"), never taken for a bad ticket', async () => {
  setTicketStoreForTests({
    put: async () => undefined,
    take: async () => {
      throw new Error('ECONNREFUSED');
    },
    count: async () => 1,
  });
  expect(await spendTicket('A'.repeat(32))).toBe('unavailable');
  expect(await spendTicket('short')).toBeNull();
});
