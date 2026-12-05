import { describe, expect, it } from 'vitest';
import { checkCompliance, COMPLIANCE_RULES, disclaimerText, jurisdictionRules, type Compliance, type ComplianceRules } from '../src/compliance';
import { parseSiteSpec } from '../src/site';
import fixture from './fixtures/v1.json';

const footer = (paidForBy: string) => ({ footer: { variant: 'standard', paidForBy, disclaimers: [], links: [], socials: [] } }) as never;
const spec = (c: Compliance | undefined, paidForBy = c ? disclaimerText(c)! : 'Paid for by someone') => ({ compliance: c, chrome: footer(paidForBy) });
const errors = (issues: ReturnType<typeof checkCompliance>) => issues.filter((i) => i.severity === 'error');

describe('compliance (PW-110)', () => {
  it('ships rules for federal races and a default for states, all three authorizations each', () => {
    expect(Object.keys(COMPLIANCE_RULES.jurisdictions)).toEqual(expect.arrayContaining(['US-FED', 'DEFAULT']));
    expect(jurisdictionRules('US-MD')).toBe(COMPLIANCE_RULES.jurisdictions.DEFAULT);
    expect(jurisdictionRules('Maryland')).toBeNull();
  });

  it('composes the "Paid for by" line from the template', () => {
    expect(disclaimerText({ jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Avery for Senate' })).toBe('Paid for by Avery for Senate');
    expect(disclaimerText({ jurisdiction: 'US-FED', authorization: 'authorized-by-candidate', committeeName: 'Friends PAC', authorizedBy: 'Avery for Senate' })).toBe(
      'Paid for by Friends PAC and authorized by Avery for Senate',
    );
    expect(disclaimerText({ jurisdiction: 'US-VA', authorization: 'not-authorized', committeeName: 'Citizens PAC', address: '1 Main St, Richmond, VA 23219', website: 'citizenspac.org' })).toBe(
      "Paid for by Citizens PAC (1 Main St, Richmond, VA 23219, citizenspac.org). Not authorized by any candidate or candidate's committee.",
    );
  });

  it('blocks a site without committee details, with the exact message', () => {
    expect(errors(checkCompliance(spec(undefined)))).toEqual([
      { severity: 'error', path: 'compliance', message: 'Add the committee details in Compliance settings: who pays for the site and who authorized it.' },
    ]);
  });

  it('names each missing fact for the authorization', () => {
    const c: Compliance = { jurisdiction: 'US-FED', authorization: 'not-authorized', committeeName: 'Citizens PAC' };
    expect(errors(checkCompliance(spec(c, 'x'))).map((i) => [i.path, i.message])).toEqual([
      ['compliance.address', "Add the committee's full street address. It is required for federal office (FEC) when no candidate authorized the site."],
      ['compliance.phone', "Add the committee's phone number or website. It is required for federal office (FEC) when no candidate authorized the site."],
    ]);
  });

  it('refuses a footer line that drifted from the settings, and an unknown jurisdiction', () => {
    const c: Compliance = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Avery for Senate' };
    expect(errors(checkCompliance(spec(c)))).toEqual([]);
    expect(errors(checkCompliance(spec(c, 'Paid for by Someone Else'))).map((i) => i.path)).toEqual(['chrome.footer.paidForBy']);
    expect(errors(checkCompliance(spec(c), 'Federal')).map((i) => i.path)).toEqual(['compliance.jurisdiction']);
  });

  it('warns while counsel has not reviewed the rules, and stops once they have', () => {
    const c: Compliance = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'A' };
    expect(checkCompliance(spec(c)).filter((i) => i.severity === 'warning')).toHaveLength(1);
    const reviewed: ComplianceRules = structuredClone(COMPLIANCE_RULES);
    reviewed.jurisdictions['US-FED'].reviewed = { by: 'Counsel', on: '2027-01-10' };
    expect(checkCompliance(spec(c), 'US-FED', reviewed)).toEqual([]);
  });

  it('takes requirements from the rules, not code: a jurisdiction can require a treasurer', () => {
    const rules: ComplianceRules = structuredClone(COMPLIANCE_RULES);
    rules.jurisdictions['US-MD'] = { ...structuredClone(rules.jurisdictions.DEFAULT), name: 'Maryland' };
    rules.jurisdictions['US-MD'].authorizations['candidate-committee'] = { template: 'By authority of {committeeName}, {treasurer}, Treasurer', required: ['committeeName', 'treasurer'] };
    const c: Compliance = { jurisdiction: 'US-MD', authorization: 'candidate-committee', committeeName: 'Avery for Delegate' };
    expect(errors(checkCompliance(spec(c, 'x'), 'US-MD', rules)).map((i) => i.message)).toEqual(["Add the committee treasurer's name. It is required for Maryland."]);
    expect(disclaimerText({ ...c, treasurer: 'Pat Lee' }, rules)).toBe('By authority of Avery for Delegate, Pat Lee, Treasurer');
  });

  it('is an optional part of the spec, so older specs still parse', () => {
    expect(parseSiteSpec(fixture).ok).toBe(true);
    const c = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'A' };
    expect(parseSiteSpec({ ...fixture, compliance: c }).ok).toBe(true);
    expect(parseSiteSpec({ ...fixture, compliance: { ...c, jurisdiction: 'Federal' } }).ok).toBe(false);
  });
});
