/**
 * The reason an admin action in the app asks for (MOB-31 on): at least 10
 * characters, as the web asks for a device sign-out, trimmed and capped as
 * on the web. Kept in the audit entry.
 */
import { MAX_JUSTIFICATION } from './admin-passkeys';

export const MIN_JUSTIFICATION = 10;

/** The reason given, trimmed and capped; null when missing or too short. */
export function readReason(body: unknown): string | null {
  const value = (body as { justification?: unknown } | null)?.justification;
  if (typeof value !== 'string') return null;
  const reason = value.trim().slice(0, MAX_JUSTIFICATION);
  return reason.length >= MIN_JUSTIFICATION ? reason : null;
}
