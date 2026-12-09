import type { CSSProperties, ReactNode } from 'react';
import {
  assetIdOf,
  donateLink,
  MEDIA_WIDTHS,
  mediaPath,
  ratioToken,
  ratioValue,
  type Background,
  type Cta,
  type MediaFormat,
  type MediaRef,
  type SectionStyle,
} from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon } from './icons';
import { isPlaceholder, Placeholder } from './placeholders';

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

export function Section({
  type,
  variant,
  style,
  defaultBg = 'surface',
  id,
  children,
  bleed,
  lang,
}: {
  type: string;
  variant: string;
  /** SEO-5: a section in another language than the site's (platform text on a Spanish site). */
  lang?: string;
  style?: SectionStyle;
  defaultBg?: Background;
  id?: string;
  children: ReactNode;
  /** Skip the centered container (full-bleed variants manage their own width). */
  bleed?: boolean;
}) {
  return (
    <section
      id={id}
      lang={lang}
      className={cx('cs-section', `cs-${type}`, `cs-${type}--${variant}`)}
      data-bg={style?.background ?? defaultBg}
      data-align={style?.align ?? undefined}
    >
      {bleed ? children : <div className="cs-container">{children}</div>}
    </section>
  );
}

export function Eyebrow({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p className="cs-eyebrow">{children}</p>;
}

/** SEO-13: the tag of a section heading: h1 for the first one on a page without a hero, else h2. */
export function useHeadingTag(): 'h1' | 'h2' {
  const lead = useSite().lead;
  if (lead?.pending) {
    lead.pending = false;
    return 'h1';
  }
  return 'h2';
}

/** A section's heading (SEO-13: the page's h1 when it opens a page without a hero). */
export function SectionHeading({ className = 'cs-h2', children }: { className?: string; children: ReactNode }) {
  const Tag = useHeadingTag();
  return <Tag className={className}>{children}</Tag>;
}

export function SectionHead({
  eyebrow,
  heading,
  intro,
  as: Tag = 'h2',
  className,
}: {
  eyebrow?: ReactNode;
  heading?: ReactNode;
  intro?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
}) {
  const lead = useSite().lead;
  if (!heading && !intro && !eyebrow) return null;
  let Level = Tag;
  if (heading && Tag === 'h2' && lead?.pending) {
    lead.pending = false;
    Level = 'h1';
  }
  return (
    <header className={cx('cs-head', className)}>
      <Eyebrow>{eyebrow}</Eyebrow>
      {heading && <Level className="cs-h2">{heading}</Level>}
      {intro && <p className="cs-lede">{intro}</p>}
    </header>
  );
}

export function useCtaHref(cta: Pick<Cta, 'target' | 'href'>): { href: string; external: boolean } {
  const site = useSite();
  let href: string;
  switch (cta.target) {
    case 'donate':
      href = site.donateUrl ? donateLink(site.donateUrl, { refcode: site.refcode }) : (cta.href ?? '/donate');
      break;
    case 'volunteer':
      href = site.volunteerHref ?? cta.href ?? '/volunteer';
      break;
    default:
      href = cta.href ?? '#';
  }
  return { href, external: /^https?:/.test(href) };
}

export function Button({
  cta,
  kind = 'primary',
  size,
  className,
  icon,
}: {
  cta: Pick<Cta, 'label' | 'target' | 'href'>;
  kind?: 'primary' | 'secondary' | 'ghost';
  size?: 'lg';
  className?: string;
  icon?: boolean;
}) {
  const { href, external } = useCtaHref(cta);
  return (
    <a
      className={cx('cs-btn', `cs-btn--${kind}`, size && `cs-btn--${size}`, className)}
      href={href}
      {...(external ? { rel: 'noopener noreferrer' } : {})}
      data-cta={cta.target}
    >
      <span>{cta.label}</span>
      {(icon || kind === 'ghost') && <Icon name="arrow" size={18} />}
    </a>
  );
}

export function Media({
  media,
  ratio,
  className,
  fit = 'cover',
  priority,
  eager,
  sizes,
}: {
  media?: MediaRef;
  ratio?: string;
  className?: string;
  fit?: 'cover' | 'contain';
  /** The page's main image: loaded first, at high priority. */
  priority?: boolean;
  /** Loaded at once, at normal priority (SEO-16: the header logo, above the fold on every page). */
  eager?: boolean;
  sizes?: string;
}) {
  const site = useSite();
  if (!media) return null;
  const style: CSSProperties & Record<string, string> = {};
  if (ratio) style.aspectRatio = ratio;
  if (media.focal) style['--focal'] = `${media.focal.x * 100}% ${media.focal.y * 100}%`;
  const decorative = media.alt === '';
  return (
    <figure
      className={cx('cs-media', `cs-media--${fit}`, media.kind && `cs-media--${media.kind}`, className)}
      data-treatment={media.kind === 'logo' ? 'natural' : site.treatment}
      style={style}
      {...(isPlaceholder(media.src) ? { role: decorative ? undefined : 'img', 'aria-label': decorative ? undefined : media.alt, 'aria-hidden': decorative || undefined } : {})}
    >
      {isPlaceholder(media.src) ? (
        <Placeholder src={media.src} />
      ) : assetIdOf(media.src) ? (
        <AssetPicture media={media} id={assetIdOf(media.src)!} ratio={ratio} fit={fit} priority={priority} eager={eager} sizes={sizes} base={site.mediaBase} />
      ) : (
        <img
          src={site.resolveAsset(media.src)}
          alt={media.alt}
          {...(media.width && media.height ? { width: media.width, height: media.height } : {})}
          loading={priority || eager ? 'eager' : 'lazy'}
          decoding="async"
          {...(priority ? { fetchPriority: 'high' } : {})}
          sizes={sizes}
        />
      )}
    </figure>
  );
}

/**
 * An uploaded image (PW-114): AVIF and WebP sources with a JPEG fallback, each
 * a srcset of widths up to the original's, cropped server-side to the slot's
 * ratio around the focal point. Width and height attributes reserve the space.
 */
function AssetPicture({
  media,
  id,
  ratio,
  fit,
  priority,
  eager,
  sizes = '(max-width: 900px) 100vw, 50vw',
  base,
}: {
  media: MediaRef;
  id: string;
  ratio?: string;
  fit: 'cover' | 'contain';
  priority?: boolean;
  eager?: boolean;
  sizes?: string;
  base: string;
}) {
  // Logos and "contain" slots keep the whole image; cover slots get a real crop.
  const token = fit === 'contain' || media.kind === 'logo' ? 'orig' : ratioToken(ratio);
  const focal = media.focal ?? { x: 0.5, y: 0.4 };
  const fx = Math.round(focal.x * 100);
  const fy = Math.round(focal.y * 100);
  const max = media.width ?? MEDIA_WIDTHS[MEDIA_WIDTHS.length - 1];
  const widths = MEDIA_WIDTHS.filter((w) => w <= max);
  if (!widths.length) widths.push(MEDIA_WIDTHS[0]);
  const set = (format: MediaFormat) => widths.map((w) => `${mediaPath(base, { id, ratio: token, fx, fy, width: w, format })} ${w}w`).join(', ');
  const r = ratioValue(token) ?? (media.width && media.height ? media.width / media.height : null);
  const w = widths[widths.length - 1];
  const dims = r ? { width: w, height: Math.round(w / r) } : {};
  return (
    <picture>
      <source type="image/avif" srcSet={set('avif')} sizes={sizes} />
      <source type="image/webp" srcSet={set('webp')} sizes={sizes} />
      <img
        src={mediaPath(base, { id, ratio: token, fx, fy, width: widths[Math.min(2, widths.length - 1)], format: 'jpeg' })}
        srcSet={set('jpeg')}
        sizes={sizes}
        alt={media.alt}
        {...dims}
        loading={priority || eager ? 'eager' : 'lazy'}
        decoding="async"
        {...(priority ? { fetchPriority: 'high' } : {})}
      />
    </picture>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Dates render as written, in the event's own local time. We read the ISO
 * string rather than converting through the server's time zone, so a build in
 * UTC and a preview in a browser show the same thing.
 */
export function parseLocal(iso: string) {
  const [, y, mo, d, h = '0', mi = '0'] = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso) ?? [];
  const year = Number(y);
  const month = Number(mo) - 1;
  const day = Number(d);
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  const hour = Number(h);
  const minute = Number(mi);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return {
    year,
    month,
    day,
    weekday: WEEKDAYS[weekday],
    monthShort: MONTHS[month],
    monthLong: MONTHS_LONG[month],
    time: `${h12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`,
  };
}

export const formatDate = (iso: string) => {
  const d = parseLocal(iso);
  return `${d.monthLong} ${d.day}, ${d.year}`;
};
export const formatShortDate = (iso: string) => {
  const d = parseLocal(iso);
  return `${d.monthShort} ${d.day}`;
};

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

export const formatMoney = (n: number) =>
  n >= 1000000 ? `$${(n / 1000000).toFixed(n % 1000000 ? 1 : 0)}M` : `$${n.toLocaleString('en-US')}`;

export function Prose({ paragraphs, className }: { paragraphs: string[]; className?: string }) {
  return (
    <div className={cx('cs-prose', className)}>
      {paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}
