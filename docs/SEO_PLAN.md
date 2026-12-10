# SEO plan: campaign sites and campaign-sites.com

Status 2026-12-09: every story is built except SEO-28, which waits for PW-250. Each story is
one commit on main, titled with its number. What each left undone, and what only the owner
can do, is under **Where it stands** below. The plan was first written 2026-12-08, after a
code-wide audit (both apps, `site-components`, `site-spec`, `ai-pipeline`,
`provisioning-core`, the domain and lifecycle code) and live checks of production.

## Where it stands

**Built, and doing its job once deployed:** SEO-1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
16, 20, 21, 22, 29, 30, 31, 40, 41, 42, 43, 44, 45, 46, 47. (SEO-4 became part of SEO-45.)

**Built, but waiting for a person before search engines see it.** The page or feature
exists and stays out of search, or is a 404, until the named field is set:

| Story | Waits for | Where |
|---|---|---|
| SEO-23 race pages | Someone who has worked each kind of race reads its page and sets `reviewedBy` | `apps/web/src/content/races.ts` |
| SEO-24 disclaimer guides | Counsel reviews each rule and sets `reviewed`, `source` and `checked` | `compliance-rules.json` |
| SEO-25 guides | A real author in `content/authors.ts` (with consent and a true bio), named in the guide, and `reviewedBy` set by someone who has run campaigns | `apps/web/src/content/guides.ts` |
| SEO-26 comparisons | A person reads every cited source, sets `checked` to that date and signs off in `reviewedBy`. The sources came from search results on 2026-12-09; prices especially need checking | `apps/web/src/content/comparisons.ts` |
| SEO-27 gallery and footer credit | Campaigns opting in on the launch page; the gallery is a 404 while nobody has | Tenant portal, launch page |
| SEO-9 issue pages | A campaign writing at least three issues of 80 words or more; no live site has yet | Derived when served |
| SEO-47 | Staff confirming each campaign is real before its pages are indexable | Admin portal |

**Not done, by decision or for later:**

- SEO-5: the platform's own strings stay English on a Spanish site, marked `lang="en-US"`;
  `hreflang` pairs come with PW-250.
- SEO-6: no VideoObject data: the spec has no upload date for a video.
- SEO-8: the voting page of an archived site sends visitors to the election office for
  results; the spec has no results link of its own.
- SEO-9: renaming an issue changes its address and the old one is a 404 (SEO-44 redirects
  cover spec pages only).
- SEO-14: no table of voting facts per state; a `/vote` page that only links to vote.gov
  stays out of the sitemap instead.
- SEO-16: the direction's two font files are not preloaded (the renderer would need to serve
  fonts from stable URLs); Fraunces keeps its SOFT and WONK axes (decided 2026-12-10: the
  hometown look stays, at about 84 KB); there is no measured fallback for condensed Archivo. The fallback faces only work
  where Arial or Liberation Sans is installed: a lab machine without them (a bare WSL image)
  measures layout shifts no visitor sees.
- SEO-21: Organization data has no `sameAs` until the company's own profiles exist.
- SEO-25: no blog posts yet; the plan's two a month need the authors.
- SEO-29: the marketing home page's JavaScript was not measured after the change.
- SEO-30: a closed job opening answers 200 with "This role has closed" and noindex, not 410.
- SEO-44: a removed page is still a 404, and staff have no screen to add a redirect by hand.
- SEO-47: no automatic match against FEC filings; staff confirm by hand.

**Owner actions** (settings and decisions, not code):

- SEO-41: decided 2026-12-10, sites stay subdomains of campaign-sites.com
  (`docs/adr/0003-campaign-sites-domain.md`). Nothing to set; SEO-47's controls below carry
  the shared-domain risk.
- Deploy: the web deploy applies the migrations these stories added (site identity, search
  verification, showcase, and earlier ones).
- Search Console: a Domain property for campaign-sites.com and for the sites domain; Bing
  Webmaster Tools for both.
- SEO-11: done 2026-12-10. One `INDEXNOW_KEY` is set on both projects' production
  environment and takes effect with the next deploy.
- SEO-47: create a Web Risk API key and set `WEB_RISK_API_KEY` on the web project. With
  sites on campaign-sites.com, this check is what catches a bad site before it taints the rest.
- SEO-22: done 2026-12-10. Speed Insights is on for both projects on the free tier (10,000
  events a month per team), with `@vercel/speed-insights` 2, which measures soft navigations.
  Plus ($10 per project a month and usage) is worth it once campaign sites have real traffic.
- Done 2026-12-10: `EMAIL_FROM` is "CampaignSites <noreply@team.campaign-sites.com>".
- The review fields in the table above.

There are three parts:

- **Part 0, guardrails.** These are the ways search engines can drop, distrust or block us
  all at once: wrong status codes, robots rules that hide takedowns, a domain decision that
  ties every campaign to every other campaign, and claims on our own site that we cannot back
  up. None of this gains rankings. All of it protects them, so it comes first.
- **Part A, the campaign sites** (`apps/sites`, sections from `packages/site-components`).
  Voters search for a person and a race, such as "Maria Ruiz sheriff" or "who is running
  for mayor of Riverbend". Every site has to win its own name, its race, and the
  questions voters ask near an election.
- **Part B, campaign-sites.com** (`apps/web`). Candidates, consultants and parties
  search for a product, such as "campaign website builder" or "city council campaign
  website". The site has to win those searches against general site builders and
  political platforms.

No keyword volumes are quoted here: we have no keyword tool data yet. Keywords are ranked
by intent and by how closely they match what the product does. Measurement (Part C)
is how we check them against real impressions.

---

## What is already in place

The page-level groundwork is good: canonical tags, per-host robots.txt and sitemaps,
social cards and basic structured data all exist. **What is missing is everything that
happens over time.** A site goes into maintenance, is suspended, archived, deleted or
renamed. A domain is added, removed or misconfigured. A page is renamed or dropped. Today
almost every one of those events sends search engines a wrong or misleading signal (Part 0).

