/**
 * BILL-8: reading a plan refusal on the client. A gated route answers 402
 * `{ error, reason, upgrade? }` (plan_limit, plan_feature, billing_lapsed, free_plan); builds
 * and AI answer 429 when the month's builds or AI budget are used. Hooks throw a
 * PlanRefusalError for these, so a page can show an UpgradePrompt instead of a
 * red line. Safe to import from client code (no server imports).
 */

export const PLAN_REFUSAL_REASONS = ['plan_limit', 'plan_feature', 'billing_lapsed', 'free_plan', 'build_quota_exceeded', 'llm_budget_exceeded'] as const;
export type PlanRefusalReason = (typeof PLAN_REFUSAL_REASONS)[number];

export interface PlanRefusal {
  error: string;
  reason: PlanRefusalReason;
  upgrade?: { limit?: string; feature?: string; needs: string | null };
  /** The plan is the paying organization's, so only it can change it. */
  billedThrough?: boolean;
}

const REASONS: ReadonlySet<string> = new Set(PLAN_REFUSAL_REASONS);

/** The refusal in a response body, or null when the body is some other error. */
export function planRefusal(body: unknown): PlanRefusal | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.reason !== 'string' || !REASONS.has(b.reason) || typeof b.error !== 'string' || !b.error) return null;
  const u = b.upgrade && typeof b.upgrade === 'object' ? (b.upgrade as Record<string, unknown>) : null;
  return {
    error: b.error,
    reason: b.reason as PlanRefusalReason,
    ...(u
      ? {
          upgrade: {
            ...(typeof u.limit === 'string' ? { limit: u.limit } : {}),
            ...(typeof u.feature === 'string' ? { feature: u.feature } : {}),
            needs: typeof u.needs === 'string' ? u.needs : null,
          },
        }
      : {}),
    ...(b.billedThrough === true ? { billedThrough: true } : {}),
  };
}

export class PlanRefusalError extends Error {
  constructor(readonly refusal: PlanRefusal) {
    super(refusal.error);
    this.name = 'PlanRefusalError';
  }
}

/** The error to throw for a failed response: a PlanRefusalError, else the server's message. */
export function responseError(body: unknown, status: number, fallback = 'Something went wrong. Try again.'): Error {
  const refusal = planRefusal(body);
  if (refusal) return new PlanRefusalError(refusal);
  const message = body && typeof body === 'object' ? (body as Record<string, unknown>).error : null;
  return new Error(typeof message === 'string' && message ? message : status ? fallback : 'Check your connection and try again.');
}

export const refusalOf = (e: unknown): PlanRefusal | null => (e instanceof PlanRefusalError ? e.refusal : null);

/** What to show for a failure: the server's message, or plain words for a network failure. */
export function errorText(e: unknown, fallback: string): string {
  if (e instanceof TypeError || (e instanceof Error && /failed to fetch|networkerror|load failed/i.test(e.message))) {
    return 'Check your connection and try again.';
  }
  return e instanceof Error && e.message ? e.message : fallback;
}
