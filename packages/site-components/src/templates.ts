import type { Direction, LayoutSection, Page, Party, Section, SiteSpecInput } from '@campaignsites/site-spec';
import { PARTY_LOOKS } from './theme/parties';

/**
 * PW-106: the wizard's starting points. A template is a SiteSpec skeleton:
 * pages, section order, variants and a default direction. Copy is
 * placeholder text in [brackets] and placeholder art, which publishing refuses
 * (findPlaceholders in site-spec), so template content never goes live.
 *
 * Templates leave out sections that state facts about the world (events,
 * endorsements, stats, voting info, testimonials, news): those must come from
 * the campaign, not from a template.
 */

export const TEMPLATE_KEYS = ['modern-campaign', 'classic-political', 'grassroots', 'issue-focused'] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export interface TemplateDef {
  key: TemplateKey;
  name: string;
  description: string;
  category: string;
  tags: string[];
  direction: Direction;
  pages: Array<Omit<Page, 'sections'> & { sections: Array<Section | LayoutSection> }>;
}

const ph = (name: string, alt: string, kind?: 'portrait' | 'landscape' | 'square') => ({
  src: `placeholder:${name}`,
  alt,
  ...(kind ? { kind } : {}),
});
const donate = { label: 'Donate', target: 'donate' as const };
const volunteer = { label: 'Volunteer', target: 'volunteer' as const };
const CONSENT = { email: '[By signing up you agree to receive email from the campaign. You can unsubscribe at any time.]' };

const issue = (n: number, icon?: string) => ({
  title: `[Issue ${n}]`,
  summary: `[One or two sentences on what you will do about issue ${n}.]`,
  ...(icon ? { icon } : {}),
});
const detailIssue = (n: number) => ({
  ...issue(n),
  body: `[Explain the problem in plain words, what you will do about it, and how people will know it worked.]`,
  points: ['[A specific commitment]', '[Another specific commitment]'],
});