| Area | Campaign sites | campaign-sites.com |
|---|---|---|
| Canonical URLs | The primary custom domain if it is ACTIVE, else `<slug>.campaign-sites.com` (`apps/sites/src/lib/seo.ts`) | Fixed origin `https://campaign-sites.com` on every page (`apps/web/src/lib/seo.ts`); `www`, `http`, trailing slashes and the `*.vercel.app` alias all 308 to it (checked live) |
| robots.txt | Per host: only a live site on its production host can be crawled; previews and deployments are blocked; test sites can be crawled so their noindex is seen | Blocks `/admin`, `/tenant`, `/api/`; sign-in pages stay crawlable and carry noindex |
| sitemap.xml | Every page of the live release plus the legal pages, `lastmod` = release date | Static pages, blog posts and jobs from Postgres, refreshed hourly (23 URLs live today) |
| Social cards | A 1200×630 image per page, themed, keyed by release (`/cs-og/...`) | One shared `/og` image |
| Structured data | Organization (campaign), Person (candidate), Event per event | Organization and WebSite on the home page, BlogPosting (job pages deliberately have no JobPosting data) |
| Noindex | Test sites, previews, form result pages | Sign-in, onboarding, invite and account pages |
| Images | `<picture>` with AVIF/WebP/JPEG, width and height, hero eager with `fetchpriority=high`, year-long immutable cache on `/cs-media` | Raw `<img>`, hotlinked |
| Server HTML | All section content is server-rendered; menus and accordions are `<details>`; no link needs JS | All marketing content is in the server HTML |

---

## Part 0: guardrails

### 0.1 Problems found

Severity: **critical** = can remove sites from search or flag the whole domain;
**high** = loses ranking pages or sends wrong signals at scale.

| # | Problem | What search engines see | Where |
|---|---|---|---|
| 0.1.1 | **Every campaign site shares the registrable domain with every other campaign and with our marketing site.** `campaign-sites.com` is not on the Public Suffix List, and the subdomains are not on a separate domain. **Critical.** | Google Safe Browsing and some spam systems judge by registrable domain. One phishing page on a hijacked or fake campaign subdomain can put a red interstitial in front of **every** campaign and campaign-sites.com, and every campaign's reputation is pooled with ours. GitHub (`github.io`) and Vercel (`vercel.app`) host user sites on a separate domain for this reason. | ADR 0001, decision 1 |
| 0.1.2 | **Non-NORMAL modes answer 200 with noindex on every URL**, nonexistent ones included. MAINTENANCE has no setter today, but SUSPENDED spreads to every site of every child org when an org is suspended (`org-cascade.ts:92`), and lasts until reinstatement. **Critical.** | A suspension of an hour is read as "this site asked to be removed": every page Google crawls in that time drops out, and comes back slowly. Every URL answering 200 is a soft 404. | `render-site.tsx:115,159-166`, `api/render/site/route.ts:67-70` |
| 0.1.3 | **robots.txt says `Disallow: /` for any site that is not live**: suspended, archived, unpublished, deleted. **High.** | Google cannot fetch the pages, so it never sees the noindex or the 404. The URLs stay as "Indexed, though blocked by robots.txt" with no snippet. The test-site code already avoids this, for this exact reason (`seo.ts:47-49`). | `apps/sites/src/lib/seo.ts:67` |
| 0.1.4 | **robots.txt answers `Disallow: /` with status 200 when the site lookup fails.** **High.** | A short web-app outage while Googlebot fetches robots.txt closes the site for up to a day, because Google caches a 200 robots.txt. A 5xx is retried and the last good copy is kept. | `robots.txt/route.ts:17-20` |
| 0.1.5 | **Deleting a site purges nothing and detaches no domain.** The renderer's site lookup is `force-cache` with only a tag, so the deleted site keeps serving indexable pages and its sitemap, and its domains stay on the Vercel project. **High.** | A deleted campaign stays in search, possibly for good. | `api/tenant/[orgId]/websites/[websiteId]/route.ts` DELETE: a bare `prisma.website.delete` |
| 0.1.6 | **A slug can be renamed through the API** with no purge, redirect or hold on the old slug. **High** (no UI yet). | Two hosts serve the same site while the old copy is cached; then every old URL gives 307 → 404 behind a `Disallow`. Another campaign can claim the old slug and inherit its indexed URLs and links. | `route.ts` PATCH, `data.slug = slug` |
| 0.1.7 | **A failed cache purge on publish is logged and never retried.** **High.** | Old titles, canonicals and removed pages can stay live indefinitely. The site monitor notices the release mismatch (`site-monitor.ts:117`) but does not purge. | `site-publish.ts:46-50` |
| 0.1.8 | **An ACTIVE custom domain can serve full copies while the canonical stays on the subdomain**, and a second ACTIVE domain is a full duplicate. `isPrimary` is set only at creation when there is no primary, can never change, and is not reassigned when the primary is removed or stuck in AWAITING_DNS/CONFLICT. The schema says other hosts redirect to the primary (`schema.prisma:374`); only Vercel's www/apex pair does. **High.** | Duplicate hosts; the campaign's own domain is not the one that ranks. | `domains/site-domains.ts:278,293`, `render/site/route.ts:47,56` |
| 0.1.9 | **Renamed and removed pages 404 with no redirect.** The editor's "Address" field renames a slug (`SiteEditor.tsx:574-578`); a rebuild can drop pages; `/events` and `/vote` vanish on a rebuild once the events or the election have passed (`fact-pages.ts:139-169`). **High.** | Every link and ranking earned by the old URL is lost at each change. | `site-spec` `Page` has no redirect field; `render-site.tsx:28-34` |
| 0.1.10 | **A site that goes away answers 307 (temporary) to `/~no-site`, then 404.** Checked live on `jordan.campaign-sites.com`. | "Temporary" keeps the URL in the index longer; a taken-down site should say 410. | `site/[slug]/layout.tsx:16` |
| 0.1.11 | **A MISCONFIGURED domain (two failed daily DNS checks) 404s at once** and the canonical and sitemap jump to the subdomain, then back. | Index churn on both hosts from a DNS check that may be wrong (for example a CDN in front). | `domains/verification.ts:233` |
| 0.1.12 | **Removing a domain detaches it at once**, with no redirect to the new canonical. | Every indexed URL and backlink on the old domain dies. | `site-domains.ts:360` (`finishRemoval`) |
| 0.1.13 | **Our marketing site makes claims the product cannot back.** "SOC 2 Type II certified with annual audits" (`integrations/page.tsx:160`, `about/page.tsx:189`); NGP VAN, Mailchimp, Zapier "5,000+ apps", GA4, Stripe and Slack listed as integrations (`integrations/page.tsx:18,57`, `pricing/page.tsx:53`, `features/page.tsx:117-180`), while the product has ActBlue, Anedot and WinRed (donate links, link checks, contribution webhooks) and Salesforce and HubSpot (contribution sync) only; "200+ campaign sites launched" and "$15M+ raised" (production has four sites, all test sites); a company timeline and three five-star testimonials nobody gave (`about/page.tsx`); "3,200+ campaigns" and "15% avg increase in donations" (`templates/page.tsx`); "99.99% uptime/SLA" (`about:245`, `pricing:84`, `contact:54`); "50+ designs". **Critical** for trust; also an FTC deceptive-claims risk. | Google's quality raters and systems weigh trustworthiness first for "Your Money or Your Life" topics, and elections are one. False certifications are the clearest negative trust signal there is. |
| 0.1.14 | **The live blog is seed data.** Four posts from `packages/database/prisma/seed.ts:51-278` with invented authors marked up as `Person` in BlogPosting, `publishedAt` backdated to 2025, a "case study" with unbacked numbers, a picsum placeholder cover. The five live job openings are seed jobs that take applications. **High.** | Fake bylines and dates go against Google's guidance on authorship and dates; fake job listings are a policy and legal risk. |
| 0.1.15 | **`/system-admin-portal-claims.json` is public** (200, 39 KB): the admin permission map, crawlable. | A security disclosure that search engines will index. | `apps/web/public/` |

