/**
 * @jest-environment node
 */

import {
  isReservedSlug,
  isValidSlug,
  slugCandidates,
  slugify,
  SLUG_MAX_LENGTH,
} from '@/lib/website-slug';

describe('website slugs', () => {
  it('derives a DNS-safe slug from a campaign name', () => {
    expect(slugify('Jane Smith for Senate!')).toBe('jane-smith-for-senate');
    expect(slugify('  José Núñez — District 12 ')).toBe('jose-nunez-district-12');
    expect(slugify('***')).toBe('');
  });

  it('caps length without leaving a trailing hyphen', () => {
    const slug = slugify('a'.repeat(47) + ' b c');
    expect(slug.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(slug.endsWith('-')).toBe(false);
    expect(isValidSlug(slug)).toBe(true);
  });

  it('rejects slugs that are not DNS labels', () => {
    expect(isValidSlug('Jane')).toBe(false);
    expect(isValidSlug('-jane')).toBe(false);
    expect(isValidSlug('jane_smith')).toBe(false);
    expect(isValidSlug('a'.repeat(SLUG_MAX_LENGTH + 1))).toBe(false);
  });

  it('offers the base first, then valid suffixed alternatives', () => {
    const candidates = slugCandidates('jane-smith-for-senate');
    expect(candidates[0]).toBe('jane-smith-for-senate');
    expect(new Set(candidates).size).toBe(candidates.length);
    for (const c of candidates) expect(isValidSlug(c)).toBe(true);
  });

  it('falls back when the name has no usable characters', () => {
    expect(slugCandidates('')[0]).toBe('campaign');
  });

  it('refuses platform hosts and lookalike shapes as subdomains', () => {
    for (const s of ['www', 'admin', 'preview', 'api', 'mail', 'vote', 'team']) {
      expect(isReservedSlug(s)).toBe(true);
      expect(isValidSlug(s)).toBe(false);
    }
    expect(isValidSlug('xn--80ak6aa92e')).toBe(false);
    expect(isValidSlug('jane--smith')).toBe(false);
    expect(isValidSlug('vote-jane-smith')).toBe(true);
  });

  it('gives a reserved name only suffixed candidates', () => {
    const candidates = slugCandidates('admin');
    expect(candidates).not.toContain('admin');
    for (const c of candidates) {
      expect(c.startsWith('admin-')).toBe(true);
      expect(isValidSlug(c)).toBe(true);
    }
  });
});
