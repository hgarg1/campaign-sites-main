/**
 * PW-417: what a link into sign-up (/get-started) carries. The renderer's
 * page for an empty address sends `campaign` (the name the visitor typed) and
 * UTM tags; any other source can send the same. Values come from the URL, so
 * they are trimmed, bounded and used only as text: a prefill and analytics
 * properties.
 */
export interface SignupAttribution {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
}

export interface SignupParams {
  /** Prefill for the campaign name field. */
  campaignName: string | null;
  attribution: SignupAttribution;
}

export const CAMPAIGN_NAME_MAX = 120;
const UTM_MAX = 64;

function clean(value: string | null, max: number): string | null {
  if (value === null) return null;
  // Control characters out, runs of whitespace to one space.
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return text || null;
}

export function readSignupParams(search: string): SignupParams {
  const q = new URLSearchParams(search);
  return {
    campaignName: clean(q.get('campaign'), CAMPAIGN_NAME_MAX),
    attribution: {
      source: clean(q.get('utm_source'), UTM_MAX),
      medium: clean(q.get('utm_medium'), UTM_MAX),
      campaign: clean(q.get('utm_campaign'), UTM_MAX),
      content: clean(q.get('utm_content'), UTM_MAX),
    },
  };
}

/** Properties for the analytics event when an intake is submitted. */
export function signupEventProps(a: SignupAttribution): Record<string, string> {
  return {
    source: a.source ?? 'direct',
    medium: a.medium ?? 'none',
    campaign: a.campaign ?? 'none',
    content: a.content ?? 'none',
  };
}
