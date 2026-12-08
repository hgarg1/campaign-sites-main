import { ApiError, OFFLINE_MESSAGE, createApi } from '@/lib/api';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('the API client', () => {
  it('sends the session token as a bearer header, and JSON', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, { ok: true }));
    const api = createApi({ baseUrl: 'https://campaign-sites.com/', getToken: () => 'tok123', fetchImpl });
    await api.post('/api/mobile/push-token', { token: 'x' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://campaign-sites.com/api/mobile/push-token');
    expect(init.headers.authorization).toBe('Bearer tok123');
    expect(init.headers['content-type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ token: 'x' });
  });

  it('sends no token when signed out, or when a sign-in call says so', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, {}));
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => 'tok', fetchImpl });
    await api.post('/api/mobile/auth/login', {}, { token: null });
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBeUndefined();
  });

  it('only calls API paths on the configured server', async () => {
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => null, fetchImpl: jest.fn() });
    await expect(api.get('https://evil.test/api/x')).rejects.toThrow('Not an API path');
    await expect(api.get('//evil.test/api/x')).rejects.toThrow('Not an API path');
  });

  it('turns a server error into its message and code, with retry-after', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(429, { error: 'Too many attempts. Try again in 5 minutes.', code: 'throttled' }, { 'retry-after': '300' }));
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => null, fetchImpl });
    const e = await api.post('/api/mobile/auth/login').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ message: 'Too many attempts. Try again in 5 minutes.', status: 429, code: 'throttled', retryAfterSeconds: 300 });
  });

  it('says plainly when the server cannot be reached', async () => {
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => null, fetchImpl: jest.fn().mockRejectedValue(new TypeError('Network request failed')) });
    await expect(api.get('/api/auth/me')).rejects.toMatchObject({ status: 0, code: 'offline', message: OFFLINE_MESSAGE });
  });

  it('reports an ended session only for a call that carried a token', async () => {
    const onSessionEnded = jest.fn();
    const fetchImpl = jest.fn().mockImplementation(async () => json(401, { error: 'Not authenticated' }));
    let token: string | null = 'tok';
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => token, fetchImpl, onSessionEnded });
    await expect(api.get('/api/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    // With the token the call carried, so a late answer cannot end a newer session.
    expect(onSessionEnded).toHaveBeenCalledWith('tok');
    token = null;
    await expect(api.post('/api/mobile/auth/login')).rejects.toMatchObject({ status: 401 });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('gives a generic message when the error body is not JSON', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response('<html>oops</html>', { status: 502 }));
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => null, fetchImpl });
    await expect(api.get('/api/auth/me')).rejects.toMatchObject({ status: 502, message: 'Something went wrong on our side. Try again in a moment.' });
  });

  it('says a bare "Internal server error" in words a person can act on, and keeps a route’s own message', async () => {
    const reply = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(reply(500, 'Internal server error'))
      .mockResolvedValueOnce(reply(422, 'Replace the template text and placeholder images before publishing'))
      .mockResolvedValueOnce(reply(400, 'Internal server error'));
    const api = createApi({ baseUrl: 'https://x.test', getToken: () => null, fetchImpl });
    await expect(api.post('/api/x/publish')).rejects.toMatchObject({ status: 500, message: 'Something went wrong on our side. Try again in a moment.' });
    await expect(api.post('/api/x/publish')).rejects.toMatchObject({ status: 422, message: 'Replace the template text and placeholder images before publishing' });
    await expect(api.post('/api/x/publish')).rejects.toMatchObject({ status: 400, message: 'Something went wrong (400). Try again.' });
  });
});
