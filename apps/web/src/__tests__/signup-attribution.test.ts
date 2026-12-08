/**
 * @jest-environment node
 *
 * PW-417: a link into sign-up can carry the campaign's name and where the
 * visitor came from. Both come from the URL, so they are cleaned and bounded.
 */
import { CAMPAIGN_NAME_MAX, readSignupParams, signupEventProps } from '@/lib/signup-attribution';

describe('sign-up links', () => {
  it('read the name the visitor typed and the UTM tags of the page that sent them', () => {
    const p = readSignupParams(
      '?utm_source=campaign-sites&utm_medium=renderer&utm_campaign=no-site&utm_content=start-form&campaign=Jordan+for+City+Council',
    );
    expect(p).toEqual({
      campaignName: 'Jordan for City Council',
      attribution: { source: 'campaign-sites', medium: 'renderer', campaign: 'no-site', content: 'start-form' },
    });
    expect(signupEventProps(p.attribution)).toEqual({ source: 'campaign-sites', medium: 'renderer', campaign: 'no-site', content: 'start-form' });
  });

  it('a plain visit has no prefill and counts as direct', () => {
    const p = readSignupParams('');
    expect(p.campaignName).toBeNull();
    expect(signupEventProps(p.attribution)).toEqual({ source: 'direct', medium: 'none', campaign: 'none', content: 'none' });
  });

  it('cleans and bounds what the URL carries', () => {
    const long = 'x'.repeat(500);
    const p = readSignupParams(`?campaign=${encodeURIComponent(`  Jordan\n\tfor   Council  `)}&utm_source=${long}&utm_medium=%20%20`);
    expect(p.campaignName).toBe('Jordan for Council');
    expect(p.attribution.source).toHaveLength(64);
    expect(p.attribution.medium).toBeNull();
    expect(readSignupParams(`?campaign=${long}`).campaignName).toHaveLength(CAMPAIGN_NAME_MAX);
  });
});
