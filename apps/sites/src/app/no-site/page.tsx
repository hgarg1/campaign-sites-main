import type { Metadata } from 'next';
import { FUNNEL, funnelLink, platformOrigin } from '../../lib/funnel';
import { platformDomainFromEnv, sitesDomainFromEnv } from '../../lib/host';
import './no-site.css';

/**
 * PW-417: an address with no campaign site, on the platform's own hosts:
 * unknown and unpublished subdomains, expired preview links, malformed and
 * reserved names. A missing page on a live site gets site/[slug]/not-found.tsx
 * instead, and a custom domain with no site gets domain/not-found.tsx, which
 * names no platform.
 *
 * The headline tells a visitor looking for a campaign that there is none here,
 * and tells someone running for office that the address could be theirs. The
 * page then asks for one thing, the campaign's name, and hands it to sign-up
 * with where the visitor came from. Help for the visitor who wanted a
 * particular campaign, or a preview, sits below.
 *
 * The proxy rewrites to it with status 404. It is a page, not a not-found
 * boundary: Next renders a nested not-found only in the browser, and this one
 * must be plain HTML, with no client script, like every renderer page.
 */
export const dynamic = 'force-static';
export const metadata: Metadata = { title: 'Nobody’s campaigning here yet · CampaignSites', robots: { index: false, follow: false } };

const PLATFORM = platformDomainFromEnv();
const SITES = sitesDomainFromEnv();
const PROOF = ['Party-neutral', 'Accessibility built in', 'Plans from $99 a month'];
const CHECKS = ['Paid-for-by disclaimer', 'Donation links work', 'Readable contrast'];

function Check() {
  return (
    <svg className="ns-check" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="10" />
      <path d="M5.8 10.4l2.7 2.7 5.7-6" />
    </svg>
  );
}

export default function NoSite() {
  return (
    <div className="ns">
      <div className="ns-glow" aria-hidden="true" />

      <header className="ns-nav">
        <a className="ns-brand" href={funnelLink('/', 'brand')}>
          <span className="ns-logo" aria-hidden="true" />
          CampaignSites
        </a>
        <nav aria-label="CampaignSites">
          <a href={funnelLink('/', 'how-it-works', 'how-it-works')}>How it works</a>
          <a className="ns-signin" href={funnelLink('/login', 'sign-in')}>
            Sign in
          </a>
        </nav>
      </header>

      <main>
        <section className="ns-hero" aria-labelledby="ns-heading">
          <div className="ns-copy">
            <p className="ns-chip">
              <span>404</span> No site at this address
            </p>
            <h1 id="ns-heading">
              Nobody’s campaigning here. <span className="ns-yet">Yet.</span>
            </h1>
            <p className="ns-lead">
              Running for office? Tell us about your race and we draft a designed, accessible site for it, check the
              disclaimer and donation links, and wait for your approval before anything goes live.
            </p>

            <form className="ns-form" action={`${platformOrigin()}/get-started`} method="get">
              {Object.entries({ ...FUNNEL, utm_content: 'start-form' }).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <label className="ns-sr" htmlFor="ns-campaign">
                Your campaign’s name
              </label>
              <input
                id="ns-campaign"
                name="campaign"
                type="text"
                maxLength={120}
                autoComplete="organization"
                placeholder="Your campaign’s name"
              />
              <button type="submit">
                Start your site <span aria-hidden="true">→</span>
              </button>
            </form>

            <ul className="ns-proof">
              {PROOF.map((p) => (
                <li key={p}>
                  <Check />
                  {p}
                </li>
              ))}
            </ul>
          </div>

          <SitePreview />
        </section>

        <section className="ns-help" aria-label="If you were looking for something else">
          <div>
            <h2>Looking for a campaign?</h2>
            <p>The link may have a typo, or the site may have moved or come down. Ask the campaign for its address.</p>
          </div>
          <div>
            <h2>Followed a preview link?</h2>
            <p>Preview links expire. Open the preview again from your dashboard.</p>
          </div>
        </section>
      </main>

      <footer className="ns-foot">
        <p>CampaignSites builds websites for candidates, causes and parties of every stripe.</p>
        <a href={funnelLink('/', 'footer')}>{PLATFORM}</a>
      </footer>
    </div>
  );
}

/**
 * A drawing of the kind of site the product makes, at the kind of address this
 * one could be, with the checks every build passes. Decorative, so hidden from
 * assistive tech. The candidate is fictional.
 */
function SitePreview() {
  return (
    <div className="ns-art" aria-hidden="true">
      <div className="ns-window">
        <div className="ns-bar">
          <i />
          <i />
          <i />
          <span>your-campaign.{SITES}</span>
        </div>
        <div className="ns-site-nav">
          <b>ALVAREZ</b>
          <span>Issues</span>
          <span>Events</span>
          <em>Donate</em>
        </div>
        <div className="ns-site-hero">
          <small>District 4 · City Council</small>
          <strong>Maria Alvarez</strong>
          <p>Safer streets, open budgets, and a city hall that answers the phone.</p>
          <div>
            <em>Join the campaign</em>
            <u>Volunteer</u>
          </div>
        </div>
        <div className="ns-site-cards">
          {['Public safety', 'Housing', 'Transparency'].map((t) => (
            <div key={t}>
              <i />
              <b>{t}</b>
              <s />
              <s />
            </div>
          ))}
        </div>
        <div className="ns-site-foot">Paid for by Alvarez for Council</div>
      </div>
      {CHECKS.map((c, i) => (
        <span key={c} className={`ns-badge ns-badge-${i + 1}`}>
          <Check />
          {c}
        </span>
      ))}
    </div>
  );
}
