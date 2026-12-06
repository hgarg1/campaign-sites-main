/**
 * Renders every section variant, layout format, card and chrome piece in
 * every party look to static HTML pages under .gallery/render, plus a
 * manifest. `pnpm shots` then screenshots each piece.
 *
 *   pnpm --filter @campaignsites/site-components gallery
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import {
  EXOTIC_LAYOUTS,
  LAYOUT_FORMATS,
  PARTIES,
  siteSpec,
  VARIANT_LIMITS,
  type Card,
  type LayoutSection,
  type Party,
  type SiteSpec,
} from '@campaignsites/site-spec';
import {
  AnnouncementBar,
  buildTheme,
  DIRECTION_SPECS,
  Footer,
  Header,
  LayoutView,
  MobileDonateBar,
  PARTY_LOOKS,
  SectionView,
  SiteRoot,
  SitePage,
  STYLESHEETS,
} from '../src';
import { sampleLayouts, sampleSections, sampleSite, SAMPLE, SECTION_KEYS, sampleLive } from '../src/fixtures';

const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.gallery');
const RENDER = join(OUT, 'render');
const require_ = createRequire(join(ROOT, 'package.json'));

const SECTION_LABELS: Record<string, string> = {
  hero: 'Hero',
  bio: 'Bio',
  issues: 'Issues',
  donate: 'Donate',
  signup: 'Signup',
  endorsements: 'Endorsements',
  votingInfo: 'Voting info',
  contact: 'Contact',
  faq: 'FAQ',
  stats: 'Stats',
  news: 'News',
  video: 'Video',
  events: 'Events',
  testimonials: 'Testimonials',
  donationGoal: 'Donation goal',
  merch: 'Merch',
  supporterWall: 'Supporter wall',
  petition: 'Petition',
  pledge: 'Vote pledge',
  yardSign: 'Yard sign',
  rideToPolls: 'Rides to the polls',
  issuePoll: 'Issue poll',
  neighborhoodConcerns: 'Neighborhood concerns',
  askCandidate: 'Ask the candidate',
  storyShare: 'Story share',
  communityEndorsers: 'Community endorsers',
  eventRsvp: 'Event RSVP',
  volunteerShifts: 'Volunteer shifts',
  hostEvent: 'Host an event',
  pressRequest: 'Press desk',
  liveUpdates: 'Live updates',
  candidateToday: 'Candidate today',
  factCheck: 'Fact check',
};

export interface Shot {
  key: string;
  group: string;
  label: string;
  note?: string;
  /** Only rendered for the mobile set when true. */
  mobileOnly?: boolean;
}

function css() {
  return STYLESHEETS.map((p) => readFileSync(join(ROOT, p), 'utf8')).join('\n');
}

function copyFonts() {
  const fontsDir = join(RENDER, 'fonts');
  const links: string[] = [];
  const seen = new Set<string>();
  for (const dir of Object.values(DIRECTION_SPECS)) {
    for (const pkg of dir.fontPackages) {
      const [scope, name, file = 'index.css'] = pkg.split('/');
      const id = `${scope}/${name}`;
      const pkgRoot = dirname(require_.resolve(`${id}/package.json`));
      if (!seen.has(id)) {
        cpSync(join(pkgRoot, 'files'), join(fontsDir, name, 'files'), { recursive: true });
        seen.add(id);
      }
      cpSync(join(pkgRoot, file), join(fontsDir, name, file));
      links.push(`<link rel="stylesheet" href="fonts/${name}/${file}">`);
    }
  }
  return links.join('\n');
}

const describeLimits = (key: string) => {
  const l = VARIANT_LIMITS[key];
  if (!l) return undefined;
  const parts: string[] = [];
  for (const r of l.required ?? []) parts.push(`needs ${r}`);
  for (const [p, [min, max]] of Object.entries(l.count ?? {})) parts.push(`${p}: ${min}–${max}`);
  for (const [p, max] of Object.entries(l.text ?? {})) parts.push(`${p} ≤ ${max} chars`);
  return parts.join(' · ') || undefined;
};

