# ADR 0003 — Where campaign sites live (SEO-41)

**Status:** Decided 2026-12-10: **option A**. Campaign sites stay subdomains of
campaign-sites.com and `SITES_DOMAIN` stays unset. The code for option C stays (see "What is
built"), so a later move needs only the domain, DNS and the setting. With A, SEO-47's abuse
controls carry the risk (see Consequences), so `WEB_RISK_API_KEY` matters more. Slugs that name
our own mail hosts are reserved: Resend sends from `team.campaign-sites.com`.
**Amends:** [ADR 0001](0001-renderer-hosting-and-platform-domain.md), decision 1.
**Context:** [SEO_PLAN 0.1.1](../SEO_PLAN.md)

## The problem

Every campaign site is `<slug>.campaign-sites.com`, the same registrable domain as the marketing
site and the dashboard. Several systems judge a whole registrable domain at once:

- **Google Safe Browsing.** One phishing or malware page on any subdomain (a fake candidate site,
  a hijacked one) can put a red warning in front of every campaign site *and* campaign-sites.com,
  in Chrome, Firefox, Safari and Gmail.
- **Spam and reputation systems** in search and email treat the subdomains as one site to a
  degree Google does not document. A campaign that draws abuse reports draws them on us.
- **Cookies.** A cookie set for `.campaign-sites.com` reaches every campaign site and the
  dashboard.

GitHub (`github.io` vs `github.com`), Vercel (`vercel.app` vs `vercel.com`) and Netlify
(`netlify.app`) keep user sites on a separate domain listed on the Public Suffix List (PSL), so
that each user site is its own "site" to browsers and to Safe Browsing.

## Options

| Option | Isolation | Cost |
|---|---|---|
| A. Keep subdomains of campaign-sites.com | None | Nothing now. The risk grows with every site. |
| B. Put campaign-sites.com on the PSL | Each site isolated | The apex becomes a public suffix itself: the dashboard's cookies and the marketing site would have to move to another host. PSL changes take weeks to ship in browsers and are hard to undo. |
| **C. A separate sites domain, on the PSL** | Each site isolated, and all of them isolated from the dashboard and the marketing site | One domain, its wildcard certificate and DNS, `SITES_DOMAIN` set on both projects, a PSL pull request. Old addresses redirect for good. |

## Proposal: C, now

Few sites are live (four on 2026-12-08, all test sites), so the move costs almost nothing today
and more with every launch: each moved site loses a few weeks of ranking while search engines
follow the redirects.

1. Register a short, neutral domain for sites. It should read well in front of a candidate's
   slug (`jordan.<domain>`). It must not look official or partisan: avoid `.gov`-like words
   and party words. The renderer project serves it; the web project does not.
2. DNS as in ADR 0001 for the new zone: `*` and `*.preview` CNAMEs to the renderer, with
   `_acme-challenge` delegation for the wildcard certificates.
3. Set `SITES_DOMAIN` (and `NEXT_PUBLIC_SITES_DOMAIN` for the dashboard's client) on both
   Vercel projects, then deploy the renderer, then the web app.
4. Submit the domain to the PSL (github.com/publicsuffix/list, "private domains" section,
   with the `_psl` TXT record it asks for), **once there are thousands of users**. The PSL
   guidelines (read 2026-12-10) say "projects not serving more then thousands of users are
   quite likely to be declined", and the PR template asks for the number of thousands of
   users served. They also require more than two years left on the registration when the PR
   is opened, kept above one year after; a role-based contact address answered within 30
   days; and an abuse contact (an abuse page, abuse@ or security@, and a `security.txt`
   Contact). The `_psl` TXT record holds the PR's URL and stays after the merge. There is no
   promised review time. Until the listing, the separate domain still keeps every campaign
   site off campaign-sites.com's reputation and cookies; only the sites' isolation from
   *each other* waits for the PSL.
5. Add the new domain as a Search Console *domain* property and submit no sitemap for it
   (each site names its own in robots.txt).
6. Keep `*.campaign-sites.com` pointing at the renderer **for good**. Its subdomains now
   answer 308 to the same slug and path on the sites domain (robots.txt lets crawlers in so
   they see the redirects; sitemap.xml redirects too).

## What is built (SEO-41)

- `apps/sites/src/lib/host.ts`: `SITES_DOMAIN` (default: `PLATFORM_DOMAIN`). Sites and
  previews resolve under it; `<slug>.<platform>` becomes `legacy-site` and the bare sites
  domain `sites-apex`, and the proxy answers both with 308s. Canonicals, sitemaps and the
  no-site page use the sites domain.
- `apps/web/src/lib/site-address.ts`: the same setting for every address the dashboard,
  notifications, the site monitor and preview links build. Custom domains under either of
  our domains are refused.
- With `SITES_DOMAIN` unset nothing changes, which the tests check.

## Consequences

- The campaign-sites.com brand is no longer in campaign addresses; campaigns that care use
  their own domain (most serious campaigns do).
- The no-site page and the funnel links still point to campaign-sites.com for sign-up.
- If option A is kept instead, SEO-47's abuse controls (verification before indexing, Safe
  Browsing checks in the site monitor, a takedown runbook) matter even more.
