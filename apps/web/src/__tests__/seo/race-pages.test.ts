/**
 * @jest-environment node
 *
 * SEO-23: a page per race, each with its own text.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listTemplates } from '@campaignsites/site-components/src/templates';
import { RACES } from '@/content/races';
import { SITE_NAME, TITLE_MAX } from '@/lib/seo';
import { generateMetadata, generateStaticParams } from '@/app/for/[race]/page';

jest.mock('@/lib/public-content', () => ({ getPublishedPosts: jest.fn(async () => []), getActiveJobs: jest.fn(async () => []), getShowcaseSites: jest.fn(async () => []) }));
import sitemap from '@/app/sitemap';

const read = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8');
const sentences = (t: string) => t.split(/(?<=[.:!?])\s+/).map((x) => x.trim().toLowerCase()).filter((x) => x.length > 25);

describe('race pages', () => {
  it('cover the races the plan names, once each', () => {
    expect(RACES.map((r) => r.slug)).toEqual([
      'school-board', 'city-council', 'mayor', 'county-commission', 'sheriff',
      'judge', 'state-legislature', 'congress', 'ballot-measure', 'party',
    ]);
    expect(generateStaticParams()).toHaveLength(RACES.length);
  });

  it.each(RACES.map((r) => [r.slug, r] as const))('%s: a title that fits, a full description, a real template', (_, race) => {
    expect(`${race.title} · ${SITE_NAME}`.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(race.title.toLowerCase()).toMatch(/campaign website|websites for/);
    expect(race.description.length).toBeGreaterThanOrEqual(120);
    expect(race.description.length).toBeLessThanOrEqual(155);
    expect(listTemplates().map((t) => t.key)).toContain(race.template);
    expect(race.needs.length).toBeGreaterThanOrEqual(3);
  });

  it('share no sentence: none of them only swaps the race name', () => {
    const seen = new Map<string, string>();
    for (const race of RACES) {
      const text = [race.description, race.heading, race.intro, race.templateWhy, race.planWhy, ...race.needs.flatMap((n) => [n.heading, n.text]), ...race.pages.map((p) => p.text)].join(' ');
      for (const s of sentences(text.replaceAll(race.name.toLowerCase(), '{race}'))) {
        expect([s, seen.get(s) ?? race.slug]).toEqual([s, race.slug]);
        seen.set(s, race.slug);
      }
    }
  });

  it('stay out of the index and the sitemap until reviewed', async () => {
    const urls = (await sitemap()).map((e) => e.url);
    for (const race of RACES) {
      const meta = generateMetadata({ params: { race: race.slug } });
      if (race.reviewedBy) {
        expect(meta.robots).toBeUndefined();
        expect(urls).toContain(`https://campaign-sites.com/for/${race.slug}`);
      } else {
        expect(meta.robots).toEqual({ index: false, follow: true });
        expect(urls).not.toContain(`https://campaign-sites.com/for/${race.slug}`);
      }
    }
  });

  it('are linked from the home page and from every marketing page footer', () => {
    expect(read('app/page.tsx')).toContain('{RACES.map((race) => (');
    expect(read('components/marketing-layout.tsx')).toContain('{RACES.map((race, i) => (');
  });
});
