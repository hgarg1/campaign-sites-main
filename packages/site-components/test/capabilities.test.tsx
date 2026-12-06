import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CAPABILITIES, consentHash, ENGAGE_VARIANTS, FORM_DEFS, pageSection, siteSpec, WALL_CONSENT, type Capability, type SectionType } from '@campaignsites/site-spec';
import { SECTION_VIEWS, SectionView, SiteRoot } from '../src';
import { sampleLive, sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const cap = (t: string) => CAPABILITIES[t as SectionType] as Capability<SectionType>;

describe('section views and the capability registry (PW-218)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has a view for every registered section type', () => {
    expect(Object.keys(SECTION_VIEWS).sort()).toEqual(Object.keys(CAPABILITIES).sort());
  });

  it('renders every section that declares no live feed with the network disabled', () => {
    const fetchMock = vi.fn(() => {
      throw new Error('A section without a live feed tried to use the network');
    });
    vi.stubGlobal('fetch', fetchMock);
    const sections = Object.values(sampleSections('DEMOCRAT')).filter((s) => !cap(s.type).live);
    expect(sections.length).toBeGreaterThan(30);
    const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sampleSections('DEMOCRAT')['hero.statement']]));
    for (const s of sections) {
      const html = renderToStaticMarkup(
        <SiteRoot spec={spec} context={{ today: SAMPLE.today }}>
          <SectionView section={pageSection.parse(s)} />
        </SiteRoot>,
      );
      expect(html.length, `${s.type}.${s.variant}`).toBeGreaterThan(200);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('supporter wall view (PW-219)', () => {
  const sections = sampleSections('DEMOCRAT');
  const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sections['hero.statement']]));
  const render = (key: 'supporterWall.grid' | 'supporterWall.featured', live?: object, content?: object) => {
    const s = pageSection.parse({ ...sections[key], content: { ...sections[key].content, ...content } });
    return renderToStaticMarkup(
      <SiteRoot spec={spec} context={{ today: SAMPLE.today, ...(live ? { live } : {}) }}>
        <SectionView section={s} />
      </SiteRoot>,
    );
  };

  it('shows its empty state and a working form before any message is approved', () => {
    const html = render('supporterWall.grid');
    expect(html).toContain('Be the first to say why you’re in.');
    expect(html).toContain('action="/api/forms/supporterWall"');
    expect(html).toContain(`name="_c" value="${consentHash(WALL_CONSENT)}"`);
    expect(html).toContain('name="website"');
    expect(html).not.toContain('cs-wall__card');
  });

  it('shows approved messages from the feed, newest first, with the rest as a count', () => {
    const live = sampleLive();
    const html = render('supporterWall.grid', live);
    expect(html.match(/cs-wall__card/g)).toHaveLength(7);
    expect(html.indexOf('Dana R.')).toBeLessThan(html.indexOf('Grace O.'));
    expect(html).toContain('312 messages of support so far.');
    const featured = render('supporterWall.featured', live);
    expect(featured).toContain('cs-wall-featured__lead');
    expect(featured).toContain('Thirty years on the docks');
  });

  it('prints messages as text, never as markup', () => {
    const live = { supporterWall: { total: 1, messages: [{ id: 'x', name: '<b>Eve</b>', town: null, message: '<script>alert(1)</script><a href="https://spam.example">win</a>', approvedAt: '2028-09-14T09:00:00.000Z' }] } };
    const html = render('supporterWall.grid', live);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<a href="https://spam.example"');
    expect(html).toContain('&lt;script&gt;');
  });

  it('stops taking messages when closed, and uses the campaign’s own consent wording when set', () => {
    const closed = render('supporterWall.grid', sampleLive(), { closed: true });
    expect(closed).not.toContain('<form');
    expect(closed).toContain('no longer taking new messages');
    const own = render('supporterWall.grid', undefined, { consent: 'We may publish your words.' });
    expect(own).toContain('We may publish your words.');
    expect(own).toContain(consentHash('We may publish your words.'));
  });
});

describe('engagement pack views (PW-220)', () => {
  const sections = sampleSections('DEMOCRAT');
  const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sections['hero.statement']]));
  const render = (key: string, live?: object, content?: object) => {
    const s = pageSection.parse({ ...sections[key], content: { ...sections[key].content, ...content } });
    return renderToStaticMarkup(
      <SiteRoot spec={spec} context={{ today: SAMPLE.today, ...(live ? { live } : {}) }}>
        <SectionView section={s} />
      </SiteRoot>,
    );
  };
  const keys = (Object.entries(ENGAGE_VARIANTS) as Array<[string, readonly string[]]>).flatMap(([t, vs]) => vs.map((v) => `${t}.${v}`));

  it('renders every section of the pack with and without its feed, and never invents numbers without one', () => {
    for (const k of keys) {
      expect(render(k, sampleLive()).length, k).toBeGreaterThan(200);
      const bare = render(k);
      expect(bare, k).not.toMatch(/3,712|1,284|2,140|268 going|spots left/);
    }
    expect(render('petition.progress')).toContain('Goal: <strong>5,000</strong>');
    expect(render('petition.progress', sampleLive())).toContain('3,712');
  });

  it('posts each form to its kind, naming the instance and the consent wording the visitor saw', () => {
    const petition = render('petition.progress');
    expect(petition).toContain('action="/api/forms/petition"');
    expect(petition).toContain('name="_ref" value="main"');
    expect(petition).toContain(consentHash((FORM_DEFS.petition as { defaultConsent: string }).defaultConsent));
    const poll = render('issuePoll.ballot', sampleLive());
    expect(poll).toMatch(/name="choice"[^>]*value="o1"/);
    expect(poll).not.toContain('name="_c"');
    expect(render('eventRsvp.ticket')).toContain('name="_ref" value="kickoff"');
  });

  it('offers only open shifts, and stops taking entries when closed or full', () => {
    const shifts = render('volunteerShifts.schedule', sampleLive());
    expect(shifts).toContain('value="s1"');
    expect(shifts).not.toContain('value="s3"');
    for (const k of keys.filter((k) => !/^(liveUpdates|candidateToday|factCheck)/.test(k))) expect(render(k, sampleLive(), { closed: true }), k).not.toContain('<form');
    const live = { ...sampleLive(), eventRsvp: { events: { kickoff: { going: 400 } } } };
    expect(render('eventRsvp.ticket', live)).toContain('This event is full');
  });

  it('escapes what visitors and staff wrote, and links only https sources', () => {
    const live = {
      askCandidate: { items: [{ id: 'q', question: '<script>x</script>', name: '<b>Eve</b>', town: null, answer: 'ok', answeredAt: '2028-09-14T09:00:00.000Z' }] },
      factCheck: { items: [{ id: 'f', claim: 'c', fact: 'f', source: 'javascript:alert(1)', postedAt: '2028-09-14T09:00:00-04:00' }] },
      liveUpdates: { items: [{ id: 'u', title: null, body: 'b', href: 'http://plain.example', postedAt: '2028-09-14T09:00:00-04:00' }] },
    };
    const q = render('askCandidate.qa', live);
    expect(q).not.toContain('<script>');
    expect(q).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(render('factCheck.cards', live)).not.toContain('javascript:');
    expect(render('liveUpdates.timeline', live)).not.toContain('href="http://plain.example"');
  });
});