const TEMPLATES: TemplateDef[] = [
  {
    key: 'modern-campaign',
    name: 'Modern Campaign',
    description: 'Clean and confident: a portrait hero, priorities up front, and a strong donate ladder.',
    category: 'campaign',
    tags: ['portrait', 'donations', 'clean'],
    direction: 'modern-minimal',
    pages: [
      {
        slug: '',
        title: 'Home',
        sections: [
          { type: 'hero', variant: 'splitPortrait', content: { eyebrow: '[Office] candidate', headline: '[Your headline: why you are running]', subhead: '[A sentence that says who you are and what you will do.]', media: ph('portrait', '[Describe the photo of the candidate]', 'portrait'), primaryCta: donate, secondaryCta: volunteer } },
          { type: 'issues', variant: 'cardGrid', content: { heading: '[Where I stand]', items: [issue(1, 'jobs'), issue(2, 'health'), issue(3, 'school')] } },
          { type: 'donate', variant: 'amountLadder', content: { heading: '[Chip in to win this race]', body: '[Say what a gift pays for.]', amounts: [25, 50, 100, 250], ctaLabel: 'Donate' } },
          { type: 'signup', variant: 'inline', content: { heading: '[Join the campaign]', formKind: 'updates', submitLabel: 'Sign up', consent: CONSENT } },
        ],
      },
      {
        slug: 'about',
        title: 'About',
        navLabel: 'About',
        sections: [
          { type: 'hero', variant: 'statement', content: { headline: '[Meet the candidate]', primaryCta: volunteer } },
          { type: 'bio', variant: 'longform', content: { heading: '[My story]', paragraphs: ['[Where you are from and what shaped you.]', '[What you have done and why you are running now.]'] } },
        ],
      },
      { slug: 'issues', title: 'Issues', sections: [{ type: 'issues', variant: 'detail', content: { heading: '[The plan]', items: [detailIssue(1), detailIssue(2)] } }] },
      { slug: 'contact', title: 'Contact', sections: [{ type: 'contact', variant: 'simple', content: { heading: '[Get in touch]', body: '[How and when people can reach the campaign.]' } }] },
    ],
  },
  {
    key: 'classic-political',
    name: 'Classic Political',
    description: 'Traditional and trustworthy: a statement hero, a photo-led biography and clear priorities.',
    category: 'campaign',
    tags: ['traditional', 'biography'],
    direction: 'civic-classic',
    pages: [
      {
        slug: '',
        title: 'Home',
        sections: [
          { type: 'hero', variant: 'statement', content: { eyebrow: '[Candidate] for [Office]', headline: '[A promise voters will remember]', subhead: '[One sentence on your record and your plan.]', primaryCta: donate, secondaryCta: volunteer } },
          { type: 'bio', variant: 'photoLed', content: { heading: '[A record of service]', lede: '[The short version of your story.]', paragraphs: ['[What you have done for the community, in one paragraph.]'], media: ph('portrait', '[Describe the photo of the candidate]', 'portrait') } },
          { type: 'issues', variant: 'iconList', content: { heading: '[Priorities]', items: [issue(1, 'safety'), issue(2, 'tax'), issue(3, 'seniors')] } },
          { type: 'donate', variant: 'band', content: { heading: '[Stand with the campaign]', ctaLabel: 'Donate' } },
          { type: 'signup', variant: 'card', content: { heading: '[Get campaign updates]', formKind: 'updates', submitLabel: 'Sign up', consent: CONSENT } },
        ],
      },
      { slug: 'about', title: 'About', sections: [{ type: 'bio', variant: 'timeline', content: { heading: '[My story]', paragraphs: ['[A paragraph that ties the milestones together.]'], milestones: [{ year: '[Year]', title: '[Milestone]' }, { year: '[Year]', title: '[Milestone]' }, { year: '[Year]', title: '[Milestone]' }] } }] },
      {
        slug: 'issues',
        title: 'Issues',
        sections: [
          { type: 'issues', variant: 'accordion', content: { heading: '[Where I stand]', items: [detailIssue(1), detailIssue(2), detailIssue(3)] } },
          { type: 'faq', variant: 'accordion', content: { heading: '[Questions voters ask]', items: [{ q: '[A question voters ask]', a: '[Your straight answer.]' }, { q: '[Another question]', a: '[Your straight answer.]' }] } },
        ],
      },
      { slug: 'contact', title: 'Contact', sections: [{ type: 'contact', variant: 'split', content: { heading: '[Contact the campaign]', media: ph('mainstreet', '[Describe the photo]', 'landscape') } }] },
    ],
  },
  {
    key: 'grassroots',
    name: 'Grassroots Movement',
    description: 'Bold and people-powered: a full-bleed hero, volunteer sign-ups and small-dollar giving.',
    category: 'campaign',
    tags: ['volunteers', 'bold', 'community'],
    direction: 'bold-grassroots',
    pages: [
      {
        slug: '',
        title: 'Home',
        sections: [
          { type: 'hero', variant: 'fullBleed', content: { eyebrow: '[People-powered]', headline: '[A rallying cry]', subhead: '[Why this campaign needs everyone.]', media: ph('rally', '[Describe the photo]', 'landscape'), primaryCta: volunteer, secondaryCta: donate } },
          { type: 'layout', variant: 'zigzag', content: { heading: '[How we win]', cards: [{ kind: 'text', eyebrow: '[Step 1]', heading: '[Talk to neighbors]', body: '[What volunteers do first.]' }, { kind: 'text', eyebrow: '[Step 2]', heading: '[Fund the field program]', body: '[What small gifts pay for.]' }, { kind: 'text', eyebrow: '[Step 3]', heading: '[Turn out the vote]', body: '[How you will reach every voter.]' }] } },
          { type: 'signup', variant: 'split', content: { heading: '[Volunteer with us]', body: '[What a volunteer shift looks like.]', formKind: 'volunteer', interests: ['[Knock doors]', '[Make calls]', '[Host an event]'], submitLabel: 'Sign up', consent: CONSENT, media: ph('neighborhood', '[Describe the photo]', 'landscape') } },
          { type: 'donate', variant: 'amountLadder', content: { heading: '[Every dollar counts]', amounts: [10, 25, 50, 100], ctaLabel: 'Donate' } },
          { type: 'faq', variant: 'twoColumn', content: { heading: '[Questions]', items: [1, 2, 3, 4].map((n) => ({ q: `[Question ${n}]`, a: '[A short, direct answer.]' })) } },
        ],
      },
      { slug: 'about', title: 'About', sections: [{ type: 'bio', variant: 'longform', content: { heading: '[Who I am]', paragraphs: ['[Your story in your own words.]', '[Why you are running and who you are fighting for.]'] } }] },
      {
        slug: 'volunteer',
        title: 'Get involved',
        sections: [
          { type: 'signup', variant: 'card', content: { heading: '[Join the team]', formKind: 'volunteer', submitLabel: 'Sign up', consent: CONSENT } },
          { type: 'layout', variant: 'grid', content: { heading: '[More ways to help]', columns: 2, cards: [{ kind: 'cta', heading: '[Give monthly]', cta: donate }, { kind: 'cta', heading: '[Tell a friend]', cta: { label: 'Share', target: 'page', href: '/' } }] } },
        ],
      },
    ],
  },
  {
    key: 'issue-focused',
    name: 'Issue-Focused',
    description: 'Policy first: a direct statement, every priority on the home page, and in-depth plans.',
    category: 'campaign',
    tags: ['policy', 'issues'],
    direction: 'hometown',
    pages: [
      {
        slug: '',
        title: 'Home',
        sections: [
          { type: 'hero', variant: 'statement', content: { eyebrow: '[Candidate] for [Office]', headline: '[The problem you will fix]', subhead: '[Your plan in one sentence.]', primaryCta: { label: 'Read the plan', target: 'page', href: '/issues' }, secondaryCta: donate } },
          { type: 'issues', variant: 'cardGrid', content: { heading: '[The plan]', intro: '[How these priorities fit together.]', items: [issue(1, 'home'), issue(2, 'transit'), issue(3, 'environment'), issue(4, 'small-business'), issue(5, 'water'), issue(6, 'broadband')] } },
          { type: 'donate', variant: 'split', content: { heading: '[Fund the plan]', body: '[What a gift makes possible.]', ctaLabel: 'Donate', media: ph('hills', '[Describe the photo]', 'landscape') } },
          { type: 'signup', variant: 'inline', content: { heading: '[Follow the plan]', formKind: 'updates', submitLabel: 'Sign up', consent: CONSENT } },
        ],
      },
      { slug: 'issues', title: 'Issues', sections: [{ type: 'issues', variant: 'detail', content: { heading: '[In depth]', items: [detailIssue(1), detailIssue(2), detailIssue(3), detailIssue(4)] } }] },
      { slug: 'about', title: 'About', sections: [{ type: 'bio', variant: 'photoLed', content: { heading: '[Why I am running]', paragraphs: ['[Your story and what it taught you about these issues.]'], media: ph('portrait', '[Describe the photo of the candidate]', 'portrait') } }] },
      { slug: 'contact', title: 'Contact', sections: [{ type: 'contact', variant: 'simple', content: { heading: '[Contact the campaign]' } }] },
    ],
  },
] as TemplateDef[];