### 0.2 Work, in order

**SEO-40 · Remove claims we cannot back (0.1.13, 0.1.14). Small. Do this week.**
Remove "SOC 2", the uptime figures and SLA, "50+ designs", and every integration that
`packages/integrations` does not implement; say "coming" only where a story exists.
Unpublish the seed posts, or rewrite them under a real author (or the organisation) with
true dates and without the case-study numbers. Confirm the five jobs are real or close them.
Move `system-admin-portal-claims.json` out of `public/`. Add a test that the marketing pages'
integration names come from the integrations package's list, so the two cannot drift.

**SEO-41 · Decide where campaign sites live, before there are many (0.1.1). Decision, then medium.**
Every site launched on `<slug>.campaign-sites.com` makes moving later cost more, because a
move resets those sites' rankings for a few weeks even with 301s. The options:

| Option | Safe Browsing and reputation | Brand in the URL | Cost |
|---|---|---|---|
| A. Keep subdomains of `campaign-sites.com`, do nothing | Pooled: one bad site can flag all | Yes | None now; the risk grows with every site |
| B. Add `campaign-sites.com` to the Public Suffix List | Isolated per site | Yes | The apex is then a public suffix itself, which breaks cookies scoped to it; the marketing app and dashboard would need their own host. PSL entries take weeks to land and are hard to undo. |
| **C. Serve campaign subdomains from a separate domain (for example `<slug>.campaignsites.vote` or similar), listed on the PSL** | Isolated per site, and isolated from the marketing site and dashboard | Partly | One domain, a wildcard certificate, a renderer config change, and 301s for sites already live. Cheapest now. |

Recommendation: **C**, now, while few sites are live. Write it as an amendment to ADR 0001.
Whatever is chosen, add the abuse controls in SEO-47.

**SEO-42 · Status codes that tell the truth (0.1.2, 0.1.3, 0.1.4, 0.1.10). Medium. The core of Part 0.**
A cached page cannot change its own status, so the status is decided in the proxy, before
the cache, from a small host → state map that the web app writes on every mode change,
delete and domain change. Global Config (formerly Edge Config) is the fitting store: the
proxy reads it with no network round trip.

| Site state | Every page | robots.txt | sitemap.xml |
|---|---|---|---|
| NORMAL | 200, as now | As now | As now |
| MAINTENANCE | **503** with `Retry-After: 3600`, no noindex | As in NORMAL (crawling must continue) | As in NORMAL |
| SUSPENDED, first 14 days | **503** with `Retry-After: 86400`, no noindex | As in NORMAL | As in NORMAL |
| SUSPENDED, after 14 days | 404, noindex | `Allow: /` with no sitemap | 404 |
| ARCHIVED | See SEO-8: the site stays readable | As in NORMAL | As in NORMAL |
| Unpublished or deleted | **410** | `Allow: /` with no sitemap, so crawlers see the 410 | 404 |
| Slug never used | 404 (the no-site page, as now, without the 307 first) | `Disallow: /`, as now | 404 |
| Lookup failed | Last good cached copy, else 503 | **503**, never a 200 `Disallow` | 503 |

Tests in `apps/sites/test/seo.test.ts` for each row.

**SEO-43 · Delete, rename and purge safely (0.1.5, 0.1.6, 0.1.7). Small to medium.**
Deleting a site first unpublishes it (purge, then 410 through SEO-42), then removes each
domain from the Vercel project, then deletes the rows. A slug rename on a site that has ever
been live is refused, or keeps an alias that 308-redirects the old subdomain to the new one,
and the old slug is held for a year. A failed purge is retried with backoff, and a release
mismatch found by the site monitor triggers a fresh purge.

**SEO-44 · Redirects for renamed and removed pages (0.1.9). Medium.**
At publish, compare the new release's slugs with the previous live release's. A renamed page
(same page id, new slug) gets a stored 301 from old to new; a removed page gets a 301 to the
closest parent (usually home) if it had links or traffic, else 410. Stored per website, served
by the proxy, kept for a year, editable by staff. Fact pages whose date has passed (`/events`,
`/vote`) are kept with a "past" state rather than dropped; see SEO-8.

**SEO-45 · Domains that keep their rankings (0.1.8, 0.1.11, 0.1.12). Medium.**
- A domain becomes primary when it is the first one to go ACTIVE, and the primary moves to
  another ACTIVE domain when it is removed. Add a "Make primary" action.
- Every non-primary ACTIVE host 308-redirects, path kept, to the primary. So does the
  `<slug>.campaign-sites.com` subdomain (this was SEO-4).
- MISCONFIGURED keeps serving with the same canonical and only alerts; the switch to 404 waits
  until the domain has failed for 14 days.
