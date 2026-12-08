/**
 * PW-249: the pages a brief's own lists make: who has endorsed, the events
 * ahead, and the dates to vote by.
 *
 * Code builds them, not a model: every name, date and place comes from a
 * fact whose quote ingest checked against the brief (facts.ts), and the few
 * words around them are fixed here. They join the draft as finished pages, so
 * the plan keeps them as staff would have written them and no model call
 * changes them; staff own them from then on. A page whose slug the site
 * already uses is never replaced.
 */
import { checkVariantLimits, NAV_MAX_ITEMS, pageSection } from '@campaignsites/site-spec';
import type { CampaignFacts, CampaignEvent, Endorsement, KeyDate } from '../ingest/facts';
import type { DraftPageIn } from './assemble';
import type { DraftSection } from './plan';
import { longDate } from './plan';

export interface FactPagesInput {
  facts: Pick<CampaignFacts, 'endorsements' | 'events' | 'keyDates'> & Partial<CampaignFacts>;
  /** The site's pages as they stand. */
  pages: Array<{ slug: string; hideFromNav?: boolean }>;
  /** Links the header holds beyond the pages (chrome.header.nav). */
  extraNav: number;
  /** The candidate's name, else the campaign's: who the pages are about. */
  who: string;
  /** Election day, from the forms or the brief. */
  electionDate: string | null;
  /** YYYY-MM-DD: events and an election before it are over. */
  today: string;
}

export interface FactPages {
  pages: DraftPageIn[];
  /** Pages the header has no room for, linked from the footer instead. */
  footerLinks: Array<{ label: string; href: string }>;
  notes: string[];
}

/** Where every voter can check registration and find their state's rules. */
export const VOTE_GOV = 'https://vote.gov';

const DONATE = { label: 'Donate', target: 'donate' as const };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function hero(eyebrow: string, headline: string, subhead: string): DraftSection {
  return { type: 'hero', variant: 'statement', content: { eyebrow, headline: headline.slice(0, 70), subhead: subhead.slice(0, 220), primaryCta: DONATE } };
}

/** The endorsements, in the variant their number and words suit. */
function endorsementsSection(items: Endorsement[]): DraftSection {
  const all = items.map((e) => ({ kind: e.kind, name: e.name, ...(e.role ? { role: e.role } : {}), ...(e.statement ? { quote: e.statement } : {}) }));
  const quoted = items.every((e) => e.statement);
  if (quoted && items.length >= 2 && items.length <= 8) return { type: 'endorsements', variant: 'quoteCarousel', content: { heading: 'In their words', items: all } };
  if (items.length >= 4) return { type: 'endorsements', variant: 'logoWall', content: { heading: 'Endorsed by', items: all } };
  // Too few for a wall: cards in a row.
  const cards = items.map((e) => ({ kind: 'endorsement', name: e.name, ...(e.role ? { role: e.role } : {}) }));
  return { type: 'layout', variant: cards.length === 1 ? 'stack' : 'grid', content: { heading: 'Endorsed by', cards, ...(cards.length > 1 ? { columns: Math.min(cards.length, 3) } : {}) } };
}

function eventStart(e: CampaignEvent): string {
  return `${e.date}T${e.time ?? '00:00'}:00Z`;
}

function eventsSection(items: CampaignEvent[]): DraftSection {
  return {
    type: 'events',
    variant: 'list',
    content: {
      heading: 'On the calendar',
      items: items.map((e) => ({
        title: e.title,
        kind: e.kind,
        start: eventStart(e),
        ...(e.time ? {} : { allDay: true }),
        venue: e.venue,
        ...(e.city ? { city: e.city } : {}),
      })),
    },
  };
}

function votingSection(dates: Array<{ label: string; date: string }>, electionDate: string | null): DraftSection {
  const officialLinks = [{ label: 'Check your registration at Vote.gov', href: VOTE_GOV }];
  if (dates.length >= 2) {
    return {
      type: 'votingInfo',
      variant: 'keyDates',
      content: { heading: 'Key dates', intro: 'Rules and deadlines differ from state to state. Check yours at Vote.gov.', dates, officialLinks },
    };
  }
  const day = electionDate ?? dates[0].date;
  return {
    type: 'votingInfo',
    variant: 'checklist',
    content: {
      heading: 'Your plan to vote',
      intro: 'Rules and deadlines differ from state to state. Check yours at Vote.gov.',
      dates,
      steps: [
        { title: 'Check your registration', body: 'Make sure you are registered to vote at the address where you live now.', href: VOTE_GOV },
        { title: 'Learn how your state votes', body: 'Your state sets the deadlines and the ways to vote: in person, early, or by mail.', href: VOTE_GOV },
        { title: `Vote by ${longDate(day)}`, body: "Your state's election office lists where and when you can vote, and what to bring.", href: VOTE_GOV },
      ],
      officialLinks,
    },
  };
}

