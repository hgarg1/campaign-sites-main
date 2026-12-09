import type { Page, SiteSpec } from '@campaignsites/site-spec';

/**
 * SEO-8: an archived campaign stays readable, and indexable. What the
 * candidate stood for, the endorsements and the news remain a public record;
 * a whole site replaced by one "campaign has ended" line lost all of it from
 * search, and every link to it broke.
 *
 * The web app accepts form posts only from sites in NORMAL mode, and asking for
 * money or sign-ups for a campaign that is over is wrong anyway, so this takes
 * out everything that asks the visitor to act: donate, sign-up and every
 * engagement form, sign-up cards and the footer sign-up, countdowns, the
 * header's call to action, and links to those. A page left with nothing on it
 * goes too. The voting page says the election is over and keeps its links to
 * the election office, which publishes the results. Past events already drop
 * out of the structured data (SEO-6).
 */
const ACTION_SECTIONS = new Set([
  'donate',
  'donationGoal',
  'merch',
  'signup',
  'supporterWall',
  'petition',
  'pledge',
  'yardSign',
  'rideToPolls',
  'issuePoll',
  'neighborhoodConcerns',
  'askCandidate',
  'storyShare',
  'communityEndorsers',
  'eventRsvp',
  'volunteerShifts',
  'hostEvent',
  'pressRequest',
  // Fed by live data, which an archived site no longer reads.
  'liveUpdates',
]);
const ACTION_CARDS = new Set(['signup', 'countdown']);

type Cta = { label: string; target: string; href?: string };
const isCta = (v: unknown): v is Cta => !!v && typeof v === 'object' && 'label' in v && 'target' in v;

export const ARCHIVED_BANNER = 'This campaign has ended. Thank you to everyone who took part.';

export function ArchivedBanner() {
  return (
    <div className="archived-site-bar" role="note">
      <strong>This campaign has ended.</strong> Thank you to everyone who took part.
    </div>
  );
}

export function archivedSpec(spec: SiteSpec): SiteSpec {
  // Sections and cards that ask the visitor to act.
  let pages = spec.pages.map((p) => ({
    ...p,
    sections: p.sections
      .filter((s) => !ACTION_SECTIONS.has(s.type))
      .map((s) => {
        if (s.type !== 'layout') return s;
        const cards = (s.content.cards as Array<{ kind: string; cta?: Cta }>).filter((c) => !ACTION_CARDS.has(c.kind) && !(c.kind === 'cta' && c.cta && asksToAct(c.cta)));
        return { ...s, content: { ...s.content, cards } } as typeof s;
      })
      .filter((s) => s.type !== 'layout' || (s.content.cards as unknown[]).length > 0),
  })) as Page[];
  // A page with nothing left on it goes, except home.
  pages = pages.filter((p) => p.slug === '' || p.sections.length > 0);
  const kept = new Set(pages.map((p) => p.slug));
  const pointsAway = (href: string | undefined) => {
    if (!href || !href.startsWith('/')) return false;
    const slug = href.slice(1).split(/[/?#]/)[0].toLowerCase();
    return !kept.has(slug);
  };
  const bad = (c: Cta) => asksToAct(c) || ((c.target === 'page' || c.target === 'anchor') && pointsAway(c.href));
  const fallback = fallbackCta(pages);

  const fixCtas = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => !(isCta(x) && bad(x))).map(fixCtas);
    if (!v || typeof v !== 'object') return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'donateUrl') continue;
      if (isCta(x) && bad(x)) {
        if (k === 'primaryCta') out[k] = fallback; // the hero's is required
        continue;
      }
      out[k] = fixCtas(x);
    }
    return out;
  };

  pages = pages.map((p) => ({
    ...p,
    sections: p.sections.map((s) =>
      s.type === 'votingInfo'
        ? ({
            ...s,
            content: {
              ...s.content,
              heading: 'The election is over',
              intro: 'Thank you to everyone who voted. The election office publishes the official results.',
              steps: undefined,
            },
          } as typeof s)
        : (fixCtas(s) as typeof s),
    ),
  }));

  const { cta: _cta, ...header } = spec.chrome.header;
  return {
    ...spec,
    integrations: { ...spec.integrations, donateUrl: undefined },
    chrome: {
      ...spec.chrome,
      header: { ...header, nav: header.nav.filter((n) => !pointsAway(n.href)) },
      footer: { ...spec.chrome.footer, signup: undefined },
    },
    pages,
  };
}

function asksToAct(c: Cta): boolean {
  return c.target === 'donate' || c.target === 'volunteer';
}

/** Where a hero's button goes once its own target is gone: the campaign's story, else its positions, else home. */
function fallbackCta(pages: Page[]): Cta {
  const to = ['about', 'issues', 'news'].map((slug) => pages.find((p) => p.slug === slug)).find(Boolean) ?? pages.find((p) => p.slug !== '');
  if (!to) return { label: 'Home', target: 'page', href: '/' };
  return { label: (to.navLabel ?? to.title).slice(0, 28), target: 'page', href: `/${to.slug}` };
}
