import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintComposition, siteNav, siteSpec } from '../src';

const v1 = JSON.parse(readFileSync(join(__dirname, 'fixtures/v1.json'), 'utf8'));
const page = (slug: string, title: string, extra: Record<string, unknown> = {}) => ({ ...v1.pages[1], slug, title, ...extra });
const make = (pages: unknown[], nav: unknown[] = []) =>
  siteSpec.parse({ ...v1, pages: [v1.pages[0], ...pages], chrome: { ...v1.chrome, header: { ...v1.chrome.header, nav } } });
const errors = (spec: ReturnType<typeof make>) => lintComposition(spec).filter((i) => i.severity === 'error');

describe('siteNav (PW-113)', () => {
  it('lists pages in order, then extra links that do not repeat a page', () => {
    const spec = make([page('about', 'Meet Jordan'), page('issues', 'Where Jordan stands on the issues', { navLabel: 'Issues' }), page('thanks', 'Thanks', { hideFromNav: true })], [
      { label: 'About', href: '/about' },
      { label: 'Store', href: 'https://store.example.org' },
    ]);
    expect(siteNav(spec)).toEqual([
      { label: 'Meet Jordan', href: '/about' },
      { label: 'Issues', href: '/issues' },
      { label: 'Store', href: 'https://store.example.org' },
    ]);
    expect(errors(spec)).toEqual([]);
  });

  it('asks for a menu label when the title does not fit', () => {
    const spec = make([page('issues', 'Where Jordan stands on the issues')]);
    expect(errors(spec)).toEqual([expect.objectContaining({ path: 'pages[1].navLabel' })]);
  });

  it('caps the menu at six links', () => {
    const pages = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((s) => page(s, s.toUpperCase()));
    expect(errors(make(pages))).toEqual([expect.objectContaining({ path: 'chrome.header.nav' })]);
    expect(errors(make(pages.map((p, i) => (i === 6 ? { ...p, hideFromNav: true } : p))))).toEqual([]);
  });
});
