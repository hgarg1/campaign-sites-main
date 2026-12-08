/**
 * The app's one way to call the web API: JSON, with the session token as
 * `Authorization: Bearer`. The server is the security boundary
 * (docs/MOBILE_APP_PLAN.md §2.1); this only carries the token and turns every
 * failure into an ApiError with a message that can be shown as it is.
 */

export class ApiError extends Error {
  /** 0 when the server could not be reached. */
  readonly status: number;
  readonly code?: string;
  readonly retryAfterSeconds?: number;
  constructor(message: string, status: number, code?: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const OFFLINE_MESSAGE = 'Can’t reach CampaignSites. Check your connection and try again.';

export type ApiOptions = {
  baseUrl: string;
  /** The session token, or null when signed out. */
  getToken: () => string | null;
  /** Called with the token a call carried when the server says that session has ended (401). */
  onSessionEnded?: (token: string) => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type Api = {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown, opts?: { token?: string | null }): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  /** DELETE; a 204 resolves to null. */
  del<T = null>(path: string): Promise<T>;
};

export function createApi(options: ApiOptions): Api {
  const doFetch = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  async function request<T>(method: string, path: string, body?: unknown, tokenOverride?: string | null): Promise<T> {
    if (!path.startsWith('/api/')) throw new Error(`Not an API path: ${path}`);
    const token = tokenOverride === undefined ? options.getToken() : tokenOverride;
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new ApiError(OFFLINE_MESSAGE, 0, 'offline');
    } finally {
      clearTimeout(timer);
    }

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      if (res.status === 401 && token) options.onSessionEnded?.(token);
      // Many routes answer a server fault with the bare "Internal server error": say it in words a person can act on.
      const said = typeof data?.error === 'string' && !/^internal server error\.?$/i.test(data.error) ? data.error : null;
      const message = said ?? (res.status >= 500 ? 'Something went wrong on our side. Try again in a moment.' : `Something went wrong (${res.status}). Try again.`);
      const retry = Number(res.headers.get('retry-after'));
      throw new ApiError(message, res.status, typeof data?.code === 'string' ? data.code : undefined, Number.isFinite(retry) && retry > 0 ? retry : undefined);
    }
    return data as T;
  }

  return {
    get: (path) => request('GET', path),
    post: (path, body, opts) => request('POST', path, body ?? {}, opts?.token),
    put: (path, body) => request('PUT', path, body ?? {}),
    patch: (path, body) => request('PATCH', path, body ?? {}),
    del: (path) => request('DELETE', path),
  };
}
