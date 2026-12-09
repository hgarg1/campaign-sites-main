import { consentHash, HONEYPOT_FIELD, type Card, type CardOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon } from './icons';
import { Button, daysBetween, formatDate, Media, parseLocal } from './primitives';

/**
 * Cards are the small components layouts arrange. Each one sizes itself from
 * its container (container queries), so the same card works in a narrow rail
 * and a wide bento tile.
 */

function StatCard({ c }: { c: CardOf<'stat'> }) {
  return (
    <article className="cs-card cs-card--stat">
      <p className="cs-card__value">{c.value}</p>
      <p className="cs-card__label">{c.label}</p>
      {c.note && <p className="cs-card__note">{c.note}</p>}
    </article>
  );
}

function QuoteCard({ c }: { c: CardOf<'quote'> }) {
  return (
    <figure className="cs-card cs-card--quote">
      <Icon name="quote" size={30} className="cs-card__mark" />
      <blockquote>
        <p>{c.quote}</p>
      </blockquote>
      <figcaption>
        {c.media && <Media media={c.media} ratio="1/1" className="cs-avatar" />}
        <span>
          <strong>{c.name}</strong>
          {c.detail && <small>{c.detail}</small>}
        </span>
      </figcaption>
    </figure>
  );
}

function IssueCard({ c }: { c: CardOf<'issue'> }) {
  return (
    <article className="cs-card cs-card--issue">
      {c.icon && (
        <span className="cs-card__icon">
          <Icon name={c.icon} size={26} />
        </span>
      )}
      <h3 className="cs-h3">{c.href ? <a href={c.href} className="cs-stretch">{c.title}</a> : c.title}</h3>
      <p>{c.summary}</p>
    </article>
  );
}

function EventCard({ c }: { c: CardOf<'event'> }) {
  const p = parseLocal(c.start);
  return (
    <article className="cs-card cs-card--event">
      <div className="cs-card__cal" aria-hidden="true">
        <span>{p.monthShort}</span>
        <strong>{p.day}</strong>
      </div>
      <div>
        <p className="cs-card__kicker">
          {p.weekday} · {p.time}
        </p>
        <h3 className="cs-h3">{c.href ? <a href={c.href} className="cs-stretch">{c.title}</a> : c.title}</h3>
        <p className="cs-card__note">
          {c.venue}
          {c.city && `, ${c.city}`}
        </p>
      </div>
    </article>
  );
}

function CtaCard({ c }: { c: CardOf<'cta'> }) {
  return (
    <article className="cs-card cs-card--cta" data-bg={c.cta.target === 'donate' ? 'accent' : 'brand'}>
      <h3 className="cs-h3">{c.heading}</h3>
      {c.body && <p>{c.body}</p>}
      <Button cta={c.cta} icon />
    </article>
  );
}

function MediaCard({ c }: { c: CardOf<'media'> }) {
  return (
    <figure className="cs-card cs-card--media">
      <Media media={c.media} />
      {c.caption && <figcaption>{c.caption}</figcaption>}
    </figure>
  );
}

function NewsCard({ c }: { c: CardOf<'news'> }) {
  return (
    <article className="cs-card cs-card--news">
      {c.media && <Media media={c.media} ratio="16/10" />}
      <p className="cs-card__kicker">
        {c.outlet && <span>{c.outlet} · </span>}
        <time dateTime={c.date}>{formatDate(c.date)}</time>
      </p>
      <h3 className="cs-h3">
        <a href={c.href} className="cs-stretch">
          {c.title}
        </a>
      </h3>
    </article>
  );
}

function EndorsementCard({ c }: { c: CardOf<'endorsement'> }) {
  return (
    <article className="cs-card cs-card--endorsement">
      {c.media ? (
        <Media media={c.media} ratio="1/1" className="cs-avatar" />
      ) : (
        <span className="cs-avatar cs-avatar--initials" aria-hidden="true">
          <Icon name="star" size={22} />
        </span>
      )}
      <div>
        <h3 className="cs-card__label">{c.name}</h3>
        {c.role && <p className="cs-card__note">{c.role}</p>}
      </div>
    </article>
  );
}

function CountdownCard({ c }: { c: CardOf<'countdown'> }) {
  const { today } = useSite();
  const days = Math.max(0, daysBetween(today, c.date));
  return (
    <article className="cs-card cs-card--countdown" data-bg="deep">
      <p className="cs-card__value">{days}</p>
      <p className="cs-card__label">
        {days === 1 ? 'day' : 'days'} {c.label}
      </p>
      <p className="cs-card__note">{c.note ?? formatDate(c.date)}</p>
    </article>
  );
}

function TextCard({ c }: { c: CardOf<'text'> }) {
  return (
    <article className="cs-card cs-card--text">
      {c.eyebrow && <p className="cs-eyebrow">{c.eyebrow}</p>}
      <h3 className="cs-h3">{c.heading}</h3>
      {c.body && <p>{c.body}</p>}
    </article>
  );
}

function SignupCard({ c }: { c: CardOf<'signup'> }) {
  const site = useSite();
  return (
    <article className="cs-card cs-card--signup" data-bg="brand">
      <h3 className="cs-h3">{c.heading}</h3>
      {c.body && <p>{c.body}</p>}
      <form className="cs-form cs-form--compact" method="post" action={site.formAction('updates')}>
        <label className="cs-field cs-field--wide">
          <span>Email</span>
          <input type="email" name="email" autoComplete="email" maxLength={254} required />
        </label>
        <label className="cs-field cs-field--wide">
          <span>ZIP code</span>
          <input type="text" name="zip" autoComplete="postal-code" inputMode="numeric" maxLength={10} required />
        </label>
        <input className="cs-hp" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" aria-hidden="true" />
        <input type="hidden" name="_c" value={consentHash(c.consent)} />
        <button className="cs-btn cs-btn--primary" type="submit">
          <span>{c.submitLabel}</span>
        </button>
        <p className="cs-consent">
          <span data-nosnippet="">{c.consent}</span>
        </p>
      </form>
    </article>
  );
}

export function CardView({ card }: { card: Card }) {
  switch (card.kind) {
    case 'stat':
      return <StatCard c={card} />;
    case 'quote':
      return <QuoteCard c={card} />;
    case 'issue':
      return <IssueCard c={card} />;
    case 'event':
      return <EventCard c={card} />;
    case 'cta':
      return <CtaCard c={card} />;
    case 'media':
      return <MediaCard c={card} />;
    case 'news':
      return <NewsCard c={card} />;
    case 'endorsement':
      return <EndorsementCard c={card} />;
    case 'countdown':
      return <CountdownCard c={card} />;
    case 'text':
      return <TextCard c={card} />;
    case 'signup':
      return <SignupCard c={card} />;
  }
}
