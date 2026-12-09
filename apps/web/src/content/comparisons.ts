/**
 * SEO-26: comparison pages at /compare/<tool>, for "{tool} alternative for
 * campaigns" and "{tool} vs campaign sites" (docs/SEO_PLAN.md, Tier 3).
 *
 * Facts only, dated, in a fair table: every claim about the other tool cites
 * the page it comes from, and each page says when the other tool is the better
 * choice. Claims about us follow marketing-claims.test.ts.
 *
 * Claims about another company are a legal and a trust risk, so a page does not
 * exist (404, not in the sitemap) until someone has read every cited source,
 * set `checked` to that date, and signed it off in `reviewedBy`. Prices change:
 * re-check before each re-review. The sources here were gathered on
 * 2026-12-09 and have not been checked by a person yet.
 */
export interface Claim {
  text: string;
  /** The other company's own page that says it. */
  source: string;
}

export interface Comparison {
  slug: string;
  tool: string;
  /** At most 60 characters with " · CampaignSites". */
  title: string;
  /** 120 to 155 characters. */
  description: string;
  heading: string;
  intro: string;
  /** What the other tool is, in its own terms. */
  whatItIs: Claim;
  rows: Array<{ topic: string; us: string; them: Claim }>;
  /** When the other tool is the better choice. */
  whenThem: string;
  /** YYYY-MM-DD: when a person last read every source above. */
  checked: string | null;
  reviewedBy: string | null;
}

const US = {
  built: 'Built only for political campaigns: you answer a short intake or upload a brief, and we draft the site from designer-built sections.',
  checks: 'Automated checks look for the “Paid for by” disclaimer and for accessibility and contrast problems, and you approve every page before it goes live.',
  donate: 'Donate buttons for ActBlue, WinRed and Anedot, with the links checked every hour.',
  price: 'Starter is $99 a month for one site; Growth is $299 a month and adds your own domain.',
};

