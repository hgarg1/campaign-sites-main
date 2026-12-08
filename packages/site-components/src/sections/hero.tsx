import type { SectionOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Button, daysBetween, Eyebrow, formatDate, Media, Section } from '../primitives';

type Hero = SectionOf<'hero'>;

/** PW-239: the headline, with the words the writer chose marked; the direction decides how they look. */
function Headline({ c }: { c: Hero['content'] }) {
  const e = c.emphasis;
  const at = e ? c.headline.indexOf(e) : -1;
  if (!e || at < 0) return <h1 className="cs-h1">{c.headline}</h1>;
  return (
    <h1 className="cs-h1">
      {c.headline.slice(0, at)}
      <em className="cs-mark">{e}</em>
      {c.headline.slice(at + e.length)}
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
        <Eyebrow>{c.eyebrow}</Eyebrow>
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
          <Eyebrow>{c.eyebrow}</Eyebrow>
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
        <Media media={c.media} priority className="cs-hero-bleed__bg" />
        <div className="cs-hero-bleed__scrim" aria-hidden="true" />
        <div className="cs-container cs-hero-bleed__copy">
          <Eyebrow>{c.eyebrow}</Eyebrow>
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
          <Eyebrow>{c.eyebrow}</Eyebrow>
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
          <Eyebrow>{c.eyebrow}</Eyebrow>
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
  }
}