export function getTemplate(key: string): TemplateDef | undefined {
  return TEMPLATES.find((t) => t.key === key);
}

export function listTemplates(): readonly TemplateDef[] {
  return TEMPLATES;
}

export interface TemplateFacts {
  name: string;
  candidateName?: string;
  office?: string;
  jurisdiction?: string;
  party?: Party;
  electionDate?: string;
  /** Overrides the template's direction (the wizard choice or a parent org's lock). */
  direction?: Direction;
  /** Brand colors a parent org locks its children to. */
  brand?: string;
  accent?: string;
}

/**
 * A spec from a template and the facts the wizard collected. Facts it does not
 * have stay as placeholders (candidate name, office) or are left out
 * (paid-for-by: compliance settings, PW-110), so the release check names them.
 */
export function instantiateTemplate(t: TemplateDef, facts: TemplateFacts): SiteSpecInput {
  const look = PARTY_LOOKS[facts.party ?? 'NONPARTISAN'];
  const direction = facts.direction ?? t.direction;
  return {
    version: 1,
    site: {
      name: facts.name,
      candidateName: facts.candidateName || '[Candidate name]',
      office: facts.office || '[Office sought]',
      ...(facts.jurisdiction ? { jurisdiction: facts.jurisdiction } : {}),
      ...(facts.party ? { party: facts.party } : {}),
      ...(facts.electionDate ? { electionDate: facts.electionDate } : {}),
      locale: 'en-US',
    },
    theme: { ...look.theme, direction, ...(facts.brand ? { brand: facts.brand } : {}), ...(facts.accent ? { accent: facts.accent } : {}) },
    chrome: {
      header: { variant: 'solid', nav: [], cta: donate },
      mobileDonateBar: { enabled: true, label: 'Donate' },
      footer: { variant: 'standard', paidForBy: '', disclaimers: [], links: [], socials: [] },
    },
    integrations: {},
    pages: structuredClone(t.pages) as SiteSpecInput['pages'],
  };
}
