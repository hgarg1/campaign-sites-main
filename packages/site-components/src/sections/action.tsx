import { consentHash, donateLink, FORM_FIELDS, goalKey, HONEYPOT_FIELD, type SectionOf } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { useLiveFeed } from '../live';
import { Icon } from '../icons';
import { Button, daysBetween, formatDate, formatMoney, Media, Section, SectionHead, SectionHeading } from '../primitives';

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
            <SectionHeading>{c.heading}</SectionHeading>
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
          <SectionHeading>{c.heading}</SectionHeading>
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

/**
 * The form posts to the renderer's endpoint; the field set is fixed per kind
 * (FORM_FIELDS). Works without JavaScript. `_c` and `_cs` fingerprint the
 * consent wording shown, so the server stores that exact text (PW-116). SMS
 * consent is its own unticked box, separate from email.
 */
export function SignupForm({ content: c, compact }: { content: Signup['content']; compact?: boolean }) {
  const site = useSite();
  const fields = FORM_FIELDS[c.formKind];
  const hasPhone = fields.some((f) => f.type === 'tel');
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
              <textarea name={f.name} rows={4} maxLength={f.max} required />
            ) : (
              <input
                name={f.name}
                type={f.type === 'zip' ? 'text' : f.type}
                autoComplete={f.autoComplete}
                maxLength={f.max}
                required={!f.optional}
                inputMode={f.type === 'zip' ? 'numeric' : undefined}
              />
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
      {c.consent.sms && hasPhone && (
        <label className="cs-consent cs-consent--check">
          <input type="checkbox" name="smsConsent" value="yes" />
          <span>{c.consent.sms}</span>
          <input type="hidden" name="_cs" value={consentHash(c.consent.sms)} />
        </label>
      )}
      <input className="cs-hp" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <input type="hidden" name="_c" value={consentHash(c.consent.email)} />
      <button className="cs-btn cs-btn--primary cs-btn--lg" type="submit">
        <span>{c.submitLabel}</span>
        <Icon name="arrow" size={18} />
      </button>
      <p className="cs-consent">
        <span data-nosnippet="">{c.consent.email}</span>
      </p>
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
            <SectionHeading>{c.heading}</SectionHeading>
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

/**
 * PW-414: the totals come only from the processors' webhooks, through the
 * `donationGoal` live feed. When that data is missing or stale (no webhook,
 * nothing received for 30 days, failing credentials, or the feed could not be
 * loaded) the section renders nothing rather than a wrong number. The
 * editor's preview shows it at zero with a note instead.
 */
export function DonationGoalSection({ section: s }: { section: Goal }) {
  const c = s.content;
  const site = useSite();
  const feed = useLiveFeed('donationGoal');
  const { href } = useDonate(c.donateUrl, c.refcode);
  const totals = feed?.status === 'ok' ? feed.totals[goalKey(c)] : undefined;
  if (!totals && !site.preview) return null;
  const donors = c.measure === 'donors';
  const raised = totals ? (donors ? totals.donors : totals.raised) : 0;
  const amount = (n: number) => (donors ? n.toLocaleString('en-US') : formatMoney(n));
  const asOf = totals ? feed?.asOf : undefined;
  const pct = Math.min(100, Math.round((raised / c.goal) * 100));
  const left = c.deadline ? Math.max(0, daysBetween(site.today, c.deadline)) : undefined;
  const cta = { label: c.ctaLabel, target: 'donate' as const, href };
  const meta = (
    <p className="cs-goal__meta">
      <strong>{amount(raised)}</strong> of {amount(c.goal)}
      {donors && ' donors'}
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
            <SectionHeading>{c.heading}</SectionHeading>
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
            {!totals && <p className="cs-fine">Progress shows here once contributions arrive from your processor.</p>}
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
          <SectionHeading>{c.heading}</SectionHeading>
          {c.body && <p className="cs-lede">{c.body}</p>}
          {meta}
          <Button cta={cta} size="lg" icon />
          {asOf ? <p className="cs-fine">Updated {formatDate(asOf)}</p> : <p className="cs-fine">Progress shows here once contributions arrive from your processor.</p>}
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
      <ul className="cs-merch-grid">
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
