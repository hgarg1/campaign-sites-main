# SEO plan: campaign sites and campaign-sites.com

Status 2026-12-08: plan only. Nothing below is built yet unless it says so.

This plan has two parts, because the two kinds of site rank for different searches:

- **Part A, the campaign sites** (`apps/sites`, sections from `packages/site-components`).
  Voters search for a person and a race, such as "Maria Ruiz sheriff" or "who is running
  for mayor of Riverbend". Every site has to win its own name, its race, and the
  questions voters ask near an election.
- **Part B, campaign-sites.com** (`apps/web`). Candidates, consultants and parties
  search for a product, such as "campaign website builder" or "city council campaign
  website". The site has to win those searches against general site builders and
  political platforms.

No keyword volumes are quoted here: we have no keyword tool data yet. Keywords are ranked
by intent and by how closely they match what the product does. Measurement (section C)
is how we check them against real impressions.

---

## What is already in place

Most of the technical groundwork exists. The gaps are mainly content and wording.

| Area | Campaign sites | campaign-sites.com |
|---|---|---|
| Canonical URLs | Custom domain if there is one, else `<slug>.campaign-sites.com` (`apps/sites/src/lib/seo.ts`) | Fixed origin `https://campaign-sites.com` on every page (`apps/web/src/lib/seo.ts`) |
| robots.txt | Per host: only a live site on its production host can be crawled; previews and deployments are blocked; test sites can be crawled so their noindex is seen | Blocks `/admin`, `/tenant`, `/api/`; sign-in pages stay crawlable and carry noindex |
| sitemap.xml | Every page of the live release plus the legal pages, `lastmod` = release date | Static pages, blog posts and jobs from Postgres, refreshed hourly (23 URLs live today) |
| Social cards | A 1200×630 image per page, themed, keyed by release (`/cs-og/...`) | One shared `/og` image |
| Structured data | Organization (campaign), Person (candidate), Event per event | Organization and WebSite on the home page, BlogPosting (job pages deliberately have no JobPosting data) |
| Noindex | Test sites, previews, form result pages | Sign-in, onboarding and account pages |
| HTTPS, `www` | Vercel redirects `www` to the apex on custom domains | Production `*.vercel.app` aliases redirect to the canonical host |

---

## Part A: campaign sites

### A1. Problems found in live releases

A read-only check of the six newest releases in production (2026-12-08) showed:

| # | Problem | Effect | Where |
|---|---|---|---|
| A1.1 | **The home page title is "Home".** The renderer adds the site name to every page title except the home page, and generated home pages are titled "Home". | The page that should rank for the candidate's name shows "Home" as its headline in Google and as the link preview title. This is the biggest problem in the plan. | `apps/sites/src/lib/render-site.tsx`, `pageMetadata`: `page.slug ? \`${page.title} \| ${name}\` : page.title` |
| A1.2 | **Inner pages have no meta description.** Only the home page gets one (from the hero call). About, Issues, Contact, Endorsements, Events and Vote have none. | Google writes its own snippet from whatever text it finds first, often the navigation or the disclaimer. | `packages/ai-pipeline/src/generate/assemble.ts` keeps `pageDescription` for the home hero only |
| A1.3 | Social card titles are the bare page title ("About", "Issues"), without the candidate or office. | Shared links on Facebook, X and in texts say only "About". | `render-site.tsx`, `openGraph.title`, `twitter.title` |
| A1.4 | `<html lang="en">` is fixed, even when `site.locale` is `es-US`. | Spanish sites are declared English; search engines and screen readers get the wrong language. | `apps/sites/src/app/layout.tsx` |
| A1.5 | A site with a custom domain is still served on `<slug>.campaign-sites.com`, with only a canonical tag pointing to the domain. | Two copies of every page; links to the subdomain pass less value than a redirect would. | `apps/sites/src/proxy.ts`, `site` case |
| A1.6 | Every site uses the platform favicon. | Google shows a favicon next to each result; every campaign shows ours instead of its own mark. | `apps/sites/src/app/favicon.ico` |
| A1.7 | The Person entry says only "Candidate for {office}". It has no photo, party, place or election. | Less for Google to build a knowledge panel or a "candidate" result from. | `structuredData` in `apps/sites/src/lib/seo.ts` |
| A1.8 | An archived site (campaign over) replaces every page with "This campaign has ended". | The record of the campaign, and every link to it, is lost; officeholders who won lose the pages that ranked for their name. | `MODE_NOTICE` in `render-site.tsx` |

### A2. Keywords every campaign site must cover

