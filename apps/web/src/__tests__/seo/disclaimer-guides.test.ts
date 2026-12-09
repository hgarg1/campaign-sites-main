/**
 * @jest-environment node
 *
 * SEO-24: disclaimer guides built from compliance-rules.json, published only
 * for rules counsel has reviewed and cited, and only where a state says more
 * than the default rule.
 */
import { COMPLIANCE_RULES, type ComplianceRules } from '@campaignsites/site-spec';
import { disclaimerGuides } from '@/lib/disclaimer-guides';

const reviewed = { by: 'Counsel', on: '2026-12-01' };
const source = { title: 'Example Election Code § 1', url: 'https://example.gov/code' };
const withRules = (extra: Record<string, unknown>): ComplianceRules =>
  ({ ...COMPLIANCE_RULES, jurisdictions: { ...COMPLIANCE_RULES.jurisdictions, ...extra } }) as ComplianceRules;
const base = COMPLIANCE_RULES.jurisdictions.DEFAULT;

describe('disclaimer guides', () => {
  it('publish nothing while no rule has been reviewed', () => {
    expect(disclaimerGuides()).toEqual([]);
  });

  it('publish a reviewed, cited rule that says more than the default', () => {
    const rules = withRules({
      'US-NY': { ...base, name: 'New York', reviewed, source, checked: '2026-12-01', notes: ['The disclaimer must be legible.'] },
      'US-FED': { ...COMPLIANCE_RULES.jurisdictions['US-FED'], reviewed, source, checked: '2026-12-01' },
    });
    expect(disclaimerGuides(rules).map((g) => [g.slug, g.place])).toEqual([
      ['federal', 'Federal races'],
      ['new-york', 'New York'],
    ]);
  });

  it('leave out a state that only repeats the default, or lacks a source or a date', () => {
    const rules = withRules({
      'US-OH': { ...base, name: 'Ohio', reviewed, source, checked: '2026-12-01' },
      'US-TX': { ...base, name: 'Texas', reviewed, checked: '2026-12-01', notes: ['x'] },
      'US-CA': { ...base, name: 'California', reviewed, source, notes: ['x'] },
      'US-WA': { ...base, name: 'Washington', reviewed: null, source, checked: '2026-12-01', notes: ['x'] },
    });
    expect(disclaimerGuides(rules)).toEqual([]);
  });
});