- A removed domain stays attached for 180 days, redirecting to the new canonical while its
  DNS still points at us, and the campaign is told to use Search Console's Change of Address.
  Built 2026-12-10 (owner's decision): a domain removed while it serves is RETIRED. Every path
  308-redirects to the site's main address, worked out per request, so it follows a later
  change of main address. The hourly hygiene sweep detaches it after 180 days. "Release now"
  detaches it at once; connecting it again sends it back to the DNS check; deleting the site
  detaches it with the rest. A domain that never went live is removed at once, as before.

**SEO-46 · Search checks in the site monitor (0.1.7 and everything above). Small.**
Add to `api/cron/site-monitor`, for every live, non-test site: the home page answers 200 with
`redirect: 'manual'`, carries no `noindex` and no `X-Robots-Tag: noindex`; robots.txt is not
`Disallow: /`; the canonical is on the expected host; non-primary hosts redirect; sitemap.xml
answers 200. Also check the reverse: a test site *does* carry noindex. Sites in other modes are
checked against the SEO-42 table instead of skipped. Any failure alerts staff.

**SEO-47 · Abuse controls that protect every other site (0.1.1). Small to medium.**
A fake or hijacked campaign site is the most likely cause of a Safe Browsing flag or a manual
action. Before a new site's first publish is indexable: check that the candidate and office
match a public filing or that staff have confirmed them, and keep the site noindex until then.
Add the Google Safe Browsing Lookup API to the site monitor for every live host, and register
the platform domain(s) with Google's Search Console so security issues reach us. Write a
takedown runbook (suspend → 503 → 410) that uses SEO-42.

---

## Part A: campaign sites

### A1. Problems found

A read-only check of the six newest releases in production (2026-12-08), followed by a code
audit, found:

| # | Problem | Effect | Where |
|---|---|---|---|
| A1.1 | **The home page title is "Home".** The renderer adds the site name to every page title except the home page, and generated home pages are titled "Home". | The page that should rank for the candidate's name shows "Home" as its headline in Google and as the link preview title. The biggest on-page problem. | `render-site.tsx`, `baseMetadata`: `page.slug ? \`${page.title} \| ${name}\` : page.title` |
| A1.2 | **Generated inner pages have no meta description.** Only the home page gets one (from the hero call). About, Issues and Contact have none. (Endorsements, Events and Vote do: `fact-pages.ts:134,148,166`.) | Google writes its own snippet from whatever text it finds first, often the navigation or the disclaimer. | `packages/ai-pipeline/src/generate/assemble.ts` keeps `pageDescription` for the home hero only |
| A1.3 | Social card titles are the bare page title ("About", "Issues"), without the candidate or office. | Shared links on Facebook, X and in texts say only "About". | `render-site.tsx`, `openGraph.title`, `twitter.title` |
| A1.4 | `<html lang="en">` is fixed, even when `site.locale` is `es-US`; and nothing in `site-components` reads the locale, so the legal pages, dates, event kinds, "Skip to content", "until Election Day" and the "Most common" badge (CSS `content:`) stay English. Translated sections from the editor's translate action sit on pages declared English. | Mixed-language pages contradict any `lang` or `hreflang` we set. | `apps/sites/src/app/layout.tsx`; `legal.tsx:55-111`, `primitives.tsx:220-252`, `hero.tsx:127`, `sections.css:110` |
| A1.5 | A site with a custom domain is still served in full on `<slug>.campaign-sites.com`, with only a canonical tag pointing to the domain. | Two copies of every page. Now part of SEO-45. | `apps/sites/src/proxy.ts`, `site` case |
| A1.6 | Every site sends a 204 for `favicon.ico`: no icon at all. | Google shows a generic globe next to every campaign in mobile results. | `apps/sites/src/app/favicon.ico/route.ts` |
| A1.7 | The Person entry says only "Candidate for {office}": no photo, party, place or election. The spec has no site-level candidate photo, so it must come from sections. | Less for Google to build a knowledge panel or a candidate result from. | `structuredData` in `apps/sites/src/lib/seo.ts` |
| A1.8 | An archived site replaces every page with "This campaign has ended", at 200 with noindex, behind `Disallow: /`. | The record of the campaign, and every link to it, is lost; officeholders who won lose the pages that ranked for their name. | `MODE_NOTICE` in `render-site.tsx` |
| A1.9 | **Inner pages without a hero have no `<h1>`.** Only the hero, legal and system pages render one; the templates' About, Issues and Contact pages often have no hero, and the generator does not keep a hero first on inner pages, so an h1 can come after h2s. | No main heading on the pages that should rank for "{name} bio" and "{name} on the issues". Google leans on the h1 when it rewrites a title. | `hero.tsx:11-13`, `primitives.tsx:60`, `templates.ts:76-161`, `ai-pipeline/src/generate/plan.ts:310` |
| A1.10 | **The home h1 is the slogan; "{Name} for {Office}" is a `<p class="cs-eyebrow">` above it.** | The strongest on-page signal carries "A promise voters will remember" instead of the candidate's name. | `hero.tsx:35-36`, `primitives.tsx:53` |
| A1.11 | **The hero animation starts the h1, text and photo at opacity 0** (`animation-fill-mode: both`, delays up to .28 s, the photo fades in over 1.1 s from .15 s). | Chrome records LCP only when the element paints at non-zero opacity: field LCP is up to about 1.25 s worse on every site, every visit. | `site-components/src/styles/motion.css:34-40` |
| A1.12 | **The legal pages are the same on every site** (privacy about 260 words, accessibility about 130, only the name and email change), indexable and listed in every sitemap. The `/vote` page is fixed text apart from dates. | Hundreds of near-identical pages across hosts: Google clusters them and may pick another campaign's copy as canonical. Template pages that only swap a name are what "scaled content abuse" describes. | `legal.tsx:55-111`, `seo.ts:87-93`, `fact-pages.ts:89-106,167` |
| A1.13 | **Thin pages when the brief is thin.** The prompt says "write around" a missing fact; the issues section always fills the layout's minimum; About and Issues are always built. | Pages with little to say, written by AI, on many hosts: the pattern Google's helpful-content and scaled-content systems demote. | `copy.ts:223,548`, `plan.ts:799-802` |
| A1.14 | **Template placeholders can go live**: the publish check matches only strings that are *entirely* in brackets, so the eyebrow `[Candidate] for [Office]` passes. | Placeholder text indexed under a candidate's name. | `site-spec/src/placeholders.ts:7`, `templates.ts:92,153` |
| A1.15 | **Event times are wrong in structured data**: local times are sent as UTC (`T…:00Z`), all-day events become midnight UTC (the previous evening in US time zones), and past events are still `EventScheduled`. | Wrong times in Google's event results; possible rich-result removal. | `fact-pages.ts:62`, `seo.ts:117-131` |
| A1.16 | The home description is truncated at 160 characters mid-word before its length check runs, and the prompt gives no guidance on what it should contain. | Cut-off snippets; descriptions without the name, office or place. | `copy.ts:182,198,614` |
| A1.17 | `Disallow: /thanks` is a prefix rule, so it also blocks any page whose slug starts with "thanks" (`/thanksgiving-drive`); the slug rule allows that. Same for the other system slugs. | A real page silently uncrawlable. | `seo.ts:73` |
| A1.18 | Images: plain `<img>` for non-asset sources has no width or height; the header logo is lazy-loaded above the fold; full-bleed heroes use `sizes` of 50vw on desktop, so the hero downloads at half width; no `max-image-preview:large`. | Layout shift, a soft hero, and smaller previews in Discover and image results. | `primitives.tsx:155-179`, `chrome.tsx:145`, `hero.tsx:70,146` |
| A1.19 | Videos are click-to-load links with no `VideoObject` data, no upload date and, without a poster, a generic placeholder thumbnail. | Campaign videos never appear in video results. | `sections/media.tsx:115-137`, `site-spec/src/sections.ts:229-236` |
| A1.20 | Generic alt text: with no uploader description the pipeline writes the candidate's name, or "{name} on the campaign trail" for every collage photo; the audit only checks that alt is not empty. | Weak image search, repeated alt text. | `copy.ts:126,194`, `rules.ts:305-311` |
| A1.21 | Fonts: nothing preloads the two files a site's direction uses; Fraunces is imported with all axes (121 KB vs 37 KB); bold-grassroots headings reflow when Archivo arrives (the Arial fallback cannot match `font-stretch: 85%`). | Slower text paint and some CLS. | `apps/sites/src/app/layout.tsx:8`, `styles/fonts.css` |
| A1.22 | Repeated footer boilerplate (paid-for-by line, up to three 400-character disclaimers, consent text) can outweigh a short page. | The disclaimer becomes the snippet on thin pages. | `chrome.tsx:233-248,290` |
| A1.23 | Slugs that look like tests (`jordan-test`, `demo-maria`) go live indexable unless staff set the test flag by hand; only the exact slugs `test` and `demo` are reserved. A real site flagged as a test by mistake is noindexed with no alert. | Test content indexed under real-looking names, or a real campaign silently missing. | `apps/web/src/lib/website-slug.ts:14-23` |
| A1.24 | Headings misused: stat labels and "days until …" are h3s; sections with no heading go straight to card h3s. | A noisy outline; minor. | `cards.tsx:16,123,136`, `sections.ts:191,226` |

### A2. Keywords every campaign site must cover

The keywords are built from the spec's own fields, so each site gets its own set:
`candidateName`, `office`, `jurisdiction`, `party`, `electionDate` (year), the issue
titles, and the facts from the brief (endorsers, event places). The table says which page
must answer each search, and which words its title, description and first heading must carry.

| Search type | Example searches (Maria Ruiz, Sheriff, Calloway County, 2026) | Page that must answer | Must carry |
|---|---|---|---|
| Name | "maria ruiz", "maria ruiz calloway county" | Home | Full name + place in the title and in the h1 |
| Name + office | "maria ruiz sheriff", "maria ruiz for sheriff" | Home | "{Name} for {Office}" in the title and the h1 |
| The race | "calloway county sheriff race", "calloway county sheriff candidates 2026", "who is running for sheriff in calloway county" | Home and About | Office + place + year in the description and in body text |
| The person | "maria ruiz bio", "who is maria ruiz", "maria ruiz background" | About | Name, office and place in the title and h1; career facts in the text |
| Issues | "maria ruiz on public safety", "maria ruiz position on jail overcrowding" | Issues (later, one page per issue: SEO-9) | Name + issue in each issue heading |
| Endorsements | "maria ruiz endorsements", "who endorsed maria ruiz" | Endorsements (PW-249, live) | Name + "endorsements" in the title |
| Events | "maria ruiz town hall", "maria ruiz events near me" | Events (PW-249, live) + Event data | Event title, date, venue, city |
| Voting | "calloway county election date 2026", "where do i vote calloway county", "voter registration deadline texas" | Vote (PW-249, live) | Place + election date + deadlines from the brief, plus a link to the official county or state election office |
| Action | "donate to maria ruiz", "volunteer for maria ruiz campaign", "maria ruiz yard sign" | Home donate and sign-up sections; Contact | Name + action in headings and button labels |
| Contact | "maria ruiz campaign contact", "maria ruiz campaign email" | Contact | Email (already in Organization data) |
| Spanish (when the brief asks for it) | "maria ruiz sheriff español", "elección condado calloway" | The Spanish pages (PW-250) | Spanish title and description; `hreflang` pairs |

Title and description patterns (titles at most 60 characters, descriptions 120 to 155;
when a title would run long, the place is dropped before the office):

| Page | Title | Description starts with |
|---|---|---|
| Home | `{Name} for {Office}, {Jurisdiction}` | Who they are and what they will do, from the hero call, naming office, place and year |
| About | `About {Name}, candidate for {Office}` | The first lines of the bio |
| Issues | `{Name} on the issues: {first two issue titles}` | The issue titles in a sentence |
| Endorsements | `{Name} endorsements` | The count and the best-known names, from the brief |
| Events | `Meet {Name}: campaign events` | The next event's date and place |
| Vote | `How to vote in {Jurisdiction}, {Year}` | The election date and the first deadline |
| Contact | `Contact the {Name} campaign` | How to reach the campaign |
| Legal pages | `{Legal title} · {Site name}` | None: these are noindex (SEO-14) |

### A3. Work for campaign sites, in order

**SEO-1 · Fix the home title and the social card titles (A1.1, A1.3). Small.**
Home renders `{Name} for {Office}, {Jurisdiction}` (shortened to fit 60 characters), or the
page title when staff have changed it from "Home". Every social card title carries the
site name. A test in `apps/sites/test/seo.test.ts` fails on a bare "Home" title.

**SEO-2 · A description for every page (A1.2, A1.16). Small to medium.**
Write `pageDescription` for every generated page, not only the home hero: each page's
first written section returns one, in the same call, under the same "facts only" rule. The
prompt names what it must carry (name, office, place, year on Home). Over 155 characters is
rejected and retried, not cut. Code-built pages already have template descriptions.

**SEO-3 · Page titles that carry the name and office (A2 table). Small.**
The patterns above, applied at render time from `spec.site`, so existing releases are
fixed by the next publish without a rebuild. Staff overrides in the editor win.

**SEO-4 · Redirect the subdomain to the custom domain (A1.5).** Now part of SEO-45.

**SEO-5 · Language (A1.4). Small, then part of PW-250.**
Now: `<html lang>` from `spec.site.locale`; `lang="es"` on a section the editor translated,
until PW-250. The platform strings in `site-components` (legal pages, dates, event kinds,
labels, the CSS badge) come from a table keyed by locale, through `SiteContext`. With the
bilingual site (PW-250): each page names its twin with `alternates.languages`, both list
each other, plus `x-default`; the sitemap lists both.

**SEO-6 · Richer, correct structured data (A1.7, A1.15, A1.19). Small.**
Person gets `image` (the bio or hero portrait), `affiliation` with the party when the brief
gives one, `homeLocation` (the jurisdiction) and `description`. Add `BreadcrumbList` on inner
pages. Events: a structured `address` (`PostalAddress` with city and state), times with the
site's time-zone offset (add `timeZone` to the spec, from the jurisdiction's state), a date
only for all-day events, and past events left out. Videos: `VideoObject` with `name`,
`embedUrl`, `thumbnailUrl` and `uploadDate` (a new field). Test against Google's Rich Results
Test before shipping. (FAQPage data is left out: Google shows FAQ results only for
government and health sites since 2023.)

