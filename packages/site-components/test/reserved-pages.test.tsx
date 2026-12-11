import { describe, expect, it } from 'vitest';
import { reservedPageSlug } from '@campaignsites/site-spec';
import { LEGAL_PAGES } from '../src/legal';
import { SYSTEM_PAGES, TEST_SITE_PAGES } from '../src/system-pages';

/**
 * ADD-17: a page a site addition asks for may not take an address the renderer
 * draws itself. site-spec keeps the list (the web app checks requests with it);
 * this keeps it in step with the pages the renderer actually has.
 */
describe('reserved page addresses', () => {
  it('covers every page the renderer draws without a page of the site', () => {
    const own = [...Object.keys(LEGAL_PAGES), ...Object.keys(SYSTEM_PAGES), ...Object.values(TEST_SITE_PAGES).map((p) => p.slug)];
    expect(own.filter((slug) => !reservedPageSlug(slug))).toEqual([]);
  });

  it('leaves ordinary addresses free', () => {
    expect(reservedPageSlug('water-plan')).toBe(false);
    expect(reservedPageSlug('volunteer')).toBe(false);
    expect(reservedPageSlug('cs-anything')).toBe(true);
    expect(reservedPageSlug('apiary')).toBe(true);
  });
});
