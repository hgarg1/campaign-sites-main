/**
 * @jest-environment node
 *
 * PW-310 (D4): the platform stores and serves everything in the US, so the
 * intake offers no other region and records US whatever is posted.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_RESIDENCY, parseIntakeStep4Policy } from '@/lib/intake-policy';

const src = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');

describe('data residency', () => {
  it('is US', () => {
    expect(DATA_RESIDENCY).toBe('US');
  });

  it('cannot be re-offered through INTAKE_STEP4_POLICY_JSON', () => {
    const policy = parseIntakeStep4Policy(JSON.stringify({ dataResidencyOptions: ['EU', 'Canada'], crmPlatforms: ['HubSpot'] }));
    expect(policy).not.toHaveProperty('dataResidencyOptions');
    expect(policy.crmPlatforms).toEqual(['HubSpot']);
  });

  it('the form offers no choice and says where data lives', () => {
    const page = src('app/get-started/page.tsx');
    expect(page).not.toMatch(/dataResidency/);
    expect(page).toContain('stored and served in the United States');
  });

  it('the submit route records US and ignores a posted region', () => {
    const route = src('app/api/get-started/submit/route.ts');
    expect(route).toMatch(/const dataResidency = DATA_RESIDENCY;/);
    expect(route).not.toMatch(/formData\.get\('dataResidency'\)/);
  });
});
