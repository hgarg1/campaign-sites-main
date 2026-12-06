import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/forms/[kind]/route';

function post(host: string, body: string, headers: Record<string, string> = {}) {
  return new NextRequest(`https://${host}/api/forms/updates`, {
    method: 'POST',
    headers: { host, 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '203.0.113.9, 10.0.0.1', ...headers },
    body,
  });
}
const params = Promise.resolve({ kind: 'updates' });

describe('POST /api/forms/[kind] (PW-116)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv('RENDERER_SECRET', 'test-secret');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('WEB_ORIGIN', 'https://web.test');
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('forwards the site from the host, never the raw IP, and lands on /thanks', async () => {
    const res = await POST(post('jordan.campaign-sites.com', 'email=a%40b.co&zip=12345&interests=x&interests=y', { referer: 'https://jordan.campaign-sites.com/join' }), { params });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://jordan.campaign-sites.com/thanks');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://web.test/api/render/forms');
    expect(init.headers.authorization).toBe('Bearer test-secret');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ slug: 'jordan', kind: 'updates', pagePath: '/join', fields: { email: 'a@b.co', zip: '12345', interests: ['x', 'y'] } });
    expect(body.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(init.body).not.toContain('203.0.113.9');
  });

  it('sends custom domains by host and failures to /form-problem', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 422 }));
    const res = await POST(post('averyforsenate.com', 'email=x'), { params });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).host).toBe('averyforsenate.com');
    expect(res.headers.get('location')).toBe('https://averyforsenate.com/form-problem');
  });

  it('refuses posts from other sites, and never sends from previews', async () => {
    const cross = await POST(post('jordan.campaign-sites.com', 'email=x', { origin: 'https://evil.example' }), { params });
    expect(cross.status).toBe(403);
    const preview = await POST(post('clx1a2b3c4d5e6f7g8h9i0j1k.preview.campaign-sites.com', 'email=x'), { params });
    expect(preview.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/forms/[kind] landing pages (PW-218, PW-219)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv('RENDERER_SECRET', 'test-secret');
    vi.stubEnv('VERCEL_ENV', 'production');
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('lands a supporter-wall message on the page that says it will be reviewed', async () => {
    const res = await POST(post('jordan.campaign-sites.com', 'name=Dana&message=Hi%20there'), { params: Promise.resolve({ kind: 'supporterWall' }) });
    expect(res.headers.get('location')).toBe('https://jordan.campaign-sites.com/message-received');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ kind: 'supporterWall', fields: { name: 'Dana', message: 'Hi there' } });
  });

  it('refuses kinds that do not exist without asking the web app', async () => {
    const res = await POST(post('jordan.campaign-sites.com', 'x=1'), { params: Promise.resolve({ kind: 'toString' }) });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
