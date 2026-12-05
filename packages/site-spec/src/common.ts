import { z } from 'zod';

/** Trimmed text with a hard length limit. Every text field in the spec goes through this. */
export const text = (max: number, min = 1) => z.string().trim().min(min).max(max);

/** ISO date (YYYY-MM-DD). */
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

/** ISO date-time with offset or Z. */
export const isoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, 'Expected an ISO date-time');

const httpUrl = z
  .string()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Expected an http(s) URL')
  // Tells the editor (describeSchema) this is a URL: the refinement hides the format from it.
  .describe('format:url');

/** A link inside the site ("/issues") or an absolute http(s) URL. Never javascript:, data:, etc. */
export const href = z.union([z.string().regex(/^\/[A-Za-z0-9\-._~/#?=&%]*$/, 'Expected a site path'), httpUrl]);

/** The hostname, or null for a value that is not a URL (the URL check reports that; refinements still run). */
function hostOf(v: string): string | null {
  try {
    return new URL(v).hostname;
  } catch {
    return null;
  }
}

export const DONATION_HOSTS = ['secure.actblue.com', 'secure.winred.com', 'secure.anedot.com'] as const;

/** Donate links may only point at an allow-listed processor. */
export const donateUrl = httpUrl.refine((v) => {
  const host = hostOf(v);
  return host === null || (DONATION_HOSTS as readonly string[]).includes(host);
}, `Donate links must point to ${DONATION_HOSTS.join(', ')}`);

/** Voting logistics may only link to official election sources. */
export const officialUrl = httpUrl.refine((v) => {
  const host = hostOf(v);
  return host === null || host.endsWith('.gov') || host.endsWith('.us');
}, 'Voting information must link to an official election source (.gov or .us)');

export const MEDIA_KINDS = ['portrait', 'cutout', 'landscape', 'square', 'logo'] as const;

/** A reference to an uploaded image. `src` is an asset key the image pipeline resolves. */
export const mediaRef = z.object({
  src: text(300),
  alt: z.string().trim().max(200),
  kind: z.enum(MEDIA_KINDS).optional(),
  /** Focal point used for crops, 0–1 from top-left. */
  focal: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  /** Intrinsic size of an uploaded asset, so pages reserve space before it loads. */
  width: z.number().int().positive().max(20000).optional(),
  height: z.number().int().positive().max(20000).optional(),
});
export type MediaRef = z.infer<typeof mediaRef>;

export const CTA_TARGETS = ['donate', 'volunteer', 'page', 'external', 'anchor'] as const;

export const cta = z.object({
  label: text(28),
  target: z.enum(CTA_TARGETS),
  /** Required for page/external/anchor; donate and volunteer resolve from site config. */
  href: href.optional(),
});
export type Cta = z.infer<typeof cta>;

export const BACKGROUNDS = ['surface', 'alt', 'brand', 'deep', 'accent'] as const;
export type Background = (typeof BACKGROUNDS)[number];

export const sectionStyle = z
  .object({
    background: z.enum(BACKGROUNDS).optional(),
    align: z.enum(['start', 'center']).optional(),
  })
  .strict();
export type SectionStyle = z.infer<typeof sectionStyle>;

export const ICONS = [
  'home',
  'school',
  'health',
  'transit',
  'jobs',
  'environment',
  'safety',
  'seniors',
  'veterans',
  'farm',
  'water',
  'tax',
  'democracy',
  'family',
  'small-business',
  'broadband',
  'calendar',
  'pin',
  'mail',
  'phone',
  'check',
  'arrow',
  'play',
  'quote',
  'users',
  'star',
  'ballot',
  'heart',
  'download',
  'clock',
] as const;
export type IconName = (typeof ICONS)[number];

export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'youtube', 'tiktok', 'threads', 'bluesky', 'linkedin'] as const;

export const social = z.object({ network: z.enum(SOCIAL_NETWORKS), href: httpUrl });
