import type { SectionOf } from '@campaignsites/site-spec';
import { Icon } from '../icons';
import { LogoMark } from '../placeholders';
import { Media, Prose, Section, SectionHead } from '../primitives';

type Bio = SectionOf<'bio'>;
type Endorsements = SectionOf<'endorsements'>;
type Testimonials = SectionOf<'testimonials'>;

export function BioSection({ section: s }: { section: Bio }) {
  const c = s.content;
  if (s.variant === 'longform') {
    const [first, ...rest] = c.paragraphs;
    return (
      <Section type="bio" variant="longform" style={s.style} id={s.id}>
        <div className="cs-bio-long">
          <SectionHead heading={c.heading} />
          {c.lede && <p className="cs-bio-long__lede">{c.lede}</p>}
          <div className="cs-bio-long__body">
            <p className="cs-dropcap">{first}</p>
            {c.pullQuote && (
              <blockquote className="cs-pullquote">
                <p>{c.pullQuote}</p>
              </blockquote>
            )}
            <Prose paragraphs={rest} />
            {c.signature && <p className="cs-signature">{c.signature}</p>}
          </div>
        </div>
      </Section>
    );
  }
  if (s.variant === 'timeline') {
    return (
      <Section type="bio" variant="timeline" style={s.style} defaultBg="alt" id={s.id}>
        <div className="cs-bio-timeline">
          <div className="cs-bio-timeline__intro">
            <SectionHead heading={c.heading} intro={c.lede} />
            <Prose paragraphs={c.paragraphs} />
            <Media media={c.media} ratio="4/3" className="cs-bio-timeline__photo" />
          </div>
          <ol className="cs-timeline">
            {(c.milestones ?? []).map((m, i) => (
              <li key={i} className="cs-timeline__item">
                <span className="cs-timeline__year">{m.year}</span>
                <div>
                  <h3 className="cs-h3">{m.title}</h3>
                  {m.body && <p>{m.body}</p>}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Section>
    );
  }
  // photoLed
  return (
    <Section type="bio" variant="photoLed" style={s.style} id={s.id}>
      <div className="cs-bio-photo">
        <Media media={c.media} ratio="4/5" className="cs-bio-photo__img" />
        <div className="cs-bio-photo__card">
          <SectionHead heading={c.heading} intro={c.lede} />
          <Prose paragraphs={c.paragraphs} />
          {c.pullQuote && <p className="cs-bio-photo__quote">“{c.pullQuote}”</p>}
          {c.signature && <p className="cs-signature">{c.signature}</p>}
        </div>
      </div>
    </Section>
  );
}

function Avatar({ name, media }: { name: string; media?: Endorsements['content']['items'][number]['media'] }) {
  if (media) return <Media media={media} ratio="1/1" className="cs-avatar" />;
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  return (
    <span className="cs-avatar cs-avatar--initials" aria-hidden="true">
      {initials}
    </span>
  );
}

export function EndorsementsSection({ section: s }: { section: Endorsements }) {
  const c = s.content;
  if (s.variant === 'logoWall') {
    return (
      <Section type="endorsements" variant="logoWall" style={s.style} id={s.id}>
        <SectionHead heading={c.heading} intro={c.intro} className="cs-head--center" />
        <ul className="cs-logowall">
          {c.items.map((e, i) => (
            <li key={i} className="cs-logowall__item">
              {e.kind === 'organization' ? <LogoMark name={e.name} /> : <Avatar name={e.name} media={e.media} />}
              <span className="cs-logowall__name">{e.name}</span>
              {e.role && <span className="cs-logowall__role">{e.role}</span>}
            </li>
          ))}
        </ul>
      </Section>
    );
  }
  if (s.variant === 'quoteCarousel') {
    return (
      <Section type="endorsements" variant="quoteCarousel" style={s.style} defaultBg="alt" id={s.id}>
        <SectionHead heading={c.heading} intro={c.intro} />
        {/* Focusable so keyboard users can scroll it (WCAG 2.1.1). */}
        <ul className="cs-carousel" aria-label={c.heading} tabIndex={0}>
          {c.items.map((e, i) => (
            <li key={i} className="cs-carousel__slide">
              <figure className="cs-quote-card" data-bg="surface">
                <Icon name="quote" size={36} className="cs-quote-card__mark" />
                <blockquote>
                  <p>{e.quote}</p>
                </blockquote>
                <figcaption>
                  {e.kind === 'organization' ? <LogoMark name={e.name} /> : <Avatar name={e.name} media={e.media} />}
                  <span>
                    <strong>{e.name}</strong>
                    {e.role && <small>{e.role}</small>}
                  </span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
        <p className="cs-carousel__hint" aria-hidden="true">
          Swipe for more <Icon name="arrow" size={16} />
        </p>
      </Section>
    );
  }
  // featured
  const [lead, ...others] = c.items;
  return (
    <Section type="endorsements" variant="featured" style={s.style} defaultBg="deep" id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      <div className="cs-endorse-featured">
        <figure className="cs-endorse-featured__lead">
          <Media media={lead.media} ratio="1/1" className="cs-endorse-featured__photo" />
          <div>
            <blockquote>
              <p>“{lead.quote}”</p>
            </blockquote>
            <figcaption>
              <strong>{lead.name}</strong>
              {lead.role && <span>{lead.role}</span>}
            </figcaption>
          </div>
        </figure>
        {others.length > 0 && (
          <ul className="cs-endorse-featured__others">
            {others.map((e, i) => (
              <li key={i}>
                <p>“{e.quote}”</p>
                <span>
                  <strong>{e.name}</strong>
                  {e.role && <small>{e.role}</small>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

export function TestimonialsSection({ section: s }: { section: Testimonials }) {
  const c = s.content;
  if (s.variant === 'quoteGrid') {
    return (
      <Section type="testimonials" variant="quoteGrid" style={s.style} id={s.id}>
        <SectionHead heading={c.heading} />
        <ul className="cs-quote-grid">
          {c.items.map((t, i) => (
            <li key={i} className="cs-quote-grid__item">
              <p className="cs-quote-grid__text">“{t.quote}”</p>
              <p className="cs-quote-grid__who">
                <Avatar name={t.name} media={t.media} />
                <span>
                  <strong>{t.name}</strong>
                  {t.detail && <small>{t.detail}</small>}
                </span>
              </p>
            </li>
          ))}
        </ul>
      </Section>
    );
  }
  return (
    <Section type="testimonials" variant="storyCards" style={s.style} defaultBg="alt" id={s.id}>
      <SectionHead heading={c.heading} />
      <ul className="cs-stories">
        {c.items.map((t, i) => (
          <li key={i} className="cs-story">
            <Media media={t.media} ratio="4/3" className="cs-story__photo" />
            <div className="cs-story__body">
              <p className="cs-story__quote">“{t.quote}”</p>
              <p className="cs-story__who">
                <strong>{t.name}</strong>
                {t.detail && <span>{t.detail}</span>}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
