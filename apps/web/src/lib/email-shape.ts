/**
 * Whether typed text looks like a whole email address yet: something, an @,
 * a domain with a dot and at least two letters after it. Only for deciding
 * when to ask the server something as the user types; not validation.
 */
const LOOKS_COMPLETE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function looksLikeCompleteEmail(value: string): boolean {
  return LOOKS_COMPLETE.test(value.trim());
}
