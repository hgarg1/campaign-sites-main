import { publishableGuides, type ComplianceRules, COMPLIANCE_RULES, type JurisdictionRule } from '@campaignsites/site-spec';
import { US_STATES } from './us-states';

/**
 * SEO-24: the "Paid for by" disclaimer guides, built from compliance-rules.json
 * so the pages and the product's own checks never disagree. Only rules counsel
 * has reviewed, with a cited source and a date checked, are published
 * (publishableGuides); today that is none, so these pages wait.
 */
export const GUIDE_PATH = '/guides/paid-for-by-disclaimer';

export interface DisclaimerGuide {
  key: string;
  /** "federal" or the state's name, lowercased and hyphenated: "new-york". */
  slug: string;
  /** "Federal races" or the state's name. */
  place: string;
  rule: JurisdictionRule;
}

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');

export function disclaimerGuides(rules: ComplianceRules = COMPLIANCE_RULES): DisclaimerGuide[] {
  return publishableGuides(rules).flatMap(({ key, rule }) => {
    if (key === 'US-FED') return [{ key, slug: 'federal', place: 'Federal races', rule }];
    const state = US_STATES.find(([code]) => `US-${code}` === key);
    return state ? [{ key, slug: slugOf(state[1]), place: state[1], rule }] : [];
  });
}

export const FACT_NAMES: Record<string, string> = {
  committeeName: 'the name of the committee that paid',
  authorizedBy: 'the candidate or committee that authorized it',
  treasurer: "the committee treasurer's name",
  address: "the committee's street address",
  phoneOrWebsite: "the committee's phone number or website",
};

export const AUTHORIZATION_NAMES: Record<string, string> = {
  'candidate-committee': "Paid for by the candidate's own committee",
  'authorized-by-candidate': 'Paid for by another committee, with the candidate\'s authorization',
  'not-authorized': 'Paid for by a committee no candidate authorized',
};