The keywords are built from the spec's own fields, so each site gets its own set:
`candidateName`, `office`, `jurisdiction`, `party`, `electionDate` (year), the issue
titles, and the facts from the brief (endorsers, event places). The table says which page
must answer each search, and which words its title, description and first heading must carry.

| Search type | Example searches (Maria Ruiz, Sheriff, Calloway County, 2026) | Page that must answer | Must carry |
|---|---|---|---|
| Name | "maria ruiz", "maria ruiz calloway county" | Home | Full name + place in the title and the first heading |
| Name + office | "maria ruiz sheriff", "maria ruiz for sheriff" | Home | "{Name} for {Office}" in the title |
| The race | "calloway county sheriff race", "calloway county sheriff candidates 2026", "who is running for sheriff in calloway county" | Home and About | Office + place + year in the description and in body text |
| The person | "maria ruiz bio", "who is maria ruiz", "maria ruiz background" | About | Name, office and place in the title; career facts in the text |
| Issues | "maria ruiz on public safety", "maria ruiz position on jail overcrowding" | Issues (later, one page per issue: A3.2) | Name + issue in each issue heading |
| Endorsements | "maria ruiz endorsements", "who endorsed maria ruiz" | Endorsements (PW-249, live) | Name + "endorsements" in the title |
| Events | "maria ruiz town hall", "maria ruiz events near me" | Events (PW-249, live) + Event data | Event title, date, venue, city |
| Voting | "calloway county election date 2026", "where do i vote calloway county", "voter registration deadline texas" | Vote (PW-249, live) | Place + election date + deadlines from the brief |
| Action | "donate to maria ruiz", "volunteer for maria ruiz campaign", "maria ruiz yard sign" | Home donate and sign-up sections; Contact | Name + action in headings and button labels |
| Contact | "maria ruiz campaign contact", "maria ruiz campaign email" | Contact | Email (already in Organization data) |
| Spanish (when the brief asks for it) | "maria ruiz sheriff español", "elección condado calloway" | The Spanish pages (PW-250) | Spanish title and description; `hreflang` pairs |

Title and description patterns (titles at most 60 characters, descriptions 120 to 155;
when a title would run long, the place is dropped before the office):

| Page | Title | Description starts with |
|---|---|---|
| Home | `{Name} for {Office}, {Jurisdiction}` | Who they are and what they will do, from the hero call (as now) |
| About | `About {Name}, candidate for {Office}` | The first lines of the bio |
| Issues | `{Name} on the issues: {first two issue titles}` | The issue titles in a sentence |
| Endorsements | `{Name} endorsements` | The count and the best-known names, from the brief |
| Events | `Meet {Name}: campaign events` | The next event's date and place |
| Vote | `How to vote in {Jurisdiction}, {Year}` | The election date and the first deadline |
| Contact | `Contact the {Name} campaign` | How to reach the campaign |
| Legal pages | `{Legal title} · {Site name}` | (no description needed; these do not need to rank) |

### A3. Work for campaign sites, in order

**SEO-1 · Fix the home title and the social card titles (A1.1, A1.3). Small.**
Home renders `{Name} for {Office}, {Jurisdiction}` (shortened to fit 60 characters), or the
page title when staff have changed it from "Home". Every social card title carries the
site name. A test in `apps/sites/test/seo.test.ts` fails on a bare "Home" title.

**SEO-2 · A description for every page (A1.2). Small to medium.**
Write `pageDescription` for every generated page, not only the home hero: each page's
first written section returns one, in the same call, with the same 155-character rule
and the same "facts only" instruction. Code-built pages (PW-249 fact pages, legal pages)
get a template description from the facts. A release check flags a page with no
description, and the audit lists it for staff.

**SEO-3 · Page titles that carry the name and office (A2 table). Small.**
The patterns above, applied at render time from `spec.site`, so existing releases are
fixed by the next publish without a rebuild. Staff overrides in the editor win.

**SEO-4 · Redirect the subdomain to the custom domain (A1.5). Small.**
When a site has a primary domain, `<slug>.campaign-sites.com/<path>` answers with a
permanent redirect to the same path on the domain. Previews and test sites are unchanged.

**SEO-5 · `lang` follows the site's locale (A1.4); `hreflang` with PW-250. Small, then part of PW-250.**
Now: `<html lang>` from `spec.site.locale`. With the bilingual site (PW-250): each page
names its other-language twin with `alternates.languages`, both copies list each other,
plus `x-default`; the sitemap lists both.

**SEO-6 · Richer structured data (A1.7). Small.**
Person gets `image` (the bio or hero portrait), `affiliation` with the party when the
brief gives one, `homeLocation` (the jurisdiction) and `description`. Add `BreadcrumbList`
on inner pages. Events get a structured `address` (`PostalAddress` with the city and
state) so they qualify for event results. Test against Google's Rich Results Test before
shipping. (FAQPage data is left out: Google shows FAQ results only for government and
health sites since 2023.)

