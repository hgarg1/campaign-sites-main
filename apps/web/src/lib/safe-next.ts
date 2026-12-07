/**
 * Where to go after logging in: `?next=` if it is a path on this site (an
 * invite link, PW-316), never another origin.
 */
export function safeNext(search: string): string | null {
  const next = new URLSearchParams(search).get('next');
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f\u007f]/.test(next)) return null;
  return next;
}