**SEO-7 · A favicon for each site (A1.6). Small.**
Generated from the logo when there is one, else a monogram in the theme's brand color,
served per release like the social card images, at `/favicon.ico` and as a 180×180
`apple-touch-icon`. Google needs at least 48×48 to show it.

**SEO-8 · Keep archived sites readable (A1.8). Medium.**
An archived site keeps its pages, indexable, with a banner ("This campaign has ended")
above them; donate and sign-up forms are removed; events show as past and `/vote` says the
election is over and links to the results. robots.txt and the sitemap stay as in NORMAL. A
site taken down for good answers 410 (SEO-42). Ties into the lifecycle work in M3.

**SEO-9 · One page per issue. Medium.**
For sites with three or more issues and enough text, each issue gets its own page at
`/issues/<issue>` (title `{Name} on {issue}`), linked from the issues overview. This
answers "{name} position on {issue}" directly. Needs a nested slug in the spec
(`page.slug` is one segment today), so it comes after the others.

**SEO-10 · SEO checks at publish. Small to medium.**
Release verification cannot hold these where the plan first put them: it renders only the
page body with the site name as `<title>`, it runs only for pipeline builds and inherited
updates (editor publishes are never verified), and any failure blocks. So: move
`pageMeta`/`baseMetadata` from `apps/sites` into a shared package, and run these checks in
`publishWebsite` next to `auditForPublish`, as **warnings** shown to staff: exactly one h1 per
page; title within 60 characters and not a bare page name; description 120 to 155; no
bracketed placeholder anywhere in a string (fixes A1.14, and this one *blocks*); every image
has specific, non-repeated alt text (A1.20); no page slug starts with a system slug
(A1.17); slug or name looks like a test or demo while the test flag is off (A1.23).

