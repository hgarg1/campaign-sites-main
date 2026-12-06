/**
 * PW-303: the Vercel REST calls behind custom domains. Domains attach to the
 * renderer project (ADR 0001); DNS values always come from Vercel's config
 * endpoint for that project, never from constants.
 *
 * Environment (web project):
 *   VERCEL_API_TOKEN          a token scoped to the team that owns the renderer project
 *   VERCEL_TEAM_ID            that team
 *   RENDERER_VERCEL_PROJECT   the renderer project's id or name
 */

const API = 'https://api.vercel.com';
const TIMEOUT_MS = 10_000;

export interface VercelDomainsConfig {
  token: string;
  teamId: string | null;
  project: string;
}

export function vercelDomainsConfig(env: NodeJS.ProcessEnv = process.env): VercelDomainsConfig | null {
  const token = env.VERCEL_API_TOKEN;
  const project = env.RENDERER_VERCEL_PROJECT;
  if (!token || !project) return null;
  return { token, teamId: env.VERCEL_TEAM_ID || null, project };
}

/** A challenge Vercel asks for when the domain is used by another Vercel account or team. */
export interface VerificationChallenge {
  type: string;
  domain: string;
  value: string;
  reason?: string;
}

export interface ProjectDomain {
  name: string;
  apexName: string;
  verified: boolean;
  redirect?: string | null;
  verification?: VerificationChallenge[];
}

export interface DomainConfig {
  misconfigured: boolean;
  /** Rank-ordered; each entry's value is a list of IPs. */
  recommendedIPv4: Array<{ rank: number; value: string[] }>;
  recommendedCNAME: Array<{ rank: number; value: string }>;
  configuredBy?: string | null;
  acceptedChallenges?: string[];
}

export class VercelApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

export type Fetch = typeof fetch;

async function call<T>(cfg: VercelDomainsConfig, method: string, path: string, opts: { body?: unknown; query?: Record<string, string>; fetchFn?: Fetch } = {}): Promise<T> {
  const url = new URL(path, API);
  if (cfg.teamId) url.searchParams.set('teamId', cfg.teamId);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const res = await (opts.fetchFn ?? fetch)(url, {
    method,
    headers: { authorization: `Bearer ${cfg.token}`, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const err = (json.error ?? {}) as { code?: string; message?: string };
    throw new VercelApiError(res.status, err.code ?? null, err.message ?? `Vercel answered ${res.status}`);
  }
  return json as T;
}

const enc = encodeURIComponent;

export function addProjectDomain(cfg: VercelDomainsConfig, name: string, redirect: string | null, fetchFn?: Fetch): Promise<ProjectDomain> {
  return call(cfg, 'POST', `/v10/projects/${enc(cfg.project)}/domains`, {
    body: { name, ...(redirect ? { redirect, redirectStatusCode: 308 } : {}) },
    fetchFn,
  });
}

export function getProjectDomain(cfg: VercelDomainsConfig, name: string, fetchFn?: Fetch): Promise<ProjectDomain> {
  return call(cfg, 'GET', `/v9/projects/${enc(cfg.project)}/domains/${enc(name)}`, { fetchFn });
}

export function verifyProjectDomain(cfg: VercelDomainsConfig, name: string, fetchFn?: Fetch): Promise<ProjectDomain> {
  return call(cfg, 'POST', `/v9/projects/${enc(cfg.project)}/domains/${enc(name)}/verify`, { fetchFn });
}

export async function removeProjectDomain(cfg: VercelDomainsConfig, name: string, fetchFn?: Fetch): Promise<void> {
  try {
    await call(cfg, 'DELETE', `/v9/projects/${enc(cfg.project)}/domains/${enc(name)}`, { fetchFn });
  } catch (error) {
    // Already gone is what we wanted.
    if (error instanceof VercelApiError && error.status === 404) return;
    throw error;
  }
}

export function getDomainConfig(cfg: VercelDomainsConfig, name: string, fetchFn?: Fetch): Promise<DomainConfig> {
  return call(cfg, 'GET', `/v6/domains/${enc(name)}/config`, { query: { projectIdOrName: cfg.project }, fetchFn });
}

/** Rank 1 of each recommendation, or null when Vercel gave none. */
export function recommended(config: DomainConfig): { ip: string | null; cname: string | null } {
  const byRank = <T extends { rank: number }>(list: T[] | undefined) => [...(list ?? [])].sort((a, b) => a.rank - b.rank)[0];
  const ip = byRank(config.recommendedIPv4)?.value?.[0] ?? null;
  const cname = byRank(config.recommendedCNAME)?.value?.replace(/\.$/, '') ?? null;
  return { ip, cname };
}
