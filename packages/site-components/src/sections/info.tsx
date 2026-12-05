import type { SectionOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon, SocialIcon } from '../icons';
import { daysBetween, formatDate, Media, parseLocal, Section, SectionHead } from '../primitives';

type Voting = SectionOf<'votingInfo'>;
type Contact = SectionOf<'contact'>;
type Faq = SectionOf<'faq'>;
type Stats = SectionOf<'stats'>;

function OfficialLinks({ links }: { links: Voting['content']['officialLinks'] }) {
  return (
    <ul className="cs-official">
      {links.map((l, i) => (
        <li key={i}>
          <a href={l.href} rel="noopener noreferrer">
            {l.label}
            <Icon name="arrow" size={16} />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function VotingInfoSection({ section: s }: { section: Voting }) {
  const c = s.content;
  const { today } = useSite();
  if (s.variant === 'checklist') {
    return (
      <Section type="votingInfo" variant="checklist" style={s.style} defaultBg="alt" id={s.id}>
        <div className="cs-vote-check">
          <div>
            <SectionHead heading={c.heading} intro={c.intro} />
            <ul className="cs-vote-check__dates">
              {c.dates.map((d, i) => (
                <li key={i}>
                  <Icon name="calendar" size={20} />
                  <span>
                    <strong>{d.label}</strong> {formatDate(d.date)}
                  </span>
                </li>
              ))}
            </ul>
            <OfficialLinks links={c.officialLinks} />
          </div>
          <ol className="cs-steps">
            {(c.steps ?? []).map((st, i) => (
              <li key={i} className="cs-steps__item">
                <span className="cs-steps__box" aria-hidden="true">
                  <Icon name="check" size={18} />
                </span>
                <div>
                  <h3 className="cs-h3">{st.title}</h3>
                  <p>{st.body}</p>
                  {st.href && (
                    <a className="cs-more" href={st.href} rel="noopener noreferrer">
                      Official source <Icon name="arrow" size={16} />
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Section>
    );
  }
  return (
    <Section type="votingInfo" variant="keyDates" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      <ol className="cs-keydates">
        {c.dates.map((d, i) => {
          const p = parseLocal(d.date);
          const left = daysBetween(today, d.date);
          return (
            <li key={i} className="cs-keydate" data-past={left < 0 || undefined}>
              <div className="cs-keydate__cal" aria-hidden="true">
                <span>{p.monthShort}</span>
                <strong>{p.day}</strong>
              </div>
              <div>
                <h3 className="cs-h3">{d.label}</h3>
                <p className="cs-keydate__when">
                  {formatDate(d.date)}
                  {left >= 0 && <span className="cs-badge">{left === 0 ? 'Today' : `in ${left} days`}</span>}
                </p>
                {d.note && <p>{d.note}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <OfficialLinks links={c.officialLinks} />
    </Section>
  );
}

function ContactDetails({ c }: { c: Contact['content'] }) {
  return (
    <ul className="cs-contact-list">
      {c.email && (
        <li>
          <Icon name="mail" size={22} />
          <a href={`mailto:${c.email}`}>{c.email}</a>
        </li>
      )}
      {c.phone && (
        <li>
          <Icon name="phone" size={22} />
          <a href={`tel:${c.phone.replace(/[^0-9+]/g, '')}`}>{c.phone}</a>
        </li>
      )}
      {c.address && (
        <li>
          <Icon name="pin" size={22} />
          <address>
            {c.address.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
          </address>
        </li>
      )}
      {c.hours && (
        <li>
          <Icon name="clock" size={22} />
          <span>{c.hours}</span>
        </li>
      )}
    </ul>
  );
}

export function Socials({ socials }: { socials?: Contact['content']['socials'] }) {
  if (!socials?.length) return null;
  return (
    <ul className="cs-socials">
      {socials.map((so) => (
        <li key={so.network}>
          <a href={so.href} rel="noopener noreferrer" aria-label={so.network}>
            <SocialIcon network={so.network} />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function ContactSection({ section: s }: { section: Contact }) {
  const c = s.content;
  if (s.variant === 'simple') {
    return (
      <Section type="contact" variant="simple" style={s.style} id={s.id}>
        <div className="cs-contact-simple">
          <SectionHead heading={c.heading} intro={c.body} className="cs-head--center" />
          <ContactDetails c={c} />
          <Socials socials={c.socials} />
        </div>
      </Section>
    );
  }
  return (
    <Section type="contact" variant="split" style={s.style} defaultBg="deep" id={s.id}>
      <div className="cs-contact-split">
        <div>
          <SectionHead heading={c.heading} intro={c.body} />
          <ContactDetails c={c} />
          <Socials socials={c.socials} />
        </div>
        <Media media={c.media} ratio="4/3" className="cs-contact-split__media" />
      </div>
    </Section>
  );
}

export function FaqSection({ section: s }: { section: Faq }) {
  const c = s.content;
  if (s.variant === 'accordion') {
    return (
      <Section type="faq" variant="accordion" style={s.style} id={s.id}>
        <div className="cs-faq-acc">
          <SectionHead heading={c.heading} />
          <div className="cs-accordion">
            {c.items.map((it, i) => (
              <details key={i} className="cs-accordion__item">
                <summary>
                  <span className="cs-accordion__title">{it.q}</span>
                  <span className="cs-accordion__chev" aria-hidden="true" />
                </summary>
                <div className="cs-accordion__body">
                  <p>{it.a}</p>
                </div>
              </details>
            ))}
          </div>
        </div>
      </Section>
    );
  }
  return (
    <Section type="faq" variant="twoColumn" style={s.style} defaultBg="alt" id={s.id}>
      <SectionHead heading={c.heading} />
      <dl className="cs-faq-cols">
        {c.items.map((it, i) => (
          <div key={i} className="cs-faq-cols__item">
            <dt>{it.q}</dt>
            <dd>{it.a}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

export function StatsSection({ section: s }: { section: Stats }) {
  const c = s.content;
  if (s.variant === 'counters') {
    return (
      <Section type="stats" variant="counters" style={s.style} defaultBg="deep" id={s.id}>
        <SectionHead heading={c.heading} intro={c.intro} className="cs-head--center" />
        <dl className="cs-counters" data-count={c.items.length}>
          {c.items.map((it, i) => (
            <div key={i} className="cs-counter">
              <dt>{it.label}</dt>
              <dd className="cs-stat__value">{it.value}</dd>
              {it.note && <dd className="cs-stat__note">{it.note}</dd>}
            </div>
          ))}
        </dl>
      </Section>
    );
  }
  return (
    <Section type="stats" variant="cards" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      <dl className="cs-stat-cards" data-count={c.items.length}>
        {c.items.map((it, i) => (
          <div key={i} className="cs-stat-card" data-bg={i === 0 ? 'brand' : undefined}>
            {/* dt first for the list semantics; CSS shows the value first. */}
            <dt>{it.label}</dt>
            <dd className="cs-stat__value">{it.value}</dd>
            {it.note && <dd className="cs-stat__note">{it.note}</dd>}
          </div>
        ))}
      </dl>
    </Section>
  );
}