**SEO-7 · A favicon for each site (A1.6). Small.**
Generated from the logo when there is one, else a monogram in the theme's brand color,
served per release like the social card images.

**SEO-8 · Keep archived sites readable (A1.8). Medium.**
An archived site keeps its pages, with a banner ("This campaign has ended") above them;
donate and sign-up forms are removed. A site that is taken down for good answers 410 so
it leaves the index quickly. Ties into the lifecycle work in M3.

**SEO-9 · One page per issue. Medium.**
For sites with three or more issues and enough text, each issue gets its own page at
`/issues/<issue>` (title `{Name} on {issue}`), linked from the issues overview. This
answers "{name} position on {issue}" directly. Needs a nested slug in the spec
(`page.slug` is one segment today), so it comes after the others.

**SEO-10 · SEO checks in release verification. Small.**
Add to the checks that already gate a release (pages answer 200, disclaimer present,
accessibility): one `<h1>` per page, title within 60 characters and not a bare page
name, description present, every image has alt text, canonical points to the canonical
host. Failures are warnings in the audit, not blockers, at first.

**SEO-11 · Tell search engines on publish. Small.**
After a publish, ping IndexNow (Bing, Yandex, Seznam) with the changed URLs. Google has
no ping; it reads the sitemap's `lastmod`, which already changes on each release.

**SEO-12 · The launch checklist for campaigns (content, not code). Small.**
A page in the tenant portal and in the launch email that tells the campaign what only
it can do: claim the candidate's Google knowledge panel, add the site to their Ballotpedia
page, Vote411 and the county election office's candidate list, link it from every social
profile (those links feed `sameAs`), and ask endorsers and local news to link to it.
These links do more for ranking on a candidate's name than anything on the page.

---

## Part B: campaign-sites.com

### B1. Problems found

| # | Problem | Effect |
|---|---|---|
| B1.1 | Page titles and first headings are generic. Titles are "Features", "Product", "Pricing", "Integrations"; headings are slogans ("Your stack, amplified", "Giving campaign teams superpowers"). Only the templates page names what people search for. | The words people search with ("campaign website builder", "political website") are missing from the places Google weighs most. |
| B1.2 | No page for any kind of race. The home page mentions "a city council race" once. | Nothing to rank for "city council campaign website", "school board campaign website" and the like, which are the searches of first-time candidates, the largest group. |
| B1.3 | No comparison pages. | Candidates comparing tools search "NationBuilder alternative", "Squarespace for political campaigns", "WordPress campaign website". We are absent from those searches. |
| B1.4 | Only 4 blog posts, all general ("why security matters"). | No answers to the how-to searches candidates make before they buy: "how to make a campaign website", "what to put on a campaign website", "paid for by disclaimer". |
| B1.5 | The compliance rules (`packages/site-spec/src/compliance-rules.json`) are not published anywhere public. | "Political ad disclaimer requirements {state}" is a search every campaign makes; we already have the data to answer it for each state. |
| B1.6 | Organization data has no logo (the mark exists only as SVG) and no `sameAs`. No `SoftwareApplication` or `Offer` data on pricing. | No logo in the brand's knowledge panel; no price in product results. |
| B1.7 | Brand name is written "CampaignSites", the domain is "campaign-sites", and both read as a generic phrase. | Searches for the brand compete with the generic phrase. The name needs to be written one way everywhere, and the WebSite `alternateName` should list "Campaign Sites". |
| B1.8 | Google Search Console is verified by a DNS record, but there is no Bing Webmaster Tools verification, no `llms.txt` and no Speed Insights. | Half the measurement this plan needs is missing. |
| B1.9 | No Spanish page. | The product builds Spanish and bilingual sites (PW-250), but nobody searching in Spanish finds it. |

### B2. Keyword map

Each cluster has one page that owns it. Owning means the keyword (or a close variant) is
in the title, the first heading, the description and the opening paragraph, and the page
links to its siblings.

**Tier 1: product searches (ready to buy)**

