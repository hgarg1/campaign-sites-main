import { donateLink, type SectionOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon } from '../icons';
import { Button, daysBetween, formatDate, formatMoney, Media, Section, SectionHead } from '../primitives';

type Donate = SectionOf<'donate'>;
type Signup = SectionOf<'signup'>;
type Goal = SectionOf<'donationGoal'>;
type Merch = SectionOf<'merch'>;

/** The section's donate link: its own URL or the site's, with the tracking code the processor accepts. */
function useDonate(own?: string, ownRefcode?: string) {
  const site = useSite();
  const base = own ?? site.donateUrl ?? '/donate';
  const refcode = ownRefcode ?? site.refcode;
  return { href: donateLink(base, { refcode }), amountHref: (amount: number) => donateLink(base, { amount, refcode }) };
}

export function DonateSection({ section: s }: { section: Donate }) {
  const c = s.content;
  const { href, amountHref } = useDonate(c.donateUrl, c.refcode);
  const cta = { label: c.ctaLabel, target: 'donate' as const, href };
  if (s.variant === 'band') {
    return (
      <Section type="donate" variant="band" style={s.style} defaultBg="brand" id={s.id}>
        <div className="cs-donate-band">
          <div>
            <h2 className="cs-h2">{c.heading}</h2>
            {c.body && <p className="cs-lede">{c.body}</p>}
          </div>
          <div className="cs-donate-band__cta">
            <Button cta={cta} size="lg" icon />
            {c.note && <p className="cs-fine">{c.note}</p>}
          </div>
        </div>
      </Section>
    );
  }
  if (s.variant === 'amountLadder') {
    const amounts = c.amounts ?? [25, 50, 100, 250];
    return (
      <Section type="donate" variant="amountLadder" style={s.style} defaultBg="deep" id={s.id}>
        <div className="cs-donate-ladder">
          <SectionHead heading={c.heading} intro={c.body} />
          <ul className="cs-ladder" data-count={amounts.length + 1}>
            {amounts.map((a, i) => (
              <li key={a}>
                <a className="cs-ladder__amt" href={amountHref(a)} rel="noopener noreferrer" data-featured={i === 1 || undefined}>
                  {formatMoney(a)}
                </a>
              </li>
            ))}
            <li>
              <a className="cs-ladder__amt cs-ladder__amt--other" href={href} rel="noopener noreferrer">
                Other
              </a>
            </li>
          </ul>
          {c.note && <p className="cs-fine">{c.note}</p>}
        </div>
      </Section>
    );
  }
  // split
  return (
    <Section type="donate" variant="split" style={s.style} id={s.id} bleed>
      <div className="cs-donate-split">
        <Media media={c.media} className="cs-donate-split__media" />
        <div className="cs-donate-split__panel" data-bg="accent">
          <h2 className="cs-h2">{c.heading}</h2>
          {c.body && <p className="cs-lede">{c.body}</p>}
          {c.amounts && (
            <ul className="cs-chips">
              {c.amounts.map((a) => (
                <li key={a}>
                  <a href={amountHref(a)} rel="noopener noreferrer">
                    {formatMoney(a)}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <Button cta={cta} size="lg" icon />
          {c.note && <p className="cs-fine">{c.note}</p>}
        </div>
      </div>
    </Section>
  );
}

const FIELDS: Record<Signup['content']['formKind'], Array<{ name: string; label: string; type: string; auto: string; wide?: boolean; optional?: boolean }>> = {
  volunteer: [
    { name: 'firstName', label: 'First name', type: 'text', auto: 'given-name' },
    { name: 'lastName', label: 'Last name', type: 'text', auto: 'family-name' },
    { name: 'email', label: 'Email', type: 'email', auto: 'email', wide: true },
    { name: 'phone', label: 'Mobile phone', type: 'tel', auto: 'tel', optional: true },
    { name: 'zip', label: 'ZIP code', type: 'text', auto: 'postal-code' },
  ],
  updates: [
    { name: 'email', label: 'Email', type: 'email', auto: 'email', wide: true },
    { name: 'zip', label: 'ZIP code', type: 'text', auto: 'postal-code' },
    { name: 'phone', label: 'Mobile phone', type: 'tel', auto: 'tel', optional: true },
  ],
  contact: [
    { name: 'name', label: 'Name', type: 'text', auto: 'name' },
    { name: 'email', label: 'Email', type: 'email', auto: 'email' },
    { name: 'message', label: 'Message', type: 'textarea', auto: 'off', wide: true },
  ],
};

/** The form posts to the renderer's endpoint; the field set is fixed per kind. Works without JavaScript. */
export function SignupForm({ content: c, compact }: { content: Signup['content']; compact?: boolean }) {
  const site = useSite();
  const fields = FIELDS[c.formKind];
  return (
    <form className={compact ? 'cs-form cs-form--compact' : 'cs-form'} method="post" action={site.formAction(c.formKind)}>
      <div className="cs-form__grid">
        {fields.map((f) => (
          <label key={f.name} className={f.wide ? 'cs-field cs-field--wide' : 'cs-field'}>
            <span>
              {f.label}
              {f.optional && <small> (optional)</small>}
            </span>
            {f.type === 'textarea' ? (
              <textarea name={f.name} rows={4} required />
            ) : (
              <input name={f.name} type={f.type} autoComplete={f.auto} required={!f.optional} inputMode={f.name === 'zip' ? 'numeric' : undefined} />
            )}
          </label>
        ))}
      </div>
      {c.interests && c.interests.length > 0 && (
        <fieldset className="cs-interests">
          <legend>I can help with</legend>
          {c.interests.map((it) => (
            <label key={it} className="cs-pill-check">
              <input type="checkbox" name="interests" value={it} />
              <span>{it}</span>
            </label>
          ))}
        </fieldset>
      )}
      <input className="cs-hp" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <button className="cs-btn cs-btn--primary cs-btn--lg" type="submit">
        <span>{c.submitLabel}</span>
        <Icon name="arrow" size={18} />
      </button>
      <p className="cs-consent">{c.consent.email}</p>
      {c.consent.sms && <p className="cs-consent">{c.consent.sms}</p>}
    </form>
  );
}

export function SignupSection({ section: s }: { section: Signup }) {
  const c = s.content;
  if (s.variant === 'inline') {
    return (
      <Section type="signup" variant="inline" style={s.style} defaultBg="accent" id={s.id}>
        <div className="cs-signup-inline">
          <div>
            <h2 className="cs-h2">{c.heading}</h2>
            {c.body && <p>{c.body}</p>}
          </div>
          <SignupForm content={c} compact />
        </div>
      </Section>
    );
  }
  if (s.variant === 'split') {
    return (
      <Section type="signup" variant="split" style={s.style} id={s.id}>
        <div className="cs-signup-split">
          <div className="cs-signup-split__art">
            <Media media={c.media} ratio="4/5" />
          </div>
          <div>
            <SectionHead heading={c.heading} intro={c.body} />
            <SignupForm content={c} />
          </div>
        </div>
      </Section>
    );
  }
  return (
    <Section type="signup" variant="card" style={s.style} defaultBg="brand" id={s.id}>
      <div className="cs-signup-card" data-bg="surface">
        <SectionHead heading={c.heading} intro={c.body} className="cs-head--center" />
        <SignupForm content={c} />
      </div>
    </Section>
  );
}

export function DonationGoalSection({ section: s }: { section: Goal }) {
  const c = s.content;
  const site = useSite();
  const { href } = useDonate(c.donateUrl, c.refcode);
  const pct = Math.min(100, Math.round((c.raised / c.goal) * 100));
  const left = c.deadline ? Math.max(0, daysBetween(site.today, c.deadline)) : undefined;
  const cta = { label: c.ctaLabel, target: 'donate' as const, href };
  const meta = (
    <p className="cs-goal__meta">
      <strong>{formatMoney(c.raised)}</strong> of {formatMoney(c.goal)}
      {left !== undefined && (
        <>
          {' '}
          · {left} {left === 1 ? 'day' : 'days'} left
        </>
      )}
    </p>
  );
  if (s.variant === 'bar') {
    return (
      <Section type="donationGoal" variant="bar" style={s.style} defaultBg="alt" id={s.id}>
        <div className="cs-goal-bar">
          <div>
            <h2 className="cs-h2">{c.heading}</h2>
            {c.body && <p>{c.body}</p>}
          </div>
          <div className="cs-goal-bar__meter">
            {meta}
            <div className="cs-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${pct}% of goal`}>
              <span style={{ width: `${pct}%` }} />
            </div>
            <div className="cs-goal-bar__foot">
              <span className="cs-goal__pct">{pct}%</span>
              <Button cta={cta} icon />
            </div>
          </div>
        </div>
      </Section>
    );
  }
  return (
    <Section type="donationGoal" variant="thermometer" style={s.style} defaultBg="deep" id={s.id}>
      <div className="cs-goal-thermo">
        <div className="cs-thermo" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${pct}% of goal`}>
          <div className="cs-thermo__tube">
            <span style={{ height: `${pct}%` }} />
            {[25, 50, 75].map((t) => (
              <i key={t} style={{ bottom: `${t}%` }} />
            ))}
          </div>
          <div className="cs-thermo__bulb">{pct}%</div>
        </div>
        <div>
          <h2 className="cs-h2">{c.heading}</h2>
          {c.body && <p className="cs-lede">{c.body}</p>}
          {meta}
          <Button cta={cta} size="lg" icon />
          <p className="cs-fine">Updated {formatDate(c.asOf)}</p>
        </div>
      </div>
    </Section>
  );
}

export function MerchSection({ section: s }: { section: Merch }) {
  const c = s.content;
  return (
    <Section type="merch" variant="tiles" style={s.style} id={s.id}>
      <SectionHead heading={c.heading} intro={c.note} />
      <ul className="cs-merch">
        {c.items.map((m, i) => (
          <li key={i} className="cs-merch__item">
            <a href={m.href} rel="noopener noreferrer">
              <Media media={m.media} ratio="1/1" />
              <span className="cs-merch__name">{m.name}</span>
              {m.price && <span className="cs-merch__price">{m.price}</span>}
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