export const COMPARISONS: Comparison[] = [
  {
    slug: 'nationbuilder',
    tool: 'NationBuilder',
    title: 'NationBuilder alternative for campaigns',
    description:
      'CampaignSites and NationBuilder compared for a campaign website: what each is built for, prices, donations and when NationBuilder is the better choice.',
    heading: 'CampaignSites and NationBuilder',
    intro:
      'NationBuilder is organizing software with a website included. CampaignSites is a website builder for campaigns and nothing else. Which fits depends on whether you need the rest of what NationBuilder does.',
    whatItIs: {
      text: 'Software for organizers: a people database, a website, email, donation processing and events, in one subscription.',
      source: 'https://nationbuilder.com/pricing',
    },
    rows: [
      { topic: 'Built for', us: US.built, them: { text: 'Organizing: its plans center on a people database, with the website as one part.', source: 'https://nationbuilder.com/feature_comparison' } },
      { topic: 'Starting price', us: US.price, them: { text: 'The Starter plan is listed at $34 a month, billed yearly, with 20% more on monthly billing.', source: 'https://nationbuilder.com/pricing' } },
      { topic: 'Donations', us: US.donate, them: { text: 'Its own payment and donation processing, with card rates listed by plan.', source: 'https://support.nationbuilder.com/en/articles/5369074-nationbuilder-payments-processing-fees' } },
      { topic: 'Campaign checks', us: US.checks, them: { text: 'A website built from standard templates on the Starter plan, which you edit yourself.', source: 'https://nationbuilder.com/pricing' } },
    ],
    whenThem:
      'If you need a voter and supporter database, email, canvassing lists and a website in one place, NationBuilder covers more of a campaign than a website does. If you already have those tools, or only need the site, CampaignSites is the narrower choice.',
    checked: null,
    reviewedBy: null,
  },
  {
    slug: 'squarespace',
    tool: 'Squarespace',
    title: 'Squarespace for political campaigns',
    description:
      'CampaignSites and Squarespace compared for a political campaign website: who each is for, donations, campaign checks, and when Squarespace fits better.',
    heading: 'CampaignSites and Squarespace',
    intro:
      'Squarespace builds websites for any business or person. CampaignSites builds them only for campaigns. The difference shows in what you have to set up and check yourself.',
    whatItIs: { text: 'A general website builder with templates for businesses, portfolios and stores.', source: 'https://www.squarespace.com/' },
    rows: [
      { topic: 'Built for', us: US.built, them: { text: 'Any kind of website, from templates you customize.', source: 'https://www.squarespace.com/templates' } },
      { topic: 'Donations', us: US.donate, them: { text: 'A Donation block, available on its Business, Commerce, Professional and Premium plans.', source: 'https://support.squarespace.com/hc/en-us/articles/206543967-Using-the-Donation-Block' } },
      { topic: 'Campaign checks', us: US.checks, them: { text: 'Pages you design and publish yourself from its editor.', source: 'https://www.squarespace.com/templates' } },
      { topic: 'Price', us: US.price, them: { text: 'Plans and prices are on its pricing page.', source: 'https://www.squarespace.com/pricing' } },
    ],
    whenThem:
      'If you want full control of the design and are comfortable writing the disclaimer, voting information and donation setup yourself, Squarespace is a capable builder. If you would rather start from a draft made for a campaign, with those parts checked, CampaignSites saves that work.',
    checked: null,
    reviewedBy: null,
  },
  {
    slug: 'wix',
    tool: 'Wix',
    title: 'Wix for political campaigns, compared',
    description:
      'CampaignSites and Wix compared for a political campaign website: what each is built for, prices, taking money online, and when Wix is the better fit.',
    heading: 'CampaignSites and Wix',
    intro:
      'Wix is a general website builder with a free plan and paid plans. CampaignSites is built for campaigns only. Here is what that means for a candidate deciding between them.',
    whatItIs: { text: 'A general website builder with a free plan and four paid Premium plans.', source: 'https://www.wix.com/plans' },
    rows: [
      { topic: 'Built for', us: US.built, them: { text: 'Any kind of website, from templates or a blank page.', source: 'https://www.wix.com/plans' } },
      { topic: 'Price', us: US.price, them: { text: 'Premium plans are listed from $17 to $159 a month on yearly billing.', source: 'https://www.wix.com/plans' } },
      { topic: 'Taking money', us: US.donate, them: { text: 'Its Core plan is the lowest that accepts online payments.', source: 'https://support.wix.com/en/article/choosing-a-premium-plan' } },
      { topic: 'Your own domain', us: 'On the Growth plan; every site also gets a free address on our domain.', them: { text: 'Included with every Premium plan; the free plan has none.', source: 'https://support.wix.com/en/article/choosing-a-premium-plan' } },
      { topic: 'Campaign checks', us: US.checks, them: { text: 'Pages you design and publish yourself from its editor.', source: 'https://www.wix.com/plans' } },
    ],
    whenThem:
      'If you want a low-cost site you design yourself, and you will write and check the disclaimer and voting details on your own, Wix can do it. If you want a campaign site drafted for you and checked before it goes live, CampaignSites is built for that.',
    checked: null,
    reviewedBy: null,
  },
  {
    slug: 'wordpress',
    tool: 'WordPress',
    title: 'WordPress for campaign websites, compared',
    description:
      'CampaignSites and WordPress compared for a campaign website: hosting, upkeep, donations, campaign checks, and when your own WordPress site is better.',
    heading: 'CampaignSites and WordPress',
    intro:
      'WordPress is free software that runs much of the web, and you run it yourself. CampaignSites is a hosted service built for campaigns. The choice is mostly about who does the upkeep.',
    whatItIs: { text: 'Free, open-source software you install on web hosting you arrange and pay for.', source: 'https://wordpress.org/download/' },
    rows: [
      { topic: 'Built for', us: US.built, them: { text: 'Any kind of website, extended with themes and plugins.', source: 'https://wordpress.org/download/' } },
      { topic: 'Hosting and upkeep', us: 'Hosted by us; there is nothing to install or update.', them: { text: 'You need a host that meets its server requirements, including HTTPS.', source: 'https://wordpress.org/about/requirements/' } },
      { topic: 'Price', us: US.price, them: { text: 'The software is free; hosting is paid for separately.', source: 'https://wordpress.org/download/' } },
      { topic: 'Donations', us: US.donate, them: { text: 'Through plugins you choose, install and keep updated.', source: 'https://wordpress.org/plugins/' } },
      { topic: 'Campaign checks', us: US.checks, them: { text: 'Pages you write and publish yourself.', source: 'https://wordpress.org/download/' } },
    ],
    whenThem:
      'If someone on the campaign will host, update and secure a WordPress site, and you want full control of the code, WordPress gives you that. If nobody will, CampaignSites takes the upkeep off your hands.',
    checked: null,
    reviewedBy: null,
  },
];

export function isPublished(c: Comparison): boolean {
  return !!c.reviewedBy && !!c.checked;
}

export const PUBLISHED_COMPARISONS = COMPARISONS.filter(isPublished);

export function findComparison(slug: string): Comparison | undefined {
  return PUBLISHED_COMPARISONS.find((c) => c.slug === slug);
}