| Keywords | Owner page | Change |
|---|---|---|
| campaign website builder, political campaign website builder, campaign website, political website builder | `/` | Title `Campaign website builder for candidates and parties · CampaignSites`; first heading keeps the promise and names the thing ("Build your campaign website in minutes") |
| candidate website, website for political candidates, political candidate website | `/` and `/features` | `/features` title `Campaign website features for candidates` |
| campaign website templates, political website templates, campaign website design, campaign website examples | `/templates` | Title already right; add "examples" text and link to live example sites once campaigns agree |
| campaign website cost, campaign website pricing, how much does a campaign website cost | `/pricing` | Title `Campaign website pricing: plans from $99 a month`; FAQ answering cost questions on the page |
| AI campaign website builder, AI political website | `/product` | Title `AI campaign website builder: from brief to site` |
| ActBlue website integration, WinRed donation page, Anedot campaign website, campaign donation page | `/integrations` | Title `ActBlue, WinRed and Anedot integrations for campaign sites`; one section per processor |
| accessible campaign website, ADA compliant campaign website, WCAG campaign website | `/features#accessibility` now, its own page later | A dedicated page once there is enough to say |
| secure campaign website, campaign website security | `/security` | Title `Campaign website security` |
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

**SEO-20 · Titles, headings and descriptions from the keyword map. Small.**
Rewrite the title, first heading and description of `/`, `/features`, `/product`,
`/pricing`, `/integrations`, `/security`, `/about` and `/templates` from the Tier 1 table.
Keep the voice; add the words people search with. A test checks every indexable page has
a title of at most 60 characters with a Tier 1 keyword, and a description of 120 to 155.

**SEO-21 · Structured data. Small.**
A PNG logo for Organization (512×512), `sameAs` for our social profiles, `alternateName`
on WebSite. `SoftwareApplication` with `offers` (Starter $99, Growth $299) on `/pricing`.
`BreadcrumbList` on inner pages.

**SEO-22 · Measurement. Small.**
The `google-site-verification` TXT record is already on `campaign-sites.com`: make sure it
backs a *domain* property (which covers every campaign subdomain too), not only a URL
prefix property, and that the sitemap is submitted. Verify Bing Webmaster Tools the same way. Add
Vercel Speed Insights next to Analytics for Core Web Vitals. Add `llms.txt` describing
the product, pricing and the guides.

**SEO-23 · Race pages (Tier 2). Medium.**
A `/for/[race]` route with a content file per race, in the sitemap, linked from the home
page ("From a city council race to a statewide party program" becomes those links) and
from the footer. Ten pages, each with its own text; no pages that only swap the race name.

**SEO-24 · State disclaimer guides (Tier 4). Medium.**
The main guide plus one page per state with checked rules, generated from
`compliance-rules.json` so the pages and the product never disagree. Each page says when
its rule was last checked, cites the statute or the state's guidance, and says it is not
legal advice.

**SEO-25 · Guides and blog (Tier 4). Ongoing.**
The four main guides first, then two posts a month. Each links to the race pages and to
`/get-started`.

**SEO-26 · Comparison pages (Tier 3). Medium.**
After SEO-20 to SEO-23, once the race pages give the comparisons something to link to.

**SEO-27 · Examples gallery. Small, needs campaigns' consent.**
A page of live campaign sites built on the platform, with permission. Also earns links
back from those sites if the footer carries an optional "Site by CampaignSites" link
(off by default, the campaign chooses).

**SEO-28 · Spanish landing page (B1.9). Small, after PW-250.**

---

## C. Measuring it

| What | Where | Target |
|---|---|---|
| Campaign site home pages ranking first for the candidate's full name | Search Console, the `campaign-sites.com` domain property (subdomains) and the campaign's own property for custom domains | Every live site within four weeks of launch |
| Pages with a title and description that pass SEO-10 | Release verification | 100% of new releases |
| Impressions and clicks for Tier 1 and Tier 2 keywords | Search Console, campaign-sites.com | Reviewed monthly; a keyword with no impressions after 90 days means the page or the keyword choice is wrong |
| Core Web Vitals (LCP < 2.5 s, INP < 200 ms, CLS < 0.1) | Speed Insights, both apps | All pages green on mobile |
| Indexed pages | Search Console coverage report | No campaign test site or preview indexed |

Timing: candidate filing for 2027 local races and the 2028 cycle runs through 2027, and
first-time candidates search for a website soon after they decide to run. SEO-1 to SEO-4
and SEO-20 to SEO-22 should be live in January 2027; race pages and the disclaimer guides
before spring filing deadlines.

## Order of work

1. SEO-1, SEO-2, SEO-3 (campaign sites: titles and descriptions; the "Home" title is live on every site today)
2. SEO-20, SEO-22 (marketing site wording and measurement)
3. SEO-4, SEO-5, SEO-6, SEO-7, SEO-10, SEO-11, SEO-21
4. SEO-23, SEO-24, SEO-12
5. SEO-8, SEO-9, SEO-25, SEO-26, SEO-27, SEO-28 (SEO-28 and the `hreflang` half of SEO-5 with PW-250)
