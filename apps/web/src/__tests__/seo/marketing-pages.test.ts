/**
 * @jest-environment node
 *
 * SEO-20: each page that should rank for a product search carries the words
 * people search with: a title of at most 60 characters (as shown, with the
 * brand) naming a Tier 1 keyword, a description of 120 to 155 characters,
 * and one h1.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import { SITE_NAME, TITLE_MAX } from '@/lib/seo';
import { OFFERS, PLAN_SUMMARIES } from '@/lib/plans';

jest.mock('@/lib/database', () => ({ prisma: {} }));

const APP = join(__dirname, '../../app');
const read = (p: string) => readFileSync(join(APP, p), 'utf8');

/** Where each page's metadata lives (client pages keep it in their layout), and its keyword. */
const PAGES: Array<{ path: string; meta: string; page: string; keyword: RegExp }> = [
  { path: '/', meta: 'page.tsx', page: 'page.tsx', keyword: /campaign website builder/i },
  { path: '/features', meta: 'features/layout.tsx', page: 'features/page.tsx', keyword: /campaign website features/i },
  { path: '/product', meta: 'product/page.tsx', page: 'product/page.tsx', keyword: /AI campaign website builder/i },
  { path: '/pricing', meta: 'pricing/layout.tsx', page: 'pricing/page.tsx', keyword: /campaign website pricing/i },
  { path: '/integrations', meta: 'integrations/page.tsx', page: 'integrations/page.tsx', keyword: /ActBlue|WinRed|Anedot/ },
  { path: '/security', meta: 'security/page.tsx', page: 'security/page.tsx', keyword: /campaign website security/i },
  { path: '/about', meta: 'about/layout.tsx', page: 'about/page.tsx', keyword: /nonpartisan campaign website/i },
  { path: '/templates', meta: 'templates/page.tsx', page: 'templates/page.tsx', keyword: /campaign website templates/i },
];

/** The title as search results show it: the layout's template adds " · CampaignSites" unless absolute. */
function shownTitle(m: Metadata): string {
  const t = m.title;
  if (typeof t === 'string') return `${t} · ${SITE_NAME}`;
  if (t && typeof t === 'object' && 'absolute' in t) return String(t.absolute);
  throw new Error(`no title: ${JSON.stringify(t)}`);
}

/** h1s a page renders: its own, plus the one its hero component renders. */
function h1Count(page: string): number {
  const src = read(page);
  const own = (src.match(/<h1[\s>]/g) ?? []).length;
  const hero = /<(FullScreenHero|HomeHero)\b/.test(src) ? 1 : 0;
  return own + hero;
}

describe.each(PAGES)('$path', ({ meta, page, keyword }) => {
  let m: Metadata;
  beforeAll(async () => {
    m = (await import(join(APP, meta))).metadata as Metadata;
  });

  it('has a title within 60 characters that names what people search for', () => {
    const title = shownTitle(m);
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(title).toMatch(keyword);
    expect(m.openGraph?.title ?? title).toBeTruthy();
  });

  it('has a description of 120 to 155 characters', () => {
    const d = String(m.description ?? '');
    expect(d.length).toBeGreaterThanOrEqual(120);
    expect(d.length).toBeLessThanOrEqual(155);
  });

  it('renders exactly one h1', () => {
    expect(h1Count(page)).toBe(1);
  });
});

describe('the brand', () => {
  it('is written one way where people read it', () => {
    for (const p of ['layout.tsx', 'invite/[token]/page.tsx', 'forgot-password/page.tsx']) {
      expect(read(p)).not.toMatch(/Campaign Sites/);
    }
    expect(read('page.tsx')).toContain('alternateName: SITE_ALTERNATE_NAME');
  });
});

