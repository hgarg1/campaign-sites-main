import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { consentHash, FORM_FIELDS, siteSpec, specForms } from '@campaignsites/site-spec';
import { SitePage } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const s = sampleSections('INDEPENDENT');
const signup = (formKind: 'volunteer' | 'updates' | 'contact', sms?: string) => ({
  type: 'signup',
  variant: 'card',
  content: { heading: 'Join us', formKind, submitLabel: 'Sign up', consent: { email: 'You agree to get email from us.', ...(sms ? { sms } : {}) } },
});
const render = (sections: unknown[]) => {
  const spec = siteSpec.parse(sampleSite('INDEPENDENT', [s['hero.statement'], ...sections] as never));
  return { spec, html: renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[0]} context={{ today: SAMPLE.today }} />) };
};

describe('forms (PW-116)', () => {
  it.each(['volunteer', 'updates', 'contact'] as const)('the %s form prints exactly its fixed fields, a honeypot and the consent fingerprint', (kind) => {
    const { html } = render([signup(kind)]);
    const form = html.slice(html.indexOf(`action="/api/forms/${kind}"`));
    const names = [...form.slice(0, form.indexOf('</form>')).matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual([...FORM_FIELDS[kind].map((f) => f.name), 'website', '_c']);
    expect(form).toContain(`value="${consentHash('You agree to get email from us.')}"`);
  });

  it('asks for SMS consent in its own unticked box, only where there is a phone field', () => {
    const sms = 'Text me campaign updates. Msg & data rates may apply. Reply STOP to opt out.';
    const { html } = render([signup('volunteer', sms)]);
    expect(html).toMatch(/<input type="checkbox" name="smsConsent" value="yes"\/>/);
    expect(html).toContain(`name="_cs" value="${consentHash(sms)}"`);
    expect(render([signup('contact', sms)]).html).not.toContain('smsConsent');
  });

  it('lists every form a spec prints, with its wording', () => {
    const { spec } = render([signup('volunteer', 'Text me.'), signup('contact')]);
    const forms = specForms(spec).map((f) => [f.kind, f.emailConsent, f.smsConsent]);
    expect(forms.slice(0, 2)).toEqual([
      ['volunteer', 'You agree to get email from us.', 'Text me.'],
      ['contact', 'You agree to get email from us.', undefined],
    ]);
    // The sample's expanded footer has its own updates signup.
    expect(forms.slice(2)).toEqual(spec.chrome.footer.signup ? [['updates', spec.chrome.footer.signup.consent, undefined]] : []);
  });

  it('fingerprints consent wording stably', () => {
    expect(consentHash('')).toBe('811c9dc5');
    expect(consentHash('a')).not.toBe(consentHash('b'));
    expect(consentHash('You agree.')).toBe(consentHash('You agree.'));
  });
});