function buildParty(party: Party, fontLinks: string, stylesheet: string) {
  const look = PARTY_LOOKS[party];
  const sections = sampleSections(party);
  const layouts = sampleLayouts();
  const spec = siteSpec.parse(sampleSite(party, [sections['hero.splitPortrait']])) as SiteSpec;
  const theme = buildTheme(spec.theme);
  // PW-219: live sections show the sample feeds, as a live site would.
  const ctx = { today: SAMPLE.today, live: sampleLive() };

  const shots: Shot[] = [];
  const parts: string[] = [];
  const add = (shot: Shot, node: ReactNode) => {
    shots.push(shot);
    parts.push(
      `<div class="shot" data-shot="${shot.key}"${shot.mobileOnly ? ' data-mobile-only' : ''}>${renderToStaticMarkup(
        <SiteRoot spec={spec} theme={theme} context={ctx} inlineTheme={false}>
          {node}
        </SiteRoot>
      )}</div>`
    );
  };

  // Full page first: the "hero shot" for each look.
  const home = [
    sections['hero.splitPortrait'],
    sections['stats.counters'],
    sections['issues.cardGrid'],
    layouts.bento,
    sections['endorsements.logoWall'],
    sections['events.list'],
    sections['donate.band'],
    sections['signup.inline'],
  ];
  const homeSpec = siteSpec.parse(sampleSite(party, home)) as SiteSpec;
  shots.push({ key: 'page.home', group: 'Full page', label: 'Home page', note: 'Chrome + hero, stats, issues, bento layout, endorsements, events, donate, signup' });
  parts.push(`<div class="shot" data-shot="page.home">${renderToStaticMarkup(<SitePage spec={homeSpec} page={homeSpec.pages[0]} theme={theme} context={ctx} />)}</div>`);

  for (const key of SECTION_KEYS) {
    const [type, variant] = key.split('.');
    add({ key, group: SECTION_LABELS[type], label: variant, note: describeLimits(key) }, <SectionView section={sections[key]} />);
  }
  for (const format of LAYOUT_FORMATS) {
    const exotic = (EXOTIC_LAYOUTS as readonly string[]).includes(format);
    add(
      { key: `layout.${format}`, group: exotic ? 'Layouts · exotic' : 'Layouts · standard', label: format, note: describeLimits(`layout.${format}`) },
      <LayoutView section={layouts[format]} />
    );
  }

  // Card catalogue: every card kind in one grid.
  const allCards: Card[] = [
    ...new Map(
      Object.values(layouts)
        .flatMap((l: LayoutSection) => l.content.cards)
        .map((c) => [c.kind, c] as const)
    ).values(),
  ];
  add(
    { key: 'cards.all', group: 'Cards', label: 'all card kinds', note: allCards.map((c) => c.kind).join(', ') },
    <LayoutView section={{ type: 'layout', variant: 'grid', content: { heading: 'Card kinds', intro: 'Every card a layout can hold.', columns: 3, cards: allCards } }} />
  );

  // Chrome.
  const ch = spec.chrome;
  add({ key: 'chrome.header-solid', group: 'Chrome', label: 'header · solid' }, <Header header={{ ...ch.header, variant: 'solid' }} name={spec.site.name} office={spec.site.office} />);
  add({ key: 'chrome.header-centered', group: 'Chrome', label: 'header · centered' }, <Header header={{ ...ch.header, variant: 'centered' }} name={spec.site.name} office={spec.site.office} />);
  add(
    { key: 'chrome.header-transparent', group: 'Chrome', label: 'header · transparent', note: 'Sits over a full-bleed hero' },
    <div style={{ position: 'relative' }}>
      <Header header={{ ...ch.header, variant: 'transparent' }} name={spec.site.name} office={spec.site.office} />
      <SectionView section={sections['hero.fullBleed']} />
    </div>
  );
  add({ key: 'chrome.announcement', group: 'Chrome', label: 'announcement bar', note: 'tones: brand, accent, deep' }, <>{(['brand', 'accent', 'deep'] as const).map((tone) => <AnnouncementBar key={tone} bar={{ text: 'Early voting starts October 17. Make your plan.', href: '/vote', tone }} />)}</>);
  for (const v of ['standard', 'compact', 'expanded'] as const) {
    add({ key: `chrome.footer-${v}`, group: 'Chrome', label: `footer · ${v}`, note: v === 'compact' ? undefined : 'Paid-for-by box is required' }, <Footer footer={{ ...ch.footer, variant: v }} name={spec.site.name} />);
  }
  add({ key: 'chrome.mobile-donate', group: 'Chrome', label: 'mobile donate bar', note: 'Phones only; pinned to the bottom', mobileOnly: true }, <MobileDonateBar label="Donate" />);

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${look.label} · component gallery</title>
${fontLinks}
<style>${stylesheet}</style>
<style>${theme.css}</style>
<style>
  body{margin:0;background:#e9e9ec}
  .shot{margin:0 0 48px;background:#fff}
  .shot .cs-mdb{position:static;display:flex;margin:24px}
  .shot[data-mobile-only]{display:none}
  .mobile .shot[data-mobile-only]{display:block}
  .cs-site *{transition:none!important}
  .cs-l-ticker__track{animation-play-state:paused!important;animation-delay:-6s!important}
  .shot[data-shot="page.home"] .cs-mdb{display:none}
</style>
</head><body>
${parts.join('\n')}
</body></html>`;
  writeFileSync(join(RENDER, `${party.toLowerCase()}.html`), html);

  return {
    party,
    label: look.label,
    note: look.note,
    direction: look.theme.direction,
    directionLabel: DIRECTION_SPECS[look.theme.direction].label,
    directionNote: DIRECTION_SPECS[look.theme.direction].description,
    treatment: look.theme.imageTreatment,
    palette: theme.palette,
    checks: { total: theme.checks.length, passing: theme.checks.filter((c) => c.ratio >= c.min).length, lowest: Math.min(...theme.checks.map((c) => c.ratio)) },
    adjustments: theme.adjustments,
    shots,
  };
}

function main() {
  rmSync(RENDER, { recursive: true, force: true });
  mkdirSync(RENDER, { recursive: true });
  const fontLinks = copyFonts();
  const stylesheet = css();
  const parties = PARTIES.map((p) => buildParty(p, fontLinks, stylesheet));
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ generated: new Date().toISOString(), sample: SAMPLE, parties }, null, 2));
  const n = parties[0].shots.length;
  console.log(`Rendered ${n} pieces × ${parties.length} looks to ${RENDER}`);
}

main();
