import type { Metadata } from 'next';
import { FUNNEL, funnelLink, platformOrigin } from '../../lib/funnel';

/**
 * PW-417: an address with no campaign site, on the platform's own hosts:
 * unknown and unpublished subdomains, expired preview links, malformed and
 * reserved names. A missing page on a live site gets site/[slug]/not-found.tsx
 * instead, and a custom domain with no site gets domain/not-found.tsx, which
 * names no platform. Most visitors are looking for a campaign, so the
 * page helps them first; the rest of it is for people running for office, and
 * hands them to sign-up with the name they typed and where they came from.
 *
 * The proxy rewrites to it with status 404. It is a page, not a not-found
 * boundary: Next renders a nested not-found only in the browser, and this one
 * must be plain HTML, with no client script, like every renderer page.
 */
export const dynamic = 'force-static';
export const metadata: Metadata = { title: 'No campaign site here · Campaign Sites', robots: { index: false, follow: false } };

export default function NoSite() {
  return (
    <div className="no-site">
      <header className="no-site-top">
        <a className="no-site-brand" href={funnelLink('/', 'brand')}>
          Campaign Sites
        </a>
      </header>

      <main className="no-site-main">
        <section aria-labelledby="no-site-heading">
          <p className="no-site-code">404</p>
          <h1 id="no-site-heading">There’s no campaign site at this address</h1>
          <p>
            The link may have a typo, or the campaign may have moved or taken its site down. Check the address, or ask the
            campaign for its link.
          </p>
          <p className="no-site-aside">Followed a preview link? Preview links expire. Open the preview again from your dashboard.</p>
        </section>

        <section className="no-site-pitch" aria-labelledby="pitch-heading">
          <p className="no-site-eyebrow">Running for office?</p>
          <h2 id="pitch-heading">Get a campaign site you’re proud of</h2>
          <p>
            Tell us about your race and we draft a designed site from it, then check it for the paid-for-by disclaimer,
            working donation links and readable contrast. Nothing is published without your sign-off.
          </p>

          <form className="no-site-form" action={`${platformOrigin()}/get-started`} method="get">
            {Object.entries({ ...FUNNEL, utm_content: 'start-form' }).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <label htmlFor="no-site-campaign">Your campaign’s name</label>
            <div className="no-site-row">
              <input id="no-site-campaign" name="campaign" type="text" maxLength={120} autoComplete="organization" placeholder="Jordan for City Council" />
              <button type="submit">Start your site</button>
            </div>
          </form>

          <ul className="no-site-points">
            <li>
              <strong>Designed, not generated.</strong> Every layout comes from a professionally designed library.
            </li>
            <li>
              <strong>Guardrails for campaigns.</strong> Disclaimers, accessible color and text, and donation links only to
              trusted processors.
            </li>
            <li>
              <strong>Connected to your stack.</strong> Donors and volunteers go to the tools your team already runs on.
            </li>
          </ul>
          <p className="no-site-more">
            Plans start at $99 a month. <a href={funnelLink('/', 'how-it-works')}>See how it works</a>
          </p>
        </section>
      </main>
    </div>
  );
}
