import { formConsent, instanceOf, optionKeys, type LiveFeedData, type SectionOf } from '@campaignsites/site-spec';
import { Icon } from '../icons';
import { useLiveFeed } from '../live';
import { formatDate, formatShortDate, Media, parseLocal, Section, SectionHead, SectionHeading } from '../primitives';
import { ClosedNote, EngageForm, fmt, FormShell, safeHref } from './engage-form';

/**
 * PW-220: the engagement pack. Sixteen sections, each needing the capability
 * registry: a form whose entries are kept privately or reviewed, a live feed
 * of counts or published entries, or both. The release holds only the frame;
 * everything that changes after publish arrives through `useLiveFeed`. With
 * no feed (gallery without data, editor, a site not live yet) each section
 * shows its frame and an honest empty state, never invented numbers.
 */

const pct = (n: number, of: number) => (of > 0 ? Math.min(100, Math.round((n / of) * 100)) : 0);
const when = (iso: string) => {
  const d = parseLocal(iso);
  return `${d.weekday}, ${d.monthShort} ${d.day}`;
};
const span = (start: string, end: string | null | undefined) => (end ? `${parseLocal(start).time} – ${parseLocal(end).time}` : parseLocal(start).time);

function Empty({ text }: { text: string }) {
  return <p className="cs-empty">{text}</p>;
}

function Meter({ value, of, label }: { value: number; of: number; label: string }) {
  const p = pct(value, of);
  return (
    <div className="cs-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label={label}>
      <span style={{ width: `${p}%` }} />
    </div>
  );
}

// ---- Petition --------------------------------------------------------------

