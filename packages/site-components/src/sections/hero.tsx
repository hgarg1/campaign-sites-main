import type { SectionOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Button, daysBetween, formatDate, Media, Section } from '../primitives';

type Hero = SectionOf<'hero'>;

/**
 * PW-239: the headline, with the words the writer chose marked; the direction decides how they look.
 * SEO-13: the eyebrow ("Maria Ruiz for Sheriff") is part of the h1, so the page's main heading
 * names the candidate. The h1 is `display: contents`: eyebrow and headline lay out as before.
 */
function Headline({ c }: { c: Hero['content'] }) {
  const e = c.emphasis;
  const at = e ? c.headline.indexOf(e) : -1;
  const text =
    !e || at < 0 ? (
      c.headline
    ) : (
      <>
        {c.headline.slice(0, at)}
        <em className="cs-mark">{e}</em>
        {c.headline.slice(at + e.length)}
      </>
    );
  return (
    <h1 className="cs-hero-title">
      {c.eyebrow && (
        <>
          <span className="cs-eyebrow">{c.eyebrow}</span>{' '}
        </>
      )}
      <span className="cs-h1">{text}</span>
    </h1>
  );
}

function Ctas({ c }: { c: Hero['content'] }) {
  return (
    <div className="cs-actions">
      <Button cta={c.primaryCta} size="lg" />
      {c.secondaryCta && <Button cta={c.secondaryCta} kind="secondary" size="lg" />}
    </div>
  );
}

function Statement({ s }: { s: Hero }) {
  const c = s.content;
  return (
    <Section type="hero" variant="statement" style={s.style} defaultBg="brand" id={s.id}>
      <div className="cs-hero-statement">
        <Headline c={c} />
        <div className="cs-hero-statement__rule" aria-hidden="true" />
        {c.subhead && <p className="cs-lede">{c.subhead}</p>}
        <Ctas c={c} />
      </div>
    </Section>
  );
}

function SplitPortrait({ s }: { s: Hero }) {
  const c = s.content;
  return (
    <Section type="hero" variant="splitPortrait" style={s.style} defaultBg="surface" id={s.id}>
      <div className="cs-hero-split">
        <div className="cs-hero-split__copy">
          <Headline c={c} />
          {c.subhead && <p className="cs-lede">{c.subhead}</p>}
          <Ctas c={c} />
        </div>
        <div className="cs-hero-split__art">
          <div className="cs-hero-split__shape" aria-hidden="true" />
          <Media media={c.media} ratio="4/5" priority className="cs-hero-split__photo" />
        </div>
      </div>
    </Section>
  );
}

function FullBleed({ s }: { s: Hero }) {
  const c = s.content;
  return (
    <Section type="hero" variant="fullBleed" style={s.style} defaultBg="deep" id={s.id} bleed>
      <div className="cs-hero-bleed">
        <Media media={c.media} priority sizes="100vw" className="cs-hero-bleed__bg" />
        <div className="cs-hero-bleed__scrim" aria-hidden="true" />
        <div className="cs-container cs-hero-bleed__copy">
          <Headline c={c} />
          {c.subhead && <p className="cs-lede">{c.subhead}</p>}
          <Ctas c={c} />
        </div>
      </div>
    </Section>
  );
}

function Collage({ s }: { s: Hero }) {
  const c = s.content;
  const tiles = (c.gallery ?? []).slice(0, 5);
  return (
    <Section type="hero" variant="collage" style={s.style} defaultBg="alt" id={s.id}>
      <div className="cs-hero-collage">
        <div className="cs-hero-collage__copy">
          <Headline c={c} />
          {c.subhead && <p className="cs-lede">{c.subhead}</p>}
          <Ctas c={c} />
        </div>
        <div className="cs-hero-collage__tiles" data-count={tiles.length}>
          {tiles.map((m, i) => (
            <Media key={i} media={m} className={`cs-hero-collage__tile cs-hero-collage__tile--${i + 1}`} priority={i === 0} />
          ))}
        </div>
      </div>
    </Section>
  );
}

function Countdown({ s }: { s: Hero }) {
  const c = s.content;
  const { today } = useSite();
  const days = c.countdownTo ? Math.max(0, daysBetween(today, c.countdownTo)) : 0;
  const weeks = Math.floor(days / 7);
  return (
    <Section type="hero" variant="countdown" style={s.style} defaultBg="deep" id={s.id}>
      <div className="cs-hero-countdown">
        <div className="cs-hero-countdown__copy">
          <Headline c={c} />
          {c.subhead && <p className="cs-lede">{c.subhead}</p>}
          <Ctas c={c} />
        </div>
        <div className="cs-hero-countdown__clock" role="timer" aria-live="off">
          <div className="cs-hero-countdown__num">
            <strong>{days}</strong>
            <span>days</span>
          </div>
          <div className="cs-hero-countdown__sub">
            <span>{weeks} weeks</span>
            <span aria-hidden="true">·</span>
            <span>{c.countdownLabel ?? 'until Election Day'}</span>
          </div>
          {c.countdownTo && <p className="cs-hero-countdown__date">{formatDate(c.countdownTo)}</p>}
        </div>
      </div>
    </Section>
  );
}

/**
 * PW-241: a poster. The headline set very large over a photo graded in the
 * brand color (grayscale, then multiplied by the brand), darkened toward the
 * copy so the words always read.
 */
function Poster({ s }: { s: Hero }) {
  const c = s.content;
  return (
    <Section type="hero" variant="poster" style={s.style} defaultBg="deep" id={s.id} bleed>
      <div className="cs-hero-poster">
        <Media media={c.media} priority sizes="100vw" className="cs-hero-poster__bg" />
        <div className="cs-hero-poster__tint" aria-hidden="true" />
        <div className="cs-container cs-hero-poster__copy">
          <Headline c={c} />
          <div className="cs-hero-poster__foot">
            {c.subhead && <p className="cs-lede">{c.subhead}</p>}
            <Ctas c={c} />
          </div>
        </div>
      </div>
    </Section>
  );
}

/**
 * PW-241: a magazine cover. A ruled dateline, a very large headline beside a
 * tall portrait set on a block of the brand color, the candidate's name run
 * up its edge.
 */
function Editorial({ s }: { s: Hero }) {
  const c = s.content;
  const { candidateName } = useSite();
  return (
    <Section type="hero" variant="editorial" style={s.style} defaultBg="surface" id={s.id}>
      <div className="cs-hero-ed">
        {c.dateline && <p className="cs-hero-ed__dateline">{c.dateline}</p>}
        <div className="cs-hero-ed__grid">
          <div className="cs-hero-ed__copy">
            <Headline c={c} />
            {c.subhead && <p className="cs-lede">{c.subhead}</p>}
            <Ctas c={c} />
          </div>
          <div className="cs-hero-ed__art">
            <Media media={c.media} ratio="3/4" priority className="cs-hero-ed__photo" />
            {candidateName && (
              <p className="cs-hero-ed__name" aria-hidden="true">
                {candidateName}
              </p>
            )}
          </div>
        </div>
      </div>
    </Section>
  );
}

export function HeroSection({ section }: { section: Hero }) {
  switch (section.variant) {
    case 'statement':
      return <Statement s={section} />;
    case 'splitPortrait':
      return <SplitPortrait s={section} />;
    case 'fullBleed':
      return <FullBleed s={section} />;
    case 'collage':
      return <Collage s={section} />;
    case 'countdown':
      return <Countdown s={section} />;
    case 'poster':
      return <Poster s={section} />;
    case 'editorial':
      return <Editorial s={section} />;
  }
}
