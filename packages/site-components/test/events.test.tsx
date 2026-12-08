import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { pageSection, siteSpec, type SectionOf } from '@campaignsites/site-spec';
import { EventsSection } from '../src/sections/media';
import { SiteRoot } from '../src';
import { sampleSections, sampleSite } from '../src/fixtures';

const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sampleSections('DEMOCRAT')['hero.statement']]));
const render = (section: SectionOf<'events'>, today: string) =>
  renderToStaticMarkup(
    <SiteRoot spec={spec} inlineTheme={false} context={{ today }}>
      <EventsSection section={section} />
    </SiteRoot>,
  );

const events = pageSection.parse({
  type: 'events',
  variant: 'list',
  content: {
    heading: 'On the calendar',
    items: [
      { title: 'Block walk', kind: 'canvass', start: '2028-03-04T10:00:00Z', venue: 'High Plains Brewing Supply' },
      { title: 'Open house', kind: 'meetup', start: '2028-01-20T00:00:00Z', allDay: true, venue: 'High Plains Brewing Supply' },
      { title: 'Panel', kind: 'townhall', start: '2028-02-10T00:00:00Z', allDay: true, venue: 'Pikes Peak Library' },
    ],
  },
}) as SectionOf<'events'>;

describe('events (PW-249)', () => {
  it('shows the day only for an event with no time, and the local time for one with a time', () => {
    const html = render(events, '2028-01-01');
    expect(html).toContain('<time dateTime="2028-01-20">Thu, Jan 20</time>');
    expect(html).toContain('<time dateTime="2028-03-04T10:00">Sat, Mar 4 · 10 AM</time>');
  });

  it('lists upcoming events soonest first, then the ones already held, marked past', () => {
    const html = render(events, '2028-02-01');
    const order = ['Panel', 'Block walk', 'Open house'].map((t) => html.indexOf(`>${t}<`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.match(/data-past="true"/g)).toHaveLength(1);
    expect(html).toContain('>Past<');
  });
});