export function PetitionSection({ section: s }: { section: SectionOf<'petition'> }) {
  const c = s.content;
  const signed = useLiveFeed('petition')?.counts[instanceOf(c)];
  return (
    <Section type="petition" variant="progress" style={s.style} id={s.id}>
      <div className="cs-petition-box">
        <div className="cs-petition__copy">
          <SectionHeading>{c.heading}</SectionHeading>
          <p className="cs-lede">{c.body}</p>
          <div className="cs-petition__meter">
            {signed !== undefined ? (
              <>
                <p className="cs-goal__meta">
                  <strong>{fmt(signed)}</strong> signed · goal {fmt(c.goal)}
                </p>
                <Meter value={signed} of={c.goal} label={`${pct(signed, c.goal)}% of the signature goal`} />
              </>
            ) : (
              <p className="cs-goal__meta">
                Goal: <strong>{fmt(c.goal)}</strong> signatures
              </p>
            )}
          </div>
        </div>
        <div className="cs-panel" data-bg="surface">
          {c.closed ? (
            <ClosedNote heading="This petition is closed" text="Thank you to everyone who signed." />
          ) : (
            <EngageForm kind="petition" instance={instanceOf(c)} consent={formConsent('petition', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Pledge ----------------------------------------------------------------

export function PledgeSection({ section: s }: { section: SectionOf<'pledge'> }) {
  const c = s.content;
  const count = useLiveFeed('pledge')?.count;
  return (
    <Section type="pledge" variant="banner" style={s.style} defaultBg="brand" id={s.id}>
      <div className="cs-pledge-banner">
        <div className="cs-pledge__copy">
          <SectionHeading>{c.heading}</SectionHeading>
          {c.body && <p className="cs-lede">{c.body}</p>}
          <blockquote className="cs-pledge__oath">
            <Icon name="check" size={28} />
            <p>{c.pledgeText}</p>
          </blockquote>
          {count !== undefined && count > 0 && (
            <p className="cs-pledge__count">
              <strong>{fmt(count)}</strong> people have taken the pledge
            </p>
          )}
        </div>
        <div className="cs-panel" data-bg="surface">
          {c.closed ? (
            <ClosedNote text="Pledges are closed. Thank you, and see you at the polls." />
          ) : (
            <EngageForm kind="pledge" consent={formConsent('pledge', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Yard sign ---------------------------------------------------------------

export function YardSignSection({ section: s }: { section: SectionOf<'yardSign'> }) {
  const c = s.content;
  const count = useLiveFeed('yardSign')?.count;
  return (
    <Section type="yardSign" variant="split" style={s.style} id={s.id}>
      <div className="cs-yard">
        <div className="cs-yard__art">
          <Media media={c.media} ratio="4/5" />
          {count !== undefined && count > 0 && (
            <p className="cs-yard__badge">
              <strong>{fmt(count)}</strong> signs requested
            </p>
          )}
        </div>
        <div className="cs-yard__body">
          <SectionHead heading={c.heading} intro={c.body} />
          {c.deliveryNote && (
            <p className="cs-note">
              <Icon name="pin" size={20} />
              <span>{c.deliveryNote}</span>
            </p>
          )}
          {c.closed ? (
            <ClosedNote text="We’re out of signs for now. Thank you for asking." />
          ) : (
            <EngageForm kind="yardSign" consent={formConsent('yardSign', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Rides to the polls -------------------------------------------------------

export function RideToPollsSection({ section: s }: { section: SectionOf<'rideToPolls'> }) {
  const c = s.content;
  const feed = useLiveFeed('rideToPolls');
  return (
    <Section type="rideToPolls" variant="match" style={s.style} defaultBg="alt" id={s.id}>
      <div className="cs-rides">
        <div className="cs-rides__copy">
          <SectionHead heading={c.heading} intro={c.body} />
          {feed && (feed.drivers > 0 || feed.riders > 0) && (
            <dl className="cs-rides__stats">
              <div>
                <dt>Volunteer drivers</dt>
                <dd>{fmt(feed.drivers)}</dd>
              </div>
              <div>
                <dt>Rides requested</dt>
                <dd>{fmt(feed.riders)}</dd>
              </div>
            </dl>
          )}
        </div>
        <div className="cs-panel" data-bg="surface">
          {c.closed ? (
            <ClosedNote text="Ride sign-ups are closed. Your polling place and hours are on the voting page." />
          ) : (
            <EngageForm kind="rideToPolls" consent={formConsent('rideToPolls', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Issue poll ----------------------------------------------------------------

export function IssuePollSection({ section: s }: { section: SectionOf<'issuePoll'> }) {
  const c = s.content;
  const keys = optionKeys(c.options);
  const tally = useLiveFeed('issuePoll')?.polls[instanceOf(c)];
  const rows = c.options.map((o, i) => {
    const n = tally?.counts[keys[i]] ?? 0;
    return { key: keys[i], label: o.label, share: tally ? pct(n, tally.total) : null };
  });
  const foot = (
    <p className="cs-poll__foot">
      {tally && tally.total > 0 && <strong>{fmt(tally.total)} votes so far. </strong>}
      {c.note}
    </p>
  );
  const bar = (share: number | null) =>
    share !== null && (
      <>
        <span className="cs-poll__bar" style={{ width: `${share}%` }} aria-hidden="true" />
        <span className="cs-poll__pct">{share}%</span>
      </>
    );

  return (
    <Section type="issuePoll" variant="ballot" style={s.style} id={s.id}>
      <div className="cs-poll" data-bg="surface">
        <SectionHeading className="cs-eyebrow">{c.heading}</SectionHeading>
        <p className="cs-poll__q">{c.question}</p>
        {c.closed ? (
          <>
            <ul className="cs-poll__opts">
              {rows.map((r) => (
                <li key={r.key} className="cs-poll__opt">
                  {bar(r.share)}
                  <span className="cs-poll__label">{r.label}</span>
                </li>
              ))}
            </ul>
            <p className="cs-poll__foot">
              <strong>Voting has closed.</strong> {tally && `${fmt(tally.total)} votes in all.`}
            </p>
          </>
        ) : (
          <FormShell kind="issuePoll" instance={instanceOf(c)} consent={formConsent('issuePoll', undefined)} submitLabel={c.submitLabel}>
            <fieldset className="cs-poll__opts">
              <legend className="cs-sr">{c.question}</legend>
              {rows.map((r) => (
                <label key={r.key} className="cs-poll__opt">
                  {bar(r.share)}
                  <input type="radio" name="choice" value={r.key} required />
                  <span className="cs-poll__label">{r.label}</span>
                </label>
              ))}
            </fieldset>
            {foot}
          </FormShell>
        )}
      </div>
    </Section>
  );
}

// ---- Neighborhood concerns ------------------------------------------------------

export function NeighborhoodConcernsSection({ section: s }: { section: SectionOf<'neighborhoodConcerns'> }) {
  const c = s.content;
  const feed = useLiveFeed('neighborhoodConcerns');
  const top = feed ? Math.max(1, ...c.topics.map((t) => feed.topics[t] ?? 0)) : 1;
  return (
    <Section type="neighborhoodConcerns" variant="tally" style={s.style} id={s.id}>
      <div className="cs-concerns">
        <div className="cs-concerns__copy">
          <SectionHead heading={c.heading} intro={c.intro} />
          {feed && feed.total > 0 && (
            <>
              <ul className="cs-concerns__tally">
                {c.topics.map((t) => (
                  <li key={t}>
                    <span className="cs-concerns__topic">{t}</span>
                    <span className="cs-concerns__n">{fmt(feed.topics[t] ?? 0)}</span>
                    <Meter value={feed.topics[t] ?? 0} of={top} label={`${t}: ${feed.topics[t] ?? 0}`} />
                  </li>
                ))}
              </ul>
              <p className="cs-muted">{fmt(feed.total)} concerns shared by neighbors. We read every one.</p>
            </>
          )}
        </div>
        <div className="cs-panel" data-bg="surface">
          {c.closed ? (
            <ClosedNote text="We’ve closed this form for now. Thank you to everyone who wrote in." />
          ) : (
            <EngageForm
              kind="neighborhoodConcern"
              consent={formConsent('neighborhoodConcern', c.consent)}
              submitLabel={c.submitLabel}
              options={{ topic: c.topics.map((t) => ({ value: t, label: t })) }}
            />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Ask the candidate -------------------------------------------------------------

export function AskCandidateSection({ section: s }: { section: SectionOf<'askCandidate'> }) {
  const c = s.content;
  const items = useLiveFeed('askCandidate')?.items ?? [];
  return (
    <Section type="askCandidate" variant="qa" style={s.style} id={s.id}>
      <div className="cs-qa">
        <div className="cs-qa__main">
          <SectionHead heading={c.heading} intro={c.intro} />
          {items.length ? (
            <ul className="cs-qa__list">
              {items.map((q) => (
                <li key={q.id} className="cs-qa__item">
                  <p className="cs-qa__q">{q.question}</p>
                  <p className="cs-qa__who">
                    Asked by {q.name}
                    {q.town && `, ${q.town}`}
                  </p>
                  <div className="cs-qa__a">
                    <p>{q.answer}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text={c.emptyText ?? 'Answers will appear here.'} />
          )}
        </div>
        <div className="cs-panel cs-panel--sticky" data-bg="surface">
          {c.closed ? (
            <ClosedNote heading={c.formHeading} text="We are not taking new questions right now." />
          ) : (
            <EngageForm kind="askCandidate" heading={c.formHeading} consent={formConsent('askCandidate', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Story share ---------------------------------------------------------------------

export function StoryShareSection({ section: s }: { section: SectionOf<'storyShare'> }) {
  const c = s.content;
  const items = useLiveFeed('storyShare')?.items ?? [];
  const topics = c.topics ?? [];
  return (
    <Section type="storyShare" variant="cards" style={s.style} defaultBg="alt" id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      {items.length ? (
        <ul className="cs-shared-stories">
          {items.map((st) => (
            <li key={st.id} className="cs-shared-story">
              {st.topic && <span className="cs-badge">{st.topic}</span>}
              <h3 className="cs-h3">{st.title}</h3>
              <p className="cs-shared-story__text">{st.story}</p>
              <p className="cs-shared-story__who">
                <strong>{st.name}</strong>
                {st.town && <span>{st.town}</span>}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <Empty text={c.emptyText ?? 'Be the first to share your story.'} />
      )}
      <div className="cs-compose" data-bg="surface">
        {c.closed ? (
          <ClosedNote heading={c.formHeading} text="We are not taking new stories right now. Thank you for reading." />
        ) : (
          <EngageForm
            kind="storyShare"
            heading={c.formHeading}
            consent={formConsent('storyShare', c.consent)}
            submitLabel={c.submitLabel}
            options={{ topic: topics.map((t) => ({ value: t, label: t })) }}
          />
        )}
      </div>
    </Section>
  );
}

// ---- Community endorsers -----------------------------------------------------------

export function CommunityEndorsersSection({ section: s }: { section: SectionOf<'communityEndorsers'> }) {
  const c = s.content;
  const feed = useLiveFeed('communityEndorsers');
  const items = feed?.items ?? [];
  const more = feed ? feed.total - items.length : 0;
  return (
    <Section type="communityEndorsers" variant="roll" style={s.style} id={s.id}>
      <div className="cs-roll">
        <div className="cs-roll__main">
          <SectionHead heading={c.heading} intro={c.intro} />
          {feed && feed.total > 0 && (
            <p className="cs-roll__total">
              <strong>{fmt(feed.total)}</strong> neighbors have signed on
            </p>
          )}
          {items.length > 0 && (
            <ul className="cs-roll__names">
              {items.map((e) => (
                <li key={e.id}>
                  <strong>{e.name}</strong>
                  {(e.role || e.town) && <span>{[e.role, e.town].filter(Boolean).join(' · ')}</span>}
                </li>
              ))}
            </ul>
          )}
          {more > 0 && <p className="cs-muted">and {fmt(more)} more</p>}
        </div>
        <div className="cs-panel cs-panel--sticky" data-bg="surface">
          {c.closed ? (
            <ClosedNote heading={c.formHeading} text="The list is closed. Thank you to everyone who signed on." />
          ) : (
            <EngageForm kind="communityEndorser" heading={c.formHeading} consent={formConsent('communityEndorser', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Event RSVP --------------------------------------------------------------------

export function EventRsvpSection({ section: s }: { section: SectionOf<'eventRsvp'> }) {
  const c = s.content;
  const d = parseLocal(c.start);
  const going = useLiveFeed('eventRsvp')?.events[instanceOf(c)]?.going;
  const left = c.capacity !== undefined && going !== undefined ? Math.max(0, c.capacity - going) : undefined;
  return (
    <Section type="eventRsvp" variant="ticket" style={s.style} defaultBg="alt" id={s.id}>
      <article className="cs-ticket">
        <div className="cs-ticket__main">
          <div className="cs-ticket__date" aria-hidden="true">
            <span>{d.monthShort}</span>
            <strong>{d.day}</strong>
            <span>{d.weekday}</span>
          </div>
          <div className="cs-ticket__info">
            <SectionHeading>{c.title}</SectionHeading>
            <ul className="cs-ticket__facts">
              <li>
                <Icon name="calendar" size={20} />
                <span>
                  <time dateTime={c.start}>{formatDate(c.start)}</time>, {span(c.start, c.end)}
                </span>
              </li>
              <li>
                <Icon name="pin" size={20} />
                <span>
                  {c.venue}
                  {c.address && <small>{c.address}</small>}
                </span>
              </li>
            </ul>
            {c.description && <p className="cs-ticket__desc">{c.description}</p>}
          </div>
        </div>
        <div className="cs-ticket__stub" data-bg="surface">
          {going !== undefined && going > 0 && (
            <p className="cs-ticket__going">
              <strong>{fmt(going)}</strong> going{left !== undefined && left > 0 && <span> · {fmt(left)} spots left</span>}
            </p>
          )}
          {c.closed ? (
            <ClosedNote text="RSVPs are closed." />
          ) : left === 0 ? (
            <ClosedNote heading="This event is full" text="Thank you for the interest. Watch this page for the next one." />
          ) : (
            <EngageForm kind="eventRsvp" instance={instanceOf(c)} consent={formConsent('eventRsvp', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </article>
    </Section>
  );
}

// ---- Volunteer shifts -----------------------------------------------------------

type Shift = LiveFeedData<'volunteerShifts'>['shifts'][number];

export function VolunteerShiftsSection({ section: s }: { section: SectionOf<'volunteerShifts'> }) {
  const c = s.content;
  const shifts = useLiveFeed('volunteerShifts')?.shifts ?? [];
  const days = new Map<string, Shift[]>();
  for (const sh of shifts) days.set(sh.start.slice(0, 10), [...(days.get(sh.start.slice(0, 10)) ?? []), sh]);
  const open = shifts.filter((sh) => sh.spotsLeft > 0);

  return (
    <Section type="volunteerShifts" variant="schedule" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      {shifts.length === 0 ? (
        <Empty text={c.emptyText ?? 'New shifts are posted every week. Check back soon.'} />
      ) : (
        <div className="cs-shifts">
          <div className="cs-shifts__days">
            {[...days].map(([day, list]) => (
              <section key={day} className="cs-shifts__day">
                <h3 className="cs-h3">{when(day)}</h3>
                <ul>
                  {list.map((sh) => (
                    <li key={sh.id} className="cs-shift" data-full={sh.spotsLeft === 0 || undefined}>
                      <span className="cs-shift__time">{span(sh.start, sh.end)}</span>
                      <span className="cs-shift__what">
                        <strong>{sh.title}</strong>
                        <small>{sh.location}</small>
                      </span>
                      <span className="cs-shift__spots">{sh.spotsLeft === 0 ? 'Full' : `${sh.spotsLeft} of ${sh.spots} open`}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <div className="cs-panel cs-panel--sticky" data-bg="surface">
            {c.closed || open.length === 0 ? (
              <ClosedNote text={c.closed ? 'Shift sign-ups are closed.' : 'Every shift is full. Thank you! New ones are posted every week.'} />
            ) : (
              <EngageForm
                kind="shiftSignup"
                consent={formConsent('shiftSignup', c.consent)}
                submitLabel={c.submitLabel}
                options={{ shift: open.map((sh) => ({ value: sh.id, label: `${formatShortDate(sh.start)}, ${parseLocal(sh.start).time} · ${sh.title}` })) }}
              />
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

// ---- Host an event ---------------------------------------------------------------

export function HostEventSection({ section: s }: { section: SectionOf<'hostEvent'> }) {
  const c = s.content;
  return (
    <Section type="hostEvent" variant="steps" style={s.style} defaultBg="alt" id={s.id}>
      <div className="cs-host">
        <div className="cs-host__copy">
          <SectionHead heading={c.heading} intro={c.body} />
          {c.steps && c.steps.length > 0 && (
            <ol className="cs-host__steps">
              {c.steps.map((st, i) => (
                <li key={i}>
                  <span className="cs-host__n">{i + 1}</span>
                  <div>
                    <strong>{st.title}</strong>
                    <p>{st.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {c.media && <Media media={c.media} ratio="16/9" className="cs-host__media" />}
        </div>
        <div className="cs-panel" data-bg="surface">
          {c.closed ? (
            <ClosedNote text="We aren’t scheduling new events right now. Thank you for offering." />
          ) : (
            <EngageForm kind="hostEvent" consent={formConsent('hostEvent', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Press desk -------------------------------------------------------------------

export function PressRequestSection({ section: s }: { section: SectionOf<'pressRequest'> }) {
  const c = s.content;
  return (
    <Section type="pressRequest" variant="desk" style={s.style} id={s.id}>
      <div className="cs-desk">
        <div className="cs-desk__copy">
          <SectionHead heading={c.heading} intro={c.body} />
          <ul className="cs-desk__links">
            {c.pressEmail && (
              <li>
                <Icon name="mail" size={20} />
                <a href={`mailto:${c.pressEmail}`}>{c.pressEmail}</a>
              </li>
            )}
            {c.pressKitHref && (
              <li>
                <Icon name="download" size={20} />
                <a href={c.pressKitHref}>Download the press kit</a>
              </li>
            )}
          </ul>
        </div>
        <div className="cs-panel" data-bg="surface">
          {c.closed ? (
            <ClosedNote text={c.pressEmail ? `Write to ${c.pressEmail} for press requests.` : 'Press requests are closed.'} />
          ) : (
            <EngageForm kind="pressRequest" consent={formConsent('pressRequest', c.consent)} submitLabel={c.submitLabel} />
          )}
        </div>
      </div>
    </Section>
  );
}

// ---- Live updates (staff posts) ----------------------------------------------------

export function LiveUpdatesSection({ section: s }: { section: SectionOf<'liveUpdates'> }) {
  const c = s.content;
  const items = useLiveFeed('liveUpdates')?.items ?? [];
  return (
    <Section type="liveUpdates" variant="timeline" style={s.style} id={s.id}>
      <div className="cs-updates">
        <SectionHead heading={c.heading} intro={c.intro} />
        {items.length ? (
          <ol className="cs-feedline">
            {items.map((u) => {
              const href = safeHref(u.href);
              return (
                <li key={u.id}>
                  <time dateTime={u.postedAt}>
                    {formatShortDate(u.postedAt)} · {parseLocal(u.postedAt).time}
                  </time>
                  <div className="cs-feedline__body">
                    {u.title && <h3 className="cs-h3">{u.title}</h3>}
                    <p>{u.body}</p>
                    {href && (
                      <a className="cs-btn cs-btn--ghost" href={href} rel="noopener noreferrer">
                        <span>Read more</span>
                        <Icon name="arrow" size={18} />
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <Empty text={c.emptyText ?? 'Updates from the campaign will appear here.'} />
        )}
      </div>
    </Section>
  );
}

// ---- The candidate today (staff posts) -----------------------------------------------

export function CandidateTodaySection({ section: s }: { section: SectionOf<'candidateToday'> }) {
  const c = s.content;
  const stops = useLiveFeed('candidateToday')?.stops ?? [];
  return (
    <Section type="candidateToday" variant="itinerary" style={s.style} defaultBg="deep" id={s.id}>
      <div className="cs-itin">
        <div className="cs-itin__head">
          <SectionHead heading={c.heading} intro={c.intro} />
          {stops[0] && (
            <p className="cs-itin__day">
              <Icon name="calendar" size={20} />
              <span>{when(stops[0].start)}</span>
            </p>
          )}
        </div>
        {stops.length ? (
          <ol className="cs-itin__stops">
            {stops.map((st) => (
              <li key={st.id}>
                <time dateTime={st.start}>{parseLocal(st.start).time}</time>
                <div>
                  <strong>{st.place}</strong>
                  {st.note && <span>{st.note}</span>}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <Empty text={c.emptyText ?? 'The schedule for the next stops will be posted here.'} />
        )}
      </div>
    </Section>
  );
}

// ---- Fact check (staff posts) ---------------------------------------------------------

export function FactCheckSection({ section: s }: { section: SectionOf<'factCheck'> }) {
  const c = s.content;
  const items = useLiveFeed('factCheck')?.items ?? [];
  return (
    <Section type="factCheck" variant="cards" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      {items.length ? (
        <ul className="cs-facts">
          {items.map((f) => {
            const href = safeHref(f.source);
            return (
              <li key={f.id} className="cs-fact">
                <p className="cs-fact__tag">The claim</p>
                <p className="cs-fact__claim">{f.claim}</p>
                <p className="cs-fact__tag cs-fact__tag--fact">
                  <Icon name="check" size={16} /> The facts
                </p>
                <p className="cs-fact__text">{f.fact}</p>
                <p className="cs-fact__foot">
                  <time dateTime={f.postedAt}>{formatShortDate(f.postedAt)}</time>
                  {href && (
                    <a href={href} rel="noopener noreferrer">
                      Source
                    </a>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty text={c.emptyText ?? 'Nothing to correct yet.'} />
      )}
    </Section>
  );
}

/** Reused by the gallery and tests to name the views. */
export const ENGAGE_VIEWS = {
  petition: PetitionSection,
  pledge: PledgeSection,
  yardSign: YardSignSection,
  rideToPolls: RideToPollsSection,
  issuePoll: IssuePollSection,
  neighborhoodConcerns: NeighborhoodConcernsSection,
  askCandidate: AskCandidateSection,
  storyShare: StoryShareSection,
  communityEndorsers: CommunityEndorsersSection,
  eventRsvp: EventRsvpSection,
  volunteerShifts: VolunteerShiftsSection,
  hostEvent: HostEventSection,
  pressRequest: PressRequestSection,
  liveUpdates: LiveUpdatesSection,
  candidateToday: CandidateTodaySection,
  factCheck: FactCheckSection,
} as const;
