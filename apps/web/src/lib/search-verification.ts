/**
 * SEO-15: a campaign on its own domain needs its own Search Console (and Bing
 * Webmaster) property, and most campaigns cannot add a DNS record. They paste
 * the verification code, or the whole meta tag, and the renderer puts it on
 * the home page.
 */
const CODE = /^[A-Za-z0-9_-]{10,100}$/;

/** The code from what was pasted: the code itself, or a whole <meta ... content="..."> tag. Null when empty; undefined when invalid. */
export function parseVerification(input: unknown): string | null | undefined {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') return undefined;
  const raw = input.trim();
  if (!raw) return null;
  const code = /content\s*=\s*["']([^"']*)["']/i.exec(raw)?.[1]?.trim() ?? raw;
  return CODE.test(code) ? code : undefined;
}
