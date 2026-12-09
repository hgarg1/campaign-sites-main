import { consentHash, FORM_DEFS, HONEYPOT_FIELD, WALL_CONSENT, type LiveFeedData, type SectionOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon } from '../icons';
import { useLiveFeed } from '../live';
import { formatDate, Section, SectionHead } from '../primitives';

type Wall = SectionOf<'supporterWall'>;
type Message = LiveFeedData<'supporterWall'>['messages'][number];

/**
 * PW-219: the supporter wall. The frame (heading, form copy) comes from the
 * release; the messages come from the `supporterWall` live feed, which holds
 * only messages a person approved. Without the feed (gallery, editor, a site
 * that is not live yet) the wall shows its empty state. Static HTML, no
 * JavaScript: the form posts like every other site form.
 */

function Byline({ m }: { m: Message }) {
  return (
    <p className="cs-wall__who">
      <strong>{m.name}</strong>
      {m.town && <span>{m.town}</span>}
    </p>
  );
}

function WallForm({ content: c }: { content: Wall['content'] }) {
  const site = useSite();
  if (c.closed) {
    return (
      <div className="cs-wall__form cs-wall__form--closed">
        <h3 className="cs-h3">{c.formHeading}</h3>
        <p>We are no longer taking new messages. Thank you to everyone who wrote in.</p>
      </div>
    );
  }
  const consent = c.consent ?? WALL_CONSENT;
  return (
    <form className="cs-form cs-wall__form" method="post" action={site.formAction('supporterWall')}>
      <h3 className="cs-h3">{c.formHeading}</h3>
      <div className="cs-form__grid">
        {FORM_DEFS.supporterWall.fields.map((f) => (
          <label key={f.name} className={'wide' in f && f.wide ? 'cs-field cs-field--wide' : 'cs-field'}>
            <span>
              {f.label}
              {'optional' in f && f.optional && <small> (optional)</small>}
            </span>
            {f.type === 'textarea' ? (
              <textarea name={f.name} rows={4} maxLength={f.max} required />
            ) : (
              <input name={f.name} type="text" autoComplete={f.autoComplete} maxLength={f.max} required={!('optional' in f && f.optional)} />
            )}
          </label>
        ))}
      </div>
      <input className="cs-hp" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <input type="hidden" name="_c" value={consentHash(consent)} />
      <button className="cs-btn cs-btn--primary" type="submit">
        <span>{c.submitLabel}</span>
        <Icon name="arrow" size={18} />
      </button>
      <p className="cs-consent">
        <span data-nosnippet="">{consent}</span>
      </p>
    </form>
  );
}

/** The approved total, when there are more than the wall shows (phones show fewer cards still). */
function Tally({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return <p className="cs-wall__tally">{total.toLocaleString('en-US')} messages of support so far.</p>;
}

export function SupporterWallSection({ section: s }: { section: Wall }) {
  const c = s.content;
  const feed = useLiveFeed('supporterWall');
  const messages = feed?.messages ?? [];
  const empty = <p className="cs-wall__empty">{c.emptyText ?? 'Be the first to leave a message.'}</p>;

  if (s.variant === 'featured') {
    const [lead, ...rest] = messages;
    return (
      <Section type="supporterWall" variant="featured" style={s.style} defaultBg="alt" id={s.id}>
        <div className="cs-wall-featured">
          <div className="cs-wall-featured__main">
            <SectionHead heading={c.heading} intro={c.intro} />
            {lead ? (
              <figure className="cs-wall-featured__lead">
                <Icon name="quote" size={36} className="cs-wall__mark" />
                <blockquote>
                  <p>{lead.message}</p>
                </blockquote>
                <figcaption>
                  <Byline m={lead} />
                </figcaption>
              </figure>
            ) : (
              empty
            )}
            {rest.length > 0 && (
              <ul className="cs-wall-featured__rest">
                {rest.slice(0, 6).map((m) => (
                  <li key={m.id}>
                    <p>{m.message}</p>
                    <Byline m={m} />
                  </li>
                ))}
              </ul>
            )}
            {feed && <Tally shown={Math.min(messages.length, 7)} total={feed.total} />}
          </div>
          <div className="cs-wall-featured__side" data-bg="surface">
            <WallForm content={c} />
          </div>
        </div>
      </Section>
    );
  }

  return (
    <Section type="supporterWall" variant="grid" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      {messages.length > 0 ? (
        <ul className="cs-wall__grid">
          {messages.map((m) => (
            <li key={m.id} className="cs-wall__card">
              <p className="cs-wall__text">{m.message}</p>
              <div className="cs-wall__meta">
                <Byline m={m} />
                <time dateTime={m.approvedAt}>{formatDate(m.approvedAt.slice(0, 10))}</time>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        empty
      )}
      {feed && <Tally shown={messages.length} total={feed.total} />}
      <div className="cs-wall__compose" data-bg="surface">
        <WallForm content={c} />
      </div>
    </Section>
  );
}
