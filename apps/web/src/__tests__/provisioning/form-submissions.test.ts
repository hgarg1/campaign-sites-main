/**
 * @jest-environment node
 */

const db = {
  website: { findUnique: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  formSubmission: { count: jest.fn(), create: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));

import { NextRequest } from 'next/server';
import { consentHash, siteSpec, type SiteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { checkSubmission, toCsv } from '@/lib/form-submissions';
import { memberRoleAllows } from '@/lib/member-policy';
import { POST } from '@/app/api/render/forms/route';

const EMAIL = 'You agree to get email from Avery for Senate.';
const SMS = 'Text me updates. Msg & data rates may apply. Reply STOP to opt out.';
const s = sampleSections('INDEPENDENT');
const signup = (formKind: string, extra: Record<string, unknown> = {}) => ({
  type: 'signup',
  variant: 'card',
  content: { heading: 'Join', formKind, submitLabel: 'Sign up', consent: { email: EMAIL, sms: SMS }, ...extra },
});
const spec: SiteSpec = siteSpec.parse(sampleSite('INDEPENDENT', [s['hero.statement'], signup('volunteer', { interests: ['Canvassing', 'Phone banking'] })] as never));
const C = consentHash(EMAIL);
const CS = consentHash(SMS);
const good = { firstName: ' Jo ', lastName: 'Avery', email: 'Jo@Example.ORG', zip: '12345', _c: C };

describe('checkSubmission (PW-116)', () => {
  it('keeps only the fixed fields, cleaned, with the live consent wording', () => {
    const r = checkSubmission(spec, 'volunteer', { ...good, isAdmin: 'true', notes: 'x' });
    expect(r).toEqual({ ok: true, fields: { firstName: 'Jo', lastName: 'Avery', email: 'jo@example.org', zip: '12345' }, emailConsentText: EMAIL, smsConsentText: null });
  });

  it('drops bots quietly and refuses forms the site does not have', () => {
    expect(checkSubmission(spec, 'volunteer', { ...good, website: 'http://spam' })).toEqual({ ok: true, dropped: true });
    expect(checkSubmission(spec, 'contact', { name: 'x', email: 'a@b.co', message: 'hi', _c: C })).toMatchObject({ ok: false, status: 404 });
  });

  it('rejects bad values, stale consent and unlisted interests', () => {
    const r = checkSubmission(spec, 'volunteer', { ...good, email: 'nope', zip: '123', phone: '12', _c: 'deadbeef', interests: ['Canvassing', 'Hacking'] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.path).sort()).toEqual(['consent', 'email', 'interests', 'phone', 'zip']);
    expect(checkSubmission(spec, 'volunteer', { ...good, firstName: 'x'.repeat(500) })).toMatchObject({ ok: false, status: 400 });
  });

  it('stores SMS consent only when ticked, with a phone, against the shown wording', () => {
    const r = checkSubmission(spec, 'volunteer', { ...good, phone: '(555) 123-4567', smsConsent: 'yes', _cs: CS, interests: ['Canvassing'] });
    expect(r).toMatchObject({ ok: true, smsConsentText: SMS, fields: { phone: '5551234567', interests: ['Canvassing'] } });
    expect(checkSubmission(spec, 'volunteer', { ...good, smsConsent: 'yes', _cs: CS })).toMatchObject({ ok: false });
    expect(checkSubmission(spec, 'volunteer', { ...good, phone: '5551234567', smsConsent: 'yes', _cs: 'stale' })).toMatchObject({ ok: false });
  });
});

describe('toCsv', () => {
  it('quotes every cell and defuses spreadsheet formulas', () => {
    expect(toCsv([['a', '=HYPERLINK("x")', null, 3, '-1+1', 'say "hi"']])).toBe(`"a","'=HYPERLINK(""x"")","","3","'-1+1","say ""hi"""\r\n`);
  });
});

describe('submissions permissions', () => {
  it('are not in the MEMBER defaults, only granted', () => {
    expect(memberRoleAllows({ role: 'MEMBER' }, 'submissions', 'read')).toBe(false);
    expect(memberRoleAllows({ role: 'MEMBER', customRole: { permissions: [{ resource: 'submissions', actions: ['read'] }] } }, 'submissions', 'read')).toBe(true);
    expect(memberRoleAllows({ role: 'ADMIN' }, 'submissions', 'export')).toBe(true);
  });
});

describe('POST /api/render/forms', () => {
  const SECRET = 'r'.repeat(40);
  const saved = process.env.RENDERER_SECRET;
  const req = (body: unknown, auth = `Bearer ${SECRET}`) =>
    new NextRequest('https://web.test/api/render/forms', { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const body = { slug: 'jordan', kind: 'volunteer', fields: good, ipHash: 'a'.repeat(64), pagePath: '/join', userAgent: 'UA' };

  beforeEach(() => {
    process.env.RENDERER_SECRET = SECRET;
    jest.resetAllMocks();
    db.website.findUnique.mockImplementation(({ where }: { where: { slug?: string; id?: string } }) =>
      where.slug ? { id: 'w1' } : { id: 'w1', mode: 'NORMAL', liveRelease: { id: 'rel1', spec } },
    );
    db.formSubmission.count.mockResolvedValue(0);
    db.formSubmission.create.mockResolvedValue({});
  });
  afterEach(() => {
    process.env.RENDERER_SECRET = saved;
  });

  it('needs the renderer secret', async () => {
    expect((await POST(req(body, 'Bearer nope'))).status).toBe(401);
  });

  it('stores a valid submission against the live release', async () => {
    const res = await POST(req(body));
    expect(res.status).toBe(201);
    expect(db.formSubmission.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ websiteId: 'w1', releaseId: 'rel1', kind: 'volunteer', emailConsentText: EMAIL, smsConsentText: null, smsConsentAt: null, ipHash: 'a'.repeat(64), pagePath: '/join' }),
    });
  });

  it('refuses sites that are not live and normal, and inactive domains', async () => {
    db.website.findUnique.mockImplementation(({ where }: { where: { slug?: string } }) => (where.slug ? { id: 'w1' } : { id: 'w1', mode: 'MAINTENANCE', liveRelease: { id: 'r', spec } }));
    expect((await POST(req(body))).status).toBe(404);
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'PENDING' });
    expect((await POST(req({ ...body, slug: undefined, host: 'averyforsenate.com' }))).status).toBe(404);
    expect(db.formSubmission.create).not.toHaveBeenCalled();
  });

  it('rate-limits per visitor, and stores nothing for bots', async () => {
    db.formSubmission.count.mockResolvedValueOnce(5).mockResolvedValueOnce(5);
    expect((await POST(req(body))).status).toBe(429);
    expect((await POST(req({ ...body, fields: { ...good, website: 'x' } }))).status).toBe(200);
    expect(db.formSubmission.create).not.toHaveBeenCalled();
  });

  it('answers bad submissions with the issues', async () => {
    const res = await POST(req({ ...body, fields: { ...good, email: 'x' } }));
    expect(res.status).toBe(400);
    expect((await res.json()).issues[0].path).toBe('email');
  });
});
