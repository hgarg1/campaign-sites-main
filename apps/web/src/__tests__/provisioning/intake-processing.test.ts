/**
 * @jest-environment node
 *
 * PW-306: reading the intake's invite list. The processing itself (site,
 * invites, notices, idempotency, the race) runs against PostgreSQL in the sim:
 * `sim/scenarios-intake.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('@/lib/database', () => ({ prisma: {} }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('workflow/api', () => ({ start: jest.fn() }));

import { sortInvites } from '@/lib/intake-processing';

describe('sortInvites', () => {
  it('splits on commas, semicolons and spaces, lowercases and dedupes', () => {
    expect(sortInvites(['A@x.org, b@y.org; c@z.org d@w.org', 'a@X.org'], null)).toEqual({ valid: ['a@x.org', 'b@y.org', 'c@z.org', 'd@w.org'], invalid: [] });
  });

  it('reports what is not an email instead of failing, and drops the owner', () => {
    expect(sortInvites(['jordan', 'me@campaign.org', 'x@', '@y.org', 'ok@ok.org'], 'Me@Campaign.org')).toEqual({ valid: ['ok@ok.org'], invalid: ['jordan', 'x@', '@y.org'] });
    expect(sortInvites([`${'a'.repeat(250)}@x.org`], null).invalid).toHaveLength(1);
    expect(sortInvites(['', '  '], null)).toEqual({ valid: [], invalid: [] });
  });
});

describe('the form', () => {
  it('starts processing after the intake is saved, outside the transaction', () => {
    const route = readFileSync(join(__dirname, '..', '..', 'app/api/get-started/submit/route.ts'), 'utf8');
    const tx = route.indexOf('await prisma.$transaction(');
    const started = route.indexOf('await startIntakeProcessing(intakeId)');
    expect(tx).toBeGreaterThan(0);
    expect(started).toBeGreaterThan(route.indexOf('return intake.id;', tx));
  });
});