describe('marketing pages that read without JavaScript (SEO-29)', () => {
  const MARKETING = [
    'page.tsx',
    'about/page.tsx',
    'features/page.tsx',
    'product/page.tsx',
    'pricing/page.tsx',
    'security/page.tsx',
    'templates/page.tsx',
    'integrations/page.tsx',
    'contact/page.tsx',
    'blog/blog-index.tsx',
    'careers/careers-index.tsx',
    '../components/marketing-layout.tsx',
    '../components/marketing-nav.tsx',
    '../components/home-hero.tsx',
  ];

  it('no content starts hidden: entrances move content, they never fade it in from nothing', () => {
    for (const p of MARKETING) {
      expect([p, read(p)]).not.toEqual([p, expect.stringMatching(/initial=\{\{\s*opacity:\s*0/)]);
      expect([p, read(p)]).not.toEqual([p, expect.stringMatching(/whileInView/)]);
    }
    const css = read('globals.css');
    const reveal = css.slice(css.indexOf('@keyframes reveal-rise'));
    expect(reveal.slice(0, reveal.indexOf('\n}'))).not.toMatch(/opacity/);
  });

  it('the shared chrome loads no animation library', () => {
    for (const p of ['layout.tsx', '../components/marketing-layout.tsx', '../components/marketing-nav.tsx', '../components/ui/Dialogs.tsx']) {
      expect([p, read(p)]).not.toEqual([p, expect.stringMatching(/from 'framer-motion'|MotionProvider'/)]);
    }
    expect(read('../components/marketing-layout.tsx')).not.toMatch(/^'use client'/m);
    expect(read('about/page.tsx')).not.toMatch(/^'use client'/m);
  });
});

describe('content that crawlers can read (SEO-31)', () => {
  it('puts every plan detail and integration detail on the page, not behind a click', () => {
    for (const p of ['pricing/page.tsx', 'features/page.tsx']) {
      const src = read(p);
      expect([p, src]).not.toEqual([p, expect.stringMatching(/onClick|Modal|useState|^'use client'/m)]);
      expect(src).toContain('<details');
    }
    expect(read('pricing/page.tsx')).toContain('{plan.details.includes.map(');
    expect(read('features/page.tsx')).toContain('{integration.features.map(');
  });

  it('pricing buttons are links a crawler can follow', () => {
    expect(read('pricing/page.tsx')).toContain("href={plan.name === 'Enterprise' ? '/contact' : `/get-started?plan=${plan.name.toLowerCase()}`}");
  });
});

describe('structured data on the marketing site (SEO-21)', () => {
  it('the offers on /pricing are the prices on the cards', () => {
    const page = read('pricing/page.tsx');
    const offers = OFFERS.map((o) => [o.name, o.price]);
    expect(offers).toEqual([
      ['Starter', '99'],
      ['Growth', '299'],
    ]);
    for (const [name, price] of offers) expect(page).toMatch(new RegExp(`name: '${name}',\\s+price: '\\$${price}'`));
  });

  it('every price typed into marketing copy is that plan’s list price (BILL-1)', () => {
    const priceOf = (who: string) =>
      who === 'Starter' || who === 'Growth' ? OFFERS.find((o) => o.name === who)!.price : OFFERS[0].price; // "start at" / "from": the lowest
    for (const p of ['pricing/layout.tsx', 'page.tsx', '../content/comparisons.ts', '../content/races.ts', '../content/guides.ts']) {
      // Our own plans only: comparisons.ts also quotes competitors' prices.
      const quoted = [...read(p).matchAll(/(Starter|Growth|start|from)(?: is| at)? \$(\d+) a month/g)];
      if (p !== '../content/races.ts' && p !== '../content/guides.ts') expect([p, quoted.length > 0]).toEqual([p, true]);
      for (const [text, who, price] of quoted) expect([p, text, price]).toEqual([p, text, priceOf(who)]);
    }
  });

  it('the tenant portal shows the plans in the words of the /pricing cards (BILL-1)', () => {
    const page = read('pricing/page.tsx');
    expect(PLAN_SUMMARIES.map((p) => p.name)).toEqual(['Free', 'Starter', 'Growth', 'Enterprise']);
    for (const plan of PLAN_SUMMARIES) {
      const card = page.slice(page.indexOf(`name: '${plan.name}',`));
      expect(card).toContain(`price: '${plan.price}'`);
      expect(card).toContain(`subtitle: '${plan.tagline}'`);
      expect(card).toContain(`features: [${plan.highlights.map((h) => `'${h}'`).join(', ')}]`);
    }
  });

  it('every marketing page carries a breadcrumb', () => {
    for (const p of ['about', 'features', 'product', 'pricing', 'security', 'templates', 'integrations', 'contact']) {
      expect(read(`${p}/page.tsx`)).toContain('breadcrumbLd([{ name: ');
    }
  });

  it('the logo is a 512-pixel PNG', () => {
    const png = readFileSync(join(APP, '../../public/logo-512.png'));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512]);
  });
});
