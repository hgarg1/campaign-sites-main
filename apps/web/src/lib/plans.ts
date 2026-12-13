/**
 * The plans' list prices, for the pages that quote them outside /pricing (its
 * structured data, the race pages). marketing-pages.test checks they match the
 * pricing cards exactly. Enterprise has no list price; Free (B14) costs nothing and is
 * not an offer.
 */
export const OFFERS = [
  { name: 'Starter', price: '99' },
  { name: 'Growth', price: '299' },
] as const;

/**
 * BILL-1: the plans as the tenant portal shows them (docs/BILLING_PLAN.md). The
 * taglines and highlights are the /pricing cards' own words; marketing-pages.test
 * checks that.
 */
export interface PlanSummary {
  name: 'Free' | 'Starter' | 'Growth' | 'Enterprise';
  emoji: string;
  /** "$99" etc.; Enterprise is priced for each program. */
  price: string;
  cadence: string;
  tagline: string;
  highlights: readonly string[];
  popular?: boolean;
}

export const PLAN_SUMMARIES: readonly PlanSummary[] = [
  {
    // B14: where every organization starts. Drafts only: nothing is built or published.
    name: 'Free',
    emoji: '🆓',
    price: '$0',
    cadence: '/month',
    tagline: 'For setting up your campaign and drafting your site',
    highlights: ['1 draft campaign site', 'Edit every page yourself', 'Upgrade any time to build and publish'],
  },
  {
    name: 'Starter',
    emoji: '🚀',
    price: `$${OFFERS[0].price}`,
    cadence: '/month',
    tagline: 'For early-stage campaigns launching quickly',
    highlights: ['1 campaign site', 'AI-drafted from your brief', 'Donate buttons for ActBlue, WinRed or Anedot', 'Email support'],
  },
  {
    name: 'Growth',
    emoji: '📈',
    price: `$${OFFERS[1].price}`,
    cadence: '/month',
    tagline: 'For active campaigns with faster iteration needs',
    highlights: ['Everything in Starter', 'Your own domain', 'Contributions sent to Salesforce or HubSpot', 'Priority support'],
    popular: true,
  },
  {
    name: 'Enterprise',
    emoji: '🏛️',
    price: 'Custom',
    cadence: '',
    tagline: 'For parties, agencies, and white-label deployments',
    highlights: ['White-label platform', 'New site sections built for you', 'Custom onboarding', 'Security review support', 'Dedicated success manager'],
  },
];

export function planPrice(name: string): string {
  const offer = OFFERS.find((o) => o.name === name);
  return offer ? `$${offer.price} a month` : 'priced for your program';
}
