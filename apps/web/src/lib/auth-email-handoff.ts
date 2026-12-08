/**
 * Carries the email someone typed from one sign-in page to the next (login →
 * forgot password, reset done → login), so they never type it twice. Session
 * storage rather than the URL: an address in a query string ends up in
 * browser history and server logs. Browser only; every call tolerates storage
 * being unavailable (private modes, disabled storage).
 */

const KEY = 'campaignsites:auth-email';

export function rememberAuthEmail(email: string): void {
  try {
    const value = email.trim();
    if (value) window.sessionStorage.setItem(KEY, value);
  } catch {
    // Prefilling is a convenience; nothing breaks without it.
  }
}

export function recallAuthEmail(): string {
  try {
    return window.sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}
