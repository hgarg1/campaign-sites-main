import { consentHash, donateLink, HONEYPOT_FIELD, type Chrome, type NavItem } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon } from './icons';
import { Button, Media } from './primitives';
import { Socials } from './sections/info';
import { LEGAL_LINKS } from './legal';

function Brand({ name, logo }: { name: string; logo?: Chrome['header']['logo'] }) {
  return (
    <a className="cs-brand" href="/">
      {logo ? <Media media={logo} className="cs-brand__logo" fit="contain" eager sizes="2.5rem" /> : <span className="cs-brand__mark" aria-hidden="true" />}
      <span className="cs-brand__name">{name}</span>
    </a>
  );
}

export function Header({
  header,
  name,
  office,
  items = header.nav,
  current,
}: {
  header: Chrome['header'];
  name: string;
  office?: string;
  /** The links to show; SiteFrame passes siteNav(spec). */
  items?: NavItem[];
  /** The current page's path, marked with aria-current. */
  current?: string;
}) {
  const nav = (
    <ul className="cs-nav__list">
      {items.map((n) => (
        <li key={n.href}>
          <a href={n.href} aria-current={n.href === current ? 'page' : undefined}>
            {n.label}
          </a>
        </li>
      ))}
    </ul>
  );
  return (
    <header className={`cs-header cs-header--${header.variant}`} data-bg={header.variant === 'transparent' ? undefined : header.variant === 'centered' ? 'surface' : 'surface'}>
      <div className="cs-container cs-header__bar">
        <Brand name={name} logo={header.logo} />
        {header.variant === 'centered' && office && <p className="cs-header__office">{office}</p>}
        <nav className="cs-nav" aria-label="Main">
          {nav}
        </nav>
        <div className="cs-header__actions">
          {header.cta && <Button cta={header.cta} />}
          {/* Small screens: a no-JS disclosure menu. */}
          <details className="cs-menu">
            <summary aria-label="Menu">
              <span className="cs-menu__bars" aria-hidden="true" />
            </summary>
            <nav className="cs-menu__panel" aria-label="Main" data-bg="surface">
              {nav}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

export function AnnouncementBar({ bar }: { bar: NonNullable<Chrome['announcement']> }) {
  const body = (
    <>
      <span>{bar.text}</span>
      {bar.href && <Icon name="arrow" size={16} />}
    </>
  );
  return (
    <div className="cs-announce" data-bg={bar.tone}>
      <div className="cs-container">{bar.href ? <a href={bar.href}>{body}</a> : <p>{body}</p>}</div>
    </div>
  );
}

export function MobileDonateBar({ label }: { label: string }) {
  const site = useSite();
  return (
    <div className="cs-mdb" data-bg="deep">
      <span className="cs-mdb__who">{site.candidateName}</span>
      <a className="cs-btn cs-btn--primary" href={site.donateUrl ? donateLink(site.donateUrl, { refcode: site.refcode }) : '/donate'} data-cta="donate">
        <span>{label}</span>
      </a>
    </div>
  );
}

export function Footer({ footer: spec, name }: { footer: Chrome['footer']; name: string }) {
  const site = useSite();
  // The legal links are always rendered below; drop spec links that duplicate them.
  const legalHrefs = new Set(LEGAL_LINKS.map((l) => l.href));
  const footer = { ...spec, links: spec.links.filter((l) => !legalHrefs.has(l.href)) };
  const legal = (
    // SEO-14: the legal lines are on every page; they must never be the search snippet.
    <div className="cs-footer__legal" data-nosnippet="">
      <p className="cs-paidfor">{footer.paidForBy}</p>
      {footer.disclaimers.map((d, i) => (
        <p key={i} className="cs-disclaimer">
          {d}
        </p>
      ))}
      <ul className="cs-footer__legal-links">
        {LEGAL_LINKS.map((l) => (
          <li key={l.href}>
            <a href={l.href}>{l.label}</a>
          </li>
        ))}
      </ul>
    </div>
  );
  if (footer.variant === 'compact') {
    return (
      <footer className="cs-footer cs-footer--compact" data-bg="deep">
        <div className="cs-container">
          <div className="cs-footer__row">
            <span className="cs-brand__name">{name}</span>
            <ul className="cs-footer__links">
              {footer.links.map((l) => (
                <li key={l.href}>
                  <a href={l.href}>{l.label}</a>
                </li>
              ))}
            </ul>
            <Socials socials={footer.socials} />
          </div>
          {legal}
        </div>
      </footer>
    );
  }
  return (
    <footer className={`cs-footer cs-footer--${footer.variant}`} data-bg="deep">
      <div className="cs-container">
        {footer.variant === 'expanded' && footer.signup && (
          <div className="cs-footer__signup">
            <h2 className="cs-h3">{footer.signup.heading}</h2>
            <form className="cs-form cs-form--inline" method="post" action={site.formAction('updates')}>
              <label className="cs-field">
                <span className="cs-sr">Email</span>
                <input type="email" name="email" placeholder="Email address" autoComplete="email" required />
              </label>
              <label className="cs-field">
                <span className="cs-sr">ZIP code</span>
                <input type="text" name="zip" placeholder="ZIP" autoComplete="postal-code" inputMode="numeric" required />
              </label>
              <input className="cs-hp" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" aria-hidden="true" />
              <input type="hidden" name="_c" value={consentHash(footer.signup.consent)} />
              <button className="cs-btn cs-btn--primary" type="submit">
                <span>{footer.signup.submitLabel}</span>
              </button>
              <p className="cs-consent">
                <span data-nosnippet="">{footer.signup.consent}</span>
              </p>
            </form>
          </div>
        )}
        <div className="cs-footer__main">
          <div className="cs-footer__brand">
            <span className="cs-footer__name">{name}</span>
            {footer.tagline && <p>{footer.tagline}</p>}
            <Socials socials={footer.socials} />
          </div>
          {footer.links.length > 0 && (
            <nav aria-label="Footer">
              <ul className="cs-footer__links cs-footer__links--cols">
                {footer.links.map((l) => (
                  <li key={l.href}>
                    <a href={l.href}>{l.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {footer.address && (
            <address className="cs-footer__address">
              {footer.address.map((l, i) => (
                <span key={i}>{l}</span>
              ))}
            </address>
          )}
        </div>
        {legal}
      </div>
    </footer>
  );
}
