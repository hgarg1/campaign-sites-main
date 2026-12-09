/**
 * SEO-30: blog cover images go through next/image (resized, modern formats,
 * lazy below the fold) when their host is one next.config.js allows; any other
 * host renders as a plain <img> rather than failing the page. Keep this list
 * and `images.remotePatterns` in next.config.js the same (a test checks).
 */
export const COVER_IMAGE_HOSTS = ['images.unsplash.com', 'picsum.photos'] as const;

export function optimizableCover(src: string): boolean {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && (COVER_IMAGE_HOSTS as readonly string[]).includes(url.hostname);
  } catch {
    return false;
  }
}
