import type { SectionOf } from '@campaignsites/site-spec';
import { Icon } from '../icons';
import { Media, Section, SectionHead } from '../primitives';

type Issues = SectionOf<'issues'>;

export function IssuesSection({ section: s }: { section: Issues }) {
  const c = s.content;
  if (s.variant === 'cardGrid') {
    return (
      <Section type="issues" variant="cardGrid" style={s.style} id={s.id}>
        <SectionHead heading={c.heading} intro={c.intro} />
        <ul className="cs-issue-grid" data-count={c.items.length}>
          {c.items.map((it, i) => (
            <li key={i} className="cs-issue-card">
              {it.icon && (
                <span className="cs-issue-card__icon">
                  <Icon name={it.icon} size={28} />
                </span>
              )}
              <h3 className="cs-h3">{it.title}</h3>
              <p>{it.summary}</p>
              <MoreLink item={it} />
            </li>
          ))}
        </ul>
      </Section>
    );
  }
  if (s.variant === 'iconList') {
    return (
      <Section type="issues" variant="iconList" style={s.style} defaultBg="alt" id={s.id}>
        <div className="cs-issue-list">
          <div className="cs-issue-list__head">
            <SectionHead heading={c.heading} intro={c.intro} />
            <Media media={c.media} ratio="4/5" className="cs-issue-list__photo" />
          </div>
          <ul className="cs-issue-list__items">
            {c.items.map((it, i) => (
              <li key={i}>
                <span className="cs-issue-list__icon">
                  <Icon name={it.icon ?? 'check'} size={22} />
                </span>
                <div>
                  <h3 className="cs-h3">{it.title}</h3>
                  <p>{it.summary}</p>
                  <MoreLink item={it} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    );
  }
  if (s.variant === 'accordion') {
    return (
      <Section type="issues" variant="accordion" style={s.style} id={s.id}>
        <div className="cs-issue-acc">
          <SectionHead heading={c.heading} intro={c.intro} />
          <div className="cs-accordion">
            {c.items.map((it, i) => (
              <details key={i} className="cs-accordion__item" open={i === 0}>
                <summary>
                  {it.icon && <Icon name={it.icon} size={22} />}
                  <span className="cs-accordion__title">{it.title}</span>
                  <span className="cs-accordion__chev" aria-hidden="true" />
                </summary>
                <div className="cs-accordion__body">
                  <p className="cs-accordion__summary">{it.summary}</p>
                  {it.body && <p>{it.body}</p>}
                  {it.points && (
                    <ul className="cs-checks">
                      {it.points.map((p, j) => (
                        <li key={j}>
                          <Icon name="check" size={18} />
                          {p}
                        </li>
                      ))}
                    </ul>
                  )}
                  <MoreLink item={it} />
                </div>
              </details>
            ))}
          </div>
        </div>
      </Section>
    );
  }
  // detail: one long block per issue, alternating with a numbered rail
  return (
    <Section type="issues" variant="detail" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.intro} />
      <ol className="cs-issue-detail">
        {c.items.map((it, i) => (
          <li key={i} className="cs-issue-detail__item" id={it.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}>
            <div className="cs-issue-detail__rail">
              {/* SEO-9: a page about one issue does not number it. */}
              {c.items.length > 1 && <span className="cs-issue-detail__num">{String(i + 1).padStart(2, '0')}</span>}
              {it.icon && <Icon name={it.icon} size={30} />}
            </div>
            <div className="cs-issue-detail__body">
              <h3 className="cs-h2">{it.title}</h3>
              <p className="cs-lede">{it.summary}</p>
              {it.body && <p>{it.body}</p>}
              {it.points && (
                <ul className="cs-checks">
                  {it.points.map((p, j) => (
                    <li key={j}>
                      <Icon name="check" size={18} />
                      {p}
                    </li>
                  ))}
                </ul>
              )}
              <MoreLink item={it} />
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** An issue's link: its own page (SEO-9) or wherever the campaign pointed it. */
function MoreLink({ item: it }: { item: Issues['content']['items'][number] }) {
  if (!it.href) return null;
  return (
    <a className="cs-more" href={it.href}>
      Read the plan<span className="cs-sr"> on {it.title}</span> <Icon name="arrow" size={16} />
    </a>
  );
}