**SEO-11 · Tell search engines on publish. Small.**
After a publish, ping IndexNow (Bing, Yandex, Seznam) with the changed URLs. IndexNow needs
a key file on every host it submits for, so the renderer serves `/<key>.txt` on every live
host. Google has no ping; it reads the sitemap's `lastmod`, which already changes on each
release.

**SEO-12 · The launch checklist for campaigns (content, not code). Small.**
A page in the tenant portal and in the launch email that tells the campaign what only
it can do: verify the site in Search Console (SEO-15 makes this one click), claim the
candidate's Google knowledge panel, add the site to their Ballotpedia page, Vote411 and the
county election office's candidate list, link it from every social profile (those links
feed `sameAs`), and ask endorsers and local news to link to it. These links do more for
ranking on a candidate's name than anything on the page.

**SEO-13 · Put the candidate in the h1 (A1.9, A1.10). Small.**
On the home page the hero's eyebrow becomes part of the h1 (`<h1><span class="cs-eyebrow">Maria
Ruiz for Sheriff</span> A safer Calloway County</h1>`, same look). On a page whose first
section is not a hero, the first section's heading is promoted to h1 through context; a page
with no heading gets the page title as a visually quiet h1. Lint: a hero, when present, is
the first section on any page. Stat labels and countdown labels become `<p>` (A1.24).

**SEO-14 · Cut the duplicate and thin pages (A1.12, A1.13, A1.22). Small to medium.**
The privacy and accessibility pages become `noindex, follow` and leave the sitemap. `/vote`
gets local facts (the state's registration and early-voting deadlines, the county election
office with a link, from `compliance-rules.json` or a new election-facts table) or is noindex
until it has them. The pipeline drops a page whose facts are missing (no bio, no About page)
instead of writing around the gap. `data-nosnippet` on the footer's legal block and consent
text, so it never becomes the snippet.

**SEO-15 · Search Console for custom domains without DNS. Small.**
A campaign on a custom domain needs its own Search Console property, and most cannot add a
DNS record. Add `searchConsoleToken` to the spec and render it as
`<meta name="google-site-verification">` (and the Bing equivalent) on the home page, set from
the tenant portal. The `campaign-sites.com` domain property covers the subdomains (or the new
domain's, after SEO-41).

**SEO-16 · Core Web Vitals on campaign sites (A1.11, A1.18, A1.21). Small.**
The hero animates `transform` only, never opacity, on the h1 and the photo. `sizes="100vw"`
on full-bleed and poster heroes; the header logo loads eagerly; width and height on every
`<img>`. Preload the two Latin woff2 files of the site's direction; import Fraunces by weight
only; a metric-matched fallback for condensed Archivo. Add `max-image-preview:large` to the
robots meta of live pages. `robots.txt` rules for system pages end in `$`.

---

## Part B: campaign-sites.com

### B1. Problems found

| # | Problem | Effect |
|---|---|---|
| B1.1 | Page titles and first headings are generic. Titles are "Features", "Product", "Pricing", "Integrations"; headings are slogans ("Your stack, amplified", "Giving campaign teams superpowers"). Only the templates page names what people search for. | The words people search with ("campaign website builder", "political website") are missing from the places Google weighs most. |
| B1.2 | No page for any kind of race. The home page mentions "a city council race" once. | Nothing to rank for "city council campaign website", "school board campaign website" and the like, which are the searches of first-time candidates, the largest group. |
| B1.3 | No comparison pages. | Candidates comparing tools search "NationBuilder alternative", "Squarespace for political campaigns", "WordPress campaign website". We are absent from those searches. |
| B1.4 | Only 4 blog posts, all seed data (0.1.14). | No answers to the how-to searches candidates make before they buy. |
| B1.5 | The compliance rules (`packages/site-spec/src/compliance-rules.json`) are not published anywhere public. | "Political ad disclaimer requirements {state}" is a search every campaign makes; we already have the data to answer it for each state. |
| B1.6 | Organization data has no logo (the mark exists only as SVG) and no `sameAs`. No `SoftwareApplication` or `Offer` data on pricing. BlogPosting has no `dateModified` (the sitemap has the date, the page does not), no image fallback, no author URL, no publisher logo. | No logo in the brand's knowledge panel; no price in product results; weaker article results. |
| B1.7 | The brand is written three ways: "CampaignSites", "Campaign Sites" (the test-site notice, the invite page), and the domain "campaign-sites". The invite page's title reads "Join your team \| Campaign Sites · CampaignSites". | Searches for the brand compete with the generic phrase. |
| B1.8 | Google Search Console is verified by a DNS record, but there is no Bing Webmaster Tools verification, no `llms.txt` and no Speed Insights. | Half the measurement this plan needs is missing. |
| B1.9 | No Spanish page. | The product builds Spanish and bilingual sites (PW-250), but nobody searching in Spanish finds it. |
| B1.10 | **Body text ships at `opacity: 0` until JavaScript runs**: framer-motion `initial={{opacity:0}}` with `whileInView`. Live counts: 24 hidden elements on `/about`, 12 on `/features`, 4 on `/blog`. | Text invisible to anything that does not run JS, and possibly read as hidden text; later paint. |
| B1.11 | **About 193 KB of gzipped JS on the home page across 13 scripts.** `marketing-layout.tsx` is a client component that pulls framer-motion into every marketing page for the mobile menu; the root layout wraps every route in `MotionProvider`; the inner heroes run scroll-linked transforms. | Worse INP and TBT, which feed Core Web Vitals. |
| B1.12 | **Blog posts and job pages are rendered on every request** (`private, no-store`, cache MISS live): no `revalidate`, no `generateStaticParams`. | Slow TTFB and LCP on the pages meant to rank. |
| B1.13 | **A database error is cached as empty content.** `public-content.ts:63-66,91-94` returns `[]` on error, so the sitemap drops every post and job for an hour, and `/blog` says "No articles found". Redis caches posts and jobs for an hour with no invalidation; closed jobs 404 rather than 410. | A blip removes the blog from the sitemap; unpublished posts stay up for an hour. |
| B1.14 | **Thin and hidden content.** `/templates` shows no templates (though `public/templates/*.webp` exist) and "Browse Templates" goes to `/contact`; feature and integration details live only in `onClick` modals; pricing CTAs are `onClick` buttons, not links. | The pages that should rank for "campaign website templates" and "{processor} integration" have the least crawlable text. |
| B1.15 | Small leaks. `/domains/connect/callback` answers 200, indexable, with the home page's title. `/tenant-chooser` is linked from every 404 page but blocked by `Disallow: /tenant`, so its noindex is never seen. `manifest.json` lists screenshots that 404. Raw `<img>` with no width/height on the blog; `images.domains` is deprecated. robots.txt has a non-standard `Host:` line. | "Indexed, though blocked by robots.txt" entries; CLS on the blog; noise. |

### B2. Keyword map

Each cluster has one page that owns it. Owning means the keyword (or a close variant) is
in the title, the first heading, the description and the opening paragraph, and the page
links to its siblings. **Every claim on an owner page must be true today** (SEO-40).

**Tier 1: product searches (ready to buy)**

| Keywords | Owner page | Change |
|---|---|---|
| campaign website builder, political campaign website builder, campaign website, political website builder | `/` | Title `Campaign website builder for candidates · CampaignSites`; first heading keeps the promise and names the thing ("Build your campaign website in minutes") |
| candidate website, website for political candidates, political candidate website | `/` and `/features` | `/features` title `Campaign website features for candidates` |
| campaign website templates, political website templates, campaign website design, campaign website examples | `/templates` | Show the templates (the `.webp` files exist) with real text per template; add examples once campaigns agree (SEO-27) |
| campaign website cost, campaign website pricing, how much does a campaign website cost | `/pricing` | Title `Campaign website pricing: plans from $99 a month`; FAQ answering cost questions on the page |
| AI campaign website builder, AI political website | `/product` | Title `AI campaign website builder: from brief to site` |
| ActBlue website integration, WinRed donation page, Anedot campaign website, campaign donation page, campaign CRM integration | `/integrations` | Title `ActBlue, WinRed and Anedot integrations` (plus HubSpot and Salesforce in the body); one section per integration that exists, rendered on the page, not in a modal. NGP VAN only when built. |
| accessible campaign website, ADA compliant campaign website, WCAG campaign website | `/features#accessibility` now, its own page later | A dedicated page once there is enough to say |
| secure campaign website, campaign website security | `/security` | Title `Campaign website security`; only practices we follow today |
| white label campaign websites, campaign websites for consultants, party website builder, county party website | New `/for/parties` and `/for/consultants` | New pages (B3) |
| nonpartisan campaign website, bipartisan campaign website platform | `/about` | "Party-neutral" is our word; add the searched words beside it |

**Tier 2: race pages (first-time candidates)**

One page each under `/for/`, with the race's own needs, an example section layout, a
fitting template, and the price. Start with the races that have the most candidates:

`school-board`, `city-council`, `mayor`, `county-commission`, `sheriff`, `judge`
(judicial campaigns have their own rules), `state-legislature`, `congress`, `ballot-measure`
(issue campaigns), `party` (county and state parties).

Keywords per page: "{race} campaign website", "website for {race} candidate",
"running for {race} website", "{race} campaign website template".

**Tier 3: comparisons**

`/compare/nationbuilder`, `/compare/squarespace`, `/compare/wix`, `/compare/wordpress`.
Facts only, dated, with a fair table; no claims we cannot back. Keywords: "{tool} alternative
for campaigns", "{tool} for political campaigns", "{tool} vs campaign sites".

**Tier 4: answers (blog and guides)**

| Keywords | Page |
|---|---|
| how to make a campaign website, how to build a political website | Guide: `/guides/campaign-website` |
| what to put on a campaign website, campaign website checklist, campaign website must-haves | Guide: `/guides/campaign-website-checklist` |
| paid for by disclaimer, political ad disclaimer requirements, campaign finance disclaimer | Guide: `/guides/paid-for-by-disclaimer` |
| political ad disclaimer requirements {state} (50 searches) | `/guides/paid-for-by-disclaimer/{state}`, built from `compliance-rules.json`, with the rule's source and the date checked; states with no rule data are not published |
| campaign website domain name, best domain for a campaign | Guide |
| campaign launch checklist, how to launch a political campaign online | Guide |
| how to get endorsements, campaign events ideas, get out the vote online | Blog posts that link to the matching site features |
| campaign website in Spanish, bilingual campaign website, sitio web de campaña | `/es` landing page (B1.9), after PW-250 |

### B3. Work for campaign-sites.com, in order

SEO-40 (Part 0) comes before everything here.

**SEO-20 · Titles, headings and descriptions from the keyword map (B1.1, B1.7). Small.**
Rewrite the title, first heading and description of `/`, `/features`, `/product`,
`/pricing`, `/integrations`, `/security`, `/about` and `/templates` from the Tier 1 table.
Keep the voice; add the words people search with. Write the brand one way, "CampaignSites",
everywhere, including the test-site notice and the invite page; WebSite `alternateName` lists
"Campaign Sites". A test checks every indexable page has a title of at most 60 characters
with a Tier 1 keyword, a description of 120 to 155, and one h1.

**SEO-21 · Structured data (B1.6). Small.**
A PNG logo for Organization (512×512), `sameAs` for our social profiles, `alternateName`
on WebSite. `SoftwareApplication` with `offers` (Starter $99, Growth $299) on `/pricing`,
matching the page exactly. `BreadcrumbList` on inner pages. BlogPosting gets
`dateModified`, the `/og` image as fallback, an author URL and the publisher logo.

**SEO-22 · Measurement (B1.8). Small.**
The `google-site-verification` TXT record is already on `campaign-sites.com`: make sure it
backs a *domain* property (which covers every campaign subdomain too), not only a URL
prefix property, and that the sitemap is submitted. Verify Bing Webmaster Tools the same way.
Add Vercel Speed Insights next to Analytics on both apps, for field Core Web Vitals. Add
`llms.txt` describing the product, pricing and the guides.

**SEO-29 · Marketing pages that render without JavaScript (B1.10, B1.11). Small to medium.**
Entrance effects become CSS (transform only) or start at `opacity: 1`. `marketing-layout.tsx`
becomes a server component with a small client menu using CSS transitions; `MotionProvider`
moves to the portal routes. Target: under 100 KB of gzipped JS on the home page.

**SEO-30 · Cached, correct blog and careers (B1.12, B1.13, B1.15). Small.**
`revalidate = 3600` and `generateStaticParams` on `/blog/[slug]` and `/careers/[slug]`; drop
the Redis layer or delete its keys on change. Errors in `public-content.ts` throw inside an
ISR render, so the last good page and sitemap keep being served. Closed jobs answer 410. Blog
images through `next/image` with `remotePatterns` (or hosted by us), with `priority` on the
cover. Noindex on `/domains/connect/callback`; drop the `/tenant-chooser` link from the 404
page; fix or drop the manifest screenshots; remove the `Host:` line.

**SEO-31 · Content that crawlers can read (B1.14). Small.**
`/templates` shows each template with an image and a paragraph; "Browse Templates" goes to
`/templates`. Feature and integration details are on the page (`<details>` if they must
fold), not in `onClick` modals. Pricing CTAs are `<a href="/get-started?plan=…">`.

**SEO-23 · Race pages (Tier 2). Medium.**
A `/for/[race]` route with a content file per race, in the sitemap, linked from the home
page ("From a city council race to a statewide party program" becomes those links) and
from the footer. Ten pages, each with its own text written by someone who knows the race;
no pages that only swap the race name (that is the doorway-page pattern Google penalises).

**SEO-24 · State disclaimer guides (Tier 4). Medium.**
The main guide plus one page per state with checked rules, generated from
`compliance-rules.json` so the pages and the product never disagree. Each page says when
its rule was last checked, cites the statute or the state's guidance, adds what is specific
to that state beyond the template, and says it is not legal advice. States whose page would
differ only in the state name are not published.

**SEO-25 · Guides and blog (Tier 4). Ongoing.**
The four main guides first, then two posts a month, each under a real author with a short
bio page. Each links to the race pages and to `/get-started`.

**SEO-26 · Comparison pages (Tier 3). Medium.**
After SEO-20 to SEO-23, once the race pages give the comparisons something to link to.

**SEO-27 · Examples gallery. Small, needs campaigns' consent.**
A page of live campaign sites built on the platform, with permission. Also earns links
back from those sites if the footer carries an optional "Site by CampaignSites" link
(off by default, the campaign chooses; a plain link, not `nofollow`, because it is not paid).

**SEO-28 · Spanish landing page (B1.9). Small, after PW-250.**

---

## C. Measuring it

| What | Where | Target |
|---|---|---|
| Campaign site home pages ranking first for the candidate's full name | Search Console: the platform domain property (subdomains) and each campaign's own property for custom domains (SEO-15) | Every live site within four weeks of launch |
| Sites answering the SEO-42 table and passing the SEO-46 checks | Site monitor | 100%, alert on any failure |
| Pages passing the SEO-10 checks | Publish warnings | 100% of new releases |
| Security issues and manual actions | Search Console, Safe Browsing lookups (SEO-47) | Zero; any one is an incident |
| Impressions and clicks for Tier 1 and Tier 2 keywords | Search Console, campaign-sites.com | Reviewed monthly; a keyword with no impressions after 90 days means the page or the keyword choice is wrong |
| Core Web Vitals (LCP < 2.5 s, INP < 200 ms, CLS < 0.1) | Speed Insights, both apps | All pages green on mobile |
| Indexed pages | Search Console coverage report | No campaign test site, preview, legal page or "blocked by robots.txt" URL indexed |

Timing: candidate filing for 2027 local races and the 2028 cycle runs through 2027, and
first-time candidates search for a website soon after they decide to run. Part 0's first
three items, SEO-1 to SEO-3 and SEO-20 to SEO-22 should be live in January 2027; race pages
and the disclaimer guides before spring filing deadlines.

## Order of work

1. **SEO-40** (remove claims we cannot back, the seed blog and the public admin file) and the
   **SEO-41** decision. Both are cheap and only get more expensive.
2. **SEO-42, SEO-43** (status codes, delete and rename) and **SEO-1, SEO-2, SEO-3** (the "Home"
   title is live on every site today)
3. **SEO-13, SEO-16, SEO-20, SEO-22, SEO-46** (h1s, Core Web Vitals on campaign sites, marketing
   wording, measurement, monitor checks)
4. **SEO-44, SEO-45, SEO-47**, then **SEO-5, SEO-6, SEO-7, SEO-10, SEO-11, SEO-14, SEO-15, SEO-21,
   SEO-29, SEO-30, SEO-31**
5. **SEO-23, SEO-24, SEO-12**
6. **SEO-8, SEO-9, SEO-25, SEO-26, SEO-27, SEO-28** (SEO-28 and the `hreflang` half of SEO-5
   with PW-250)