/** A built section the release would refuse, or null when it is sound. */
function problem(s: DraftSection): string | null {
  const parsed = pageSection.safeParse(s);
  if (!parsed.success) return parsed.error.issues[0]?.message ?? 'it does not validate';
  const limits = checkVariantLimits(parsed.data);
  return limits.length ? limits[0].message : null;
}

export function factPages(input: FactPagesInput): FactPages {
  const { facts, who, today } = input;
  const taken = new Set(input.pages.map((p) => p.slug));
  const notes: string[] = [];
  const out: Array<DraftPageIn & { label: string }> = [];

  const endorsements = facts.endorsements ?? [];
  if (endorsements.length) {
    const orgs = endorsements.filter((e) => e.kind === 'organization').length;
    const people = endorsements.length - orgs;
    const counted = [orgs ? plural(orgs, 'organization', 'organizations') : null, people ? plural(people, 'leader', 'leaders') : null].filter(Boolean).join(' and ');
    out.push({
      slug: 'endorsements',
      title: 'Endorsements',
      navLabel: 'Endorsements',
      label: 'Endorsements',
      description: `The organizations and leaders who have endorsed ${who}.`.slice(0, 160),
      sections: [hero('Endorsements', `Standing with ${who}`, `${counted} ${endorsements.length === 1 ? 'has' : 'have'} endorsed ${who}.`), endorsementsSection(endorsements)],
    });
  }

  const ahead = (facts.events ?? []).filter((e) => e.date >= today).sort((a, b) => eventStart(a).localeCompare(eventStart(b)));
  const held = (facts.events ?? []).length - ahead.length;
  if (held) notes.push(`Left out ${plural(held, 'event', 'events')} from the brief that ${held === 1 ? 'is' : 'are'} already over.`);
  if (ahead.length) {
    out.push({
      slug: 'events',
      title: 'Events',
      navLabel: 'Events',
      label: 'Events',
      description: `Where to meet ${who}: the campaign's upcoming events.`.slice(0, 160),
      // No count of what is "coming up": the page is served long after the build, as the events pass.
      sections: [hero('Events', 'Come out and meet the campaign', `Meet ${who} in person. Bring a friend.`), eventsSection(ahead)],
    });
  }

  const election = input.electionDate && input.electionDate >= today ? input.electionDate : null;
  const dates: Array<{ label: string; date: string }> = (facts.keyDates ?? []).map((k: KeyDate) => ({ label: k.label, date: k.date }));
  if (election && !dates.some((d) => d.date === election)) dates.push({ label: 'Election day', date: election });
  dates.sort((a, b) => a.date.localeCompare(b.date));
  const upcoming = dates.filter((d) => d.date >= today);
  if (upcoming.length) {
    const next = election ?? upcoming[upcoming.length - 1].date;
    out.push({
      slug: 'vote',
      title: 'How to vote',
      navLabel: 'Vote',
      label: 'How to vote',
      description: `The dates to know before ${longDate(next)}, and where to check your registration.`.slice(0, 160),
      sections: [hero('Voting', 'Make a plan to vote', election ? `Election day is ${longDate(election)}.` : 'Here are the dates to know.'), votingSection(dates.slice(-8), election)],
    });
  }

  // Never over a page the site already has, and never a section the release would refuse.
  const built = out.filter((p) => {
    if (taken.has(p.slug)) {
      notes.push(`Kept the site's own ${p.title} page; the brief's ${p.title.toLowerCase()} were not added to it.`);
      return false;
    }
    const bad = p.sections.map(problem).find(Boolean);
    if (bad) notes.push(`Left out the ${p.title} page: ${bad}.`);
    return !bad;
  });

  // The header holds NAV_MAX_ITEMS links; a page without room is linked from the footer.
  let inNav = input.pages.filter((p) => p.slug !== '' && !p.hideFromNav).length + input.extraNav;
  const footerLinks: FactPages['footerLinks'] = [];
  const pages: DraftPageIn[] = built.map(({ label, ...p }) => {
    if (inNav < NAV_MAX_ITEMS) {
      inNav += 1;
      return p;
    }
    footerLinks.push({ label, href: `/${p.slug}` });
    return { ...p, hideFromNav: true };
  });
  for (const p of pages) notes.push(`Added the ${p.title} page from the brief${p.hideFromNav ? ', linked from the footer: the menu is full' : ''}.`);
  return { pages, footerLinks, notes };
}
