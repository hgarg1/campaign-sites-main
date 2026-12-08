import { VIDEO_HOSTS, videoEmbedUrl, videoWatchUrl, type SectionOf } from '@campaignsites/site-spec';
import { Icon } from '../icons';
import { useSite } from '#site-context';
import { daysBetween, formatDate, Media, parseLocal, Section, SectionHead } from '../primitives';

type News = SectionOf<'news'>;
type Video = SectionOf<'video'>;
type Events = SectionOf<'events'>;
type Event = Events['content']['items'][number];

function NewsMeta({ outlet, date }: { outlet?: string; date: string }) {
  return (
    <p className="cs-news-meta">
      {outlet && <span className="cs-news-meta__outlet">{outlet}</span>}
      <time dateTime={date}>{formatDate(date)}</time>
    </p>
  );
}

export function NewsSection({ section: s }: { section: News }) {
  const c = s.content;
  if (s.variant === 'cardList') {
    return (
      <Section type="news" variant="cardList" style={s.style} id={s.id}>
        <SectionHead heading={c.heading} />
        <ul className="cs-news-list">
          {c.items.map((n, i) => (
            <li key={i} className="cs-news-card">
              <Media media={n.media} ratio="16/10" />
              <div>
                <NewsMeta outlet={n.outlet} date={n.date} />
                <h3 className="cs-h3">
                  <a href={n.href} className="cs-stretch">
                    {n.title}
                  </a>
                </h3>
                {n.excerpt && <p>{n.excerpt}</p>}
              </div>
            </li>
          ))}
        </ul>
      </Section>
    );
  }
  if (s.variant === 'featured') {
    const [lead, ...rest] = c.items;
    return (
      <Section type="news" variant="featured" style={s.style} id={s.id}>
        <SectionHead heading={c.heading} />
        <div className="cs-news-featured">
          <article className="cs-news-featured__lead">
            <Media media={lead.media} ratio="3/2" />
            <NewsMeta outlet={lead.outlet} date={lead.date} />
            <h3 className="cs-h2">
              <a href={lead.href} className="cs-stretch">
                {lead.title}
              </a>
            </h3>
            {lead.excerpt && <p className="cs-lede">{lead.excerpt}</p>}
          </article>
          <ul className="cs-news-featured__rest">
            {rest.map((n, i) => (
              <li key={i}>
                <NewsMeta outlet={n.outlet} date={n.date} />
                <h3 className="cs-h3">
                  <a href={n.href} className="cs-stretch">
                    {n.title}
                  </a>
                </h3>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    );
  }
  return (
    <Section type="news" variant="pressKit" style={s.style} defaultBg="alt" id={s.id}>
      <div className="cs-presskit">
        <div>
          <SectionHead heading={c.heading} />
          <ul className="cs-press-list">
            {c.items.map((n, i) => (
              <li key={i}>
                <NewsMeta outlet={n.outlet} date={n.date} />
                <a href={n.href}>{n.title}</a>
              </li>
            ))}
          </ul>
        </div>
        <aside className="cs-presskit__aside" data-bg="surface">
          <h3 className="cs-h3">Press kit</h3>
          <ul className="cs-downloads">
            {(c.pressKit ?? []).map((f, i) => (
              <li key={i}>
                <a href={f.href}>
                  <Icon name="download" size={20} />
                  <span>{f.label}</span>
                  {f.fileType && <small>{f.fileType}</small>}
                </a>
              </li>
            ))}
          </ul>
          {c.pressContact && (
            <p className="cs-presskit__contact">
              Media inquiries: <a href={`mailto:${c.pressContact}`}>{c.pressContact}</a>
            </p>
          )}
        </aside>
      </div>
    </Section>
  );
}

function VideoTile({ v, big }: { v: Video['content']['items'][number]; big?: boolean }) {
  const host = VIDEO_HOSTS[v.provider].name;
  return (
    // PW-216: a link to the video on its host; the renderer's player script (player.ts) opens
    // the privacy-enhanced player named in data-cs-player when the visitor presses play.
    <a
      className={big ? 'cs-video-tile cs-video-tile--big' : 'cs-video-tile'}
      href={videoWatchUrl(v)}
      rel="noopener noreferrer"
      data-cs-player={videoEmbedUrl(v)}
      data-cs-title={`${v.title} (${host} video)`}
    >
      <Media media={v.poster ?? { src: 'placeholder:hills', alt: '' }} ratio="16/9" />
      <span className="cs-video-tile__play" aria-hidden="true">
        <Icon name="play" size={big ? 34 : 24} />
      </span>
      <span className="cs-video-tile__label">
        <span>{v.title}</span>
        {v.duration && <small>{v.duration}</small>}
      </span>
      <span className="cs-sr">, plays a {host} video</span>
    </a>
  );
}

export function VideoSection({ section: s }: { section: Video }) {
  const c = s.content;
  if (s.variant === 'featured') {
    return (
      <Section type="video" variant="featured" style={s.style} defaultBg="deep" id={s.id}>
        <SectionHead heading={c.heading} intro={c.caption} className="cs-head--center" />
        <VideoTile v={c.items[0]} big />
      </Section>
    );
  }
  return (
    <Section type="video" variant="gallery" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.caption} />
      <ul className="cs-video-grid">
        {c.items.map((v, i) => (
          <li key={i}>
            <VideoTile v={v} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

const KIND_LABEL: Record<Event['kind'], string> = {
  rally: 'Rally',
  townhall: 'Town hall',
  canvass: 'Canvass',
  fundraiser: 'Fundraiser',
  debate: 'Debate',
  meetup: 'Meetup',
};

function EventRow({ e, n, past }: { e: Event; n?: number; past?: boolean }) {
  const p = parseLocal(e.start);
  return (
    <li className="cs-event" data-past={past || undefined}>
      <div className="cs-event__date" aria-hidden="true">
        {n !== undefined ? (
          <strong className="cs-event__pin">{n}</strong>
        ) : (
          <>
            <span>{p.monthShort}</span>
            <strong>{p.day}</strong>
          </>
        )}
      </div>
      <div className="cs-event__body">
        <p className="cs-event__meta">
          <span className="cs-badge">{past ? 'Past' : KIND_LABEL[e.kind]}</span>
          {/* PW-249: an event whose source gives no time shows the day only. The time is the local one shown, so no offset. */}
          <time dateTime={e.start.slice(0, e.allDay ? 10 : 16)}>
            {p.weekday}, {p.monthShort} {p.day}
            {!e.allDay && ` · ${p.time}`}
          </time>
        </p>
        <h3 className="cs-h3">{e.href ? <a href={e.href} className="cs-stretch">{e.title}</a> : e.title}</h3>
        <p className="cs-event__where">
          <Icon name="pin" size={16} />
          {e.venue}
          {e.city && `, ${e.city}`}
        </p>
      </div>
      {e.href && !past && (
        <span className="cs-event__go" aria-hidden="true">
          RSVP <Icon name="arrow" size={16} />
        </span>
      )}
    </li>
  );
}

function Calendar({ items }: { items: Event[] }) {
  const first = parseLocal(items[0].start);
  const startDow = new Date(Date.UTC(first.year, first.month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(first.year, first.month + 1, 0)).getUTCDate();
  const byDay = new Map<number, Event[]>();
  for (const e of items) {
    const p = parseLocal(e.start);
    if (p.year === first.year && p.month === first.month) byDay.set(p.day, [...(byDay.get(p.day) ?? []), e]);
  }
  const cells = Array.from({ length: Math.ceil((startDow + daysInMonth) / 7) * 7 }, (_, i) => i - startDow + 1);
  return (
    <div className="cs-cal">
      <p className="cs-cal__month">
        {first.monthLong} {first.year}
      </p>
      <div className="cs-cal__grid" role="table" aria-label={`${first.monthLong} ${first.year}`}>
        {/* Rows are display: contents, so the cells stay on the 7-column grid. */}
        <div className="cs-cal__row" role="row">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <span key={d} className="cs-cal__dow" role="columnheader">
              {d}
            </span>
          ))}
        </div>
        {Array.from({ length: cells.length / 7 }, (_, w) => (
          <div key={w} className="cs-cal__row" role="row">
            {cells.slice(w * 7, w * 7 + 7).map((d, i) => {
              const evs = byDay.get(d);
              return (
                <span key={i} className="cs-cal__cell" data-out={d < 1 || d > daysInMonth || undefined} data-has={evs ? true : undefined} role="cell">
                  {d >= 1 && d <= daysInMonth && <b>{d}</b>}
                  {evs?.map((e, j) => (
                    <em key={j} className="cs-cal__ev" data-kind={e.kind} data-bg={e.kind === 'fundraiser' ? 'deep' : e.kind === 'canvass' ? 'accent' : 'brand'}>
                      {e.title}
                    </em>
                  ))}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** PW-249: upcoming events first, soonest first; then the ones already held, latest first. */
function byWhen(items: Event[], today: string): Array<{ e: Event; past: boolean }> {
  const rows = items.map((e) => ({ e, past: daysBetween(today, (e.end ?? e.start).slice(0, 10)) < 0 }));
  const upcoming = rows.filter((r) => !r.past).sort((a, b) => a.e.start.localeCompare(b.e.start));
  const held = rows.filter((r) => r.past).sort((a, b) => b.e.start.localeCompare(a.e.start));
  return [...upcoming, ...held];
}

export function EventsSection({ section: s }: { section: Events }) {
  const c = s.content;
  const { today } = useSite();
  if (s.variant === 'list') {
    return (
      <Section type="events" variant="list" style={s.style} id={s.id}>
        <SectionHead heading={c.heading} intro={c.intro} />
        <ul className="cs-event-list">
          {byWhen(c.items, today).map(({ e, past }, i) => (
            <EventRow key={i} e={e} past={past} />
          ))}
        </ul>
      </Section>
    );
  }
  if (s.variant === 'calendar') {
    return (
      <Section type="events" variant="calendar" style={s.style} defaultBg="alt" id={s.id}>
        <SectionHead heading={c.heading} intro={c.intro} />
        <div className="cs-events-cal">
          <Calendar items={c.items} />
          <ul className="cs-event-list cs-event-list--compact">
            {c.items.slice(0, 5).map((e, i) => (
              <EventRow key={i} e={e} />
            ))}
          </ul>
        </div>
      </Section>
    );
  }
  return (
    <Section type="events" variant="map" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      <div className="cs-events-map">
        <div className="cs-map">
          <Media media={c.map} ratio="4/3" />
          {c.items.map((e, i) =>
            e.pin ? (
              <span key={i} className="cs-map__pin" data-bg="accent" style={{ left: `${e.pin.x * 100}%`, top: `${e.pin.y * 100}%` }} aria-hidden="true">
                <b>{i + 1}</b>
              </span>
            ) : null
          )}
        </div>
        <ul className="cs-event-list cs-event-list--compact">
          {c.items.map((e, i) => (
            <EventRow key={i} e={e} n={i + 1} />
          ))}
        </ul>
      </div>
    </Section>
  );
}
