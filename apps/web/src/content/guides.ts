import { findAuthor, type Author } from './authors';

/**
 * SEO-25: the guides at /guides/<slug>, answering what candidates search for
 * before they build a site (docs/SEO_PLAN.md, Tier 4). The disclaimer guide
 * lives apart, built from the compliance rules (SEO-24).
 *
 * A guide is published, indexable and in the sitemap, only when it names a
 * real author (content/authors.ts) and someone who has run campaigns has
 * reviewed it (`reviewedBy`). Until then it is served noindex, like the race
 * pages. Claims about the product follow marketing-claims.test.ts, and each
 * guide ends with links to the race pages and to /get-started.
 */
export interface Guide {
  slug: string;
  /** At most 60 characters with " · CampaignSites". */
  title: string;
  /** 120 to 155 characters. */
  description: string;
  heading: string;
  intro: string;
  sections: Array<{ heading: string; paragraphs: string[]; list?: string[] }>;
  /** Race pages (content/races.ts) this guide sends readers on to. */
  races: string[];
  /** YYYY-MM-DD, when the text last changed. */
  updated: string;
  author: string | null;
  reviewedBy: string | null;
}

export const GUIDES: Guide[] = [
  {
    slug: 'campaign-website',
    title: 'How to make a campaign website',
    description:
      'How to make a campaign website that works: what it is for, what to decide first, the pages you need, and what has to be right before it goes live.',
    heading: 'How to make a campaign website',
    intro:
      'A campaign website has three jobs: tell a voter who the candidate is and why they are running, make it easy to help, and prove the campaign is real. Everything below follows from those three.',
    sections: [
      {
        heading: 'Decide what the site is for before you build it',
        paragraphs: [
          'Write down the one thing a voter should know after thirty seconds on the home page. For most first-time candidates it is the office, the place and the reason they are running, in one sentence. That sentence becomes the headline.',
          'Then decide what you will ask people to do. A down-ballot race usually needs volunteers and small donations more than anything else; a ballot measure needs people to understand what a yes or no vote does. The site should ask for one thing first.',
        ],
      },
      {
        heading: 'Gather what you need first',
        paragraphs: ['Building goes fast once these are in hand, and stalls without them.'],
        list: [
          'The exact office name and district, as the election office writes it',
          'The election date, the registration deadline and the early voting dates',
          'Two or three good photos of the candidate, at least one taken outdoors in the district',
          'A short biography in the candidate’s own words',
          'Three to five positions, each with a sentence on what the candidate would do',
          'The committee’s legal name, for the “Paid for by” line',
          'A donation page from your processor, if you take money online',
        ],
      },
      {
        heading: 'The pages to build',
        paragraphs: [
          'Start small. A home page, an About page, an Issues page, a page on how to vote and a contact page cover what most voters look for. Add an endorsements page once you have endorsements worth showing, and an events page once you hold events the public can attend.',
          'Each page should answer the question its name asks. An Issues page that lists slogans without saying what the candidate would do does not answer it.',
        ],
      },
      {
        heading: 'Write for someone reading on a phone',
        paragraphs: [
          'Most visitors arrive from a link on a phone, often while doing something else. Short paragraphs, plain words and headings that say what follows beat long blocks of text. Put the most important sentence first in every section.',
          'Write the candidate’s name and the office in the page title and the first heading. That is what people type into a search engine, and it is how they will find the site.',
        ],
      },
      {
        heading: 'What has to be right before it goes live',
        paragraphs: ['A mistake on a campaign site costs more than on most sites: it can break election law or give an opponent a story.'],
        list: [
          'The “Paid for by” disclaimer is on every page, worded as your state requires',
          'Donation links go to your own processor page, and you have tested one',
          'Every photo has text describing it, for screen readers',
          'The text is readable against its background, on a phone in sunlight',
          'Forms send somewhere someone reads, and you have sent a test',
          'The election dates match what the election office publishes',
        ],
      },
      {
        heading: 'How CampaignSites does it',
        paragraphs: [
          'You answer a short intake or upload a brief, and we draft the site from designer-built sections. Automated checks look for the “Paid for by” disclaimer and for accessibility and contrast problems. You edit and approve every page before anything goes live.',
        ],
      },
    ],
    races: ['city-council', 'school-board', 'county-commission'],
    updated: '2026-12-09',
    author: null,
    reviewedBy: null,
  },
  {
    slug: 'campaign-website-checklist',
    title: 'Campaign website checklist',
    description:
      'A campaign website checklist: what every candidate site needs on its home page, its other pages and its footer, and the checks to run before launch.',
    heading: 'The campaign website checklist',
    intro:
      'What a campaign site needs, in the order a voter meets it. Use it to plan a new site or to check one that is already up.',
    sections: [
      {
        heading: 'On the home page',
        paragraphs: ['The first screen does most of the work; many visitors never scroll.'],
        list: [
          'The candidate’s name, the office and the place',
          'A photo of the candidate, not a logo alone',
          'One sentence on why they are running',
          'One button for the thing you most want people to do',
          'The election date, once it is set',
        ],
      },
      {
        heading: 'On the other pages',
        paragraphs: [],
        list: [
          'About: where the candidate is from, what they have done, and why it bears on the office',
          'Issues: each position with what the candidate would actually do',
          'Vote: the date, the registration deadline, early voting and a link to the official election office',
          'Contact: an email address someone answers, and a form if you want one',
          'Endorsements, once you have them, each with the endorser’s name and role',
          'Events, once you hold public ones, each with a date, a time and a place',
        ],
      },
      {
        heading: 'In the footer of every page',
        paragraphs: [],
        list: [
          'The “Paid for by” disclaimer, in your state’s required wording',
          'Links to the campaign’s social profiles',
          'A privacy notice, if any form collects personal information',
        ],
      },
      {
        heading: 'For people who help',
        paragraphs: [],
        list: [
          'A donate button that goes to your processor’s page, tested with a real card',
          'A volunteer form that asks only what you will use',
          'A sign-up for updates, with a clear note on what people will receive',
        ],
      },
      {
        heading: 'Before you launch',
        paragraphs: [],
        list: [
          'Read every page on a phone',
          'Send a test from every form and check it arrives',
          'Check each photo has a description',
          'Check the page titles name the candidate and the office',
          'Ask someone outside the campaign to find the voting information in under a minute',
        ],
      },
      {
        heading: 'Where CampaignSites helps',
        paragraphs: [
          'Our automated checks look for the disclaimer and for accessibility and contrast problems on every page. Donate buttons work with ActBlue, WinRed and Anedot, and the links are checked every hour. You approve every page before it goes live.',
        ],
      },
    ],
    races: ['mayor', 'state-legislature', 'judge'],
    updated: '2026-12-09',
    author: null,
    reviewedBy: null,
  },
  {
    slug: 'campaign-website-domain',
    title: 'Choosing a campaign website domain name',
    description:
      'How to choose a domain name for a campaign website: the patterns that work, what to avoid, which ending to pick, and what to do with it after the election.',
    heading: 'Choosing a domain name for your campaign',
    intro:
      'The address goes on yard signs, mailers and the side of a car. People will type it from memory, so it has to be short, spelled the way it sounds, and still make sense after this election.',
    sections: [
      {
        heading: 'Patterns that work',
        paragraphs: ['Most campaigns use one of these. Say each aloud before you choose.'],
        list: [
          'The candidate’s full name: janesmith.com',
          'The name and the office: janesmithforcouncil.com',
          'The name and “for” a place: smithforoakland.com',
          'For a ballot measure, the measure’s short name: yesonmeasurec.com',
        ],
      },
      {
        heading: 'Leave the year and the office out if you may run again',
        paragraphs: [
          'An address with the year in it has to change next time, and every link to the old one loses its value. A name-only address can follow the candidate from one race to the next. If the name is common, add the office or the place rather than a number.',
        ],
      },
      {
        heading: 'Which ending',
        paragraphs: [
          'Choose .com if it is free: it is what people assume when they type an address from memory. If it is taken, .org is the usual second choice for a campaign. Other endings work, but expect some visitors to type .com by mistake.',
        ],
      },
      {
        heading: 'Before you buy',
        paragraphs: [],
        list: [
          'Spell it out to someone over the phone and ask them to type it',
          'Check it does not read as other words when written without spaces',
          'Buy the common misspellings if they are cheap, and point them at the real one',
          'Register it in the campaign’s name, with an email address the campaign will keep',
          'Turn on automatic renewal, so it cannot lapse in the middle of the race',
        ],
      },
      {
        heading: 'After the election',
        paragraphs: [
          'Keep paying for it. A lapsed campaign domain is often bought by someone else, who can then put anything at the address your mailers printed. If the campaign is over, keep the site up as a record or point the address at the candidate’s next project.',
        ],
      },
      {
        heading: 'With CampaignSites',
        paragraphs: [
          'Every site gets a free address on our domain from the start, so you can build before you choose. On the Growth plan you connect your own domain, and it becomes the site’s main address.',
        ],
      },
    ],
    races: ['sheriff', 'congress', 'ballot-measure'],
    updated: '2026-12-09',
    author: null,
    reviewedBy: null,
  },
  {
    slug: 'campaign-launch-checklist',
    title: 'Campaign launch checklist: going live online',
    description:
      'A checklist for launching a campaign online: what to do the week your website goes live so voters, reporters and search engines can find it.',
    heading: 'Launching your campaign online',
    intro:
      'A website nobody can find does little. The week it goes live is when to tell search engines, voter guides and your own supporters where it is.',
    sections: [
      {
        heading: 'The day it goes live',
        paragraphs: [],
        list: [
          'Put the address in the bio of every social profile the campaign has',
          'Add each social profile to the site’s footer, so the links run both ways',
          'Send it to your supporters by email, with one thing you want them to do',
          'Give it to anyone who prints materials, so it goes on the next run',
        ],
      },
      {
        heading: 'For search engines',
        paragraphs: [
          'Verify the site with Google Search Console and Bing Webmaster Tools. They show which searches find the site, warn you about problems, and let you ask for a page to be looked at again after you change it.',
          'When a search for the candidate shows a knowledge panel beside the results, claim it, so you can suggest corrections and point it at the site.',
        ],
      },
      {
        heading: 'For voters and reporters',
        paragraphs: ['These are where people look candidates up, and each takes a few minutes.'],
        list: [
          'Fill in Ballotpedia’s candidate survey, with the website address',
          'Answer the League of Women Voters’ Vote411 questionnaire',
          'Ask your county or state election office whether it lists candidate websites, and send yours',
          'Ask local reporters covering the race to include the address',
        ],
      },
      {
        heading: 'In the weeks after',
        paragraphs: [
          'Ask endorsers to link to the site when they announce their support, and local organizations when they list candidates. A few links from sources near the district help a site be found more than many from elsewhere.',
          'Keep the events and voting pages current. A page that still lists last month’s events tells a visitor nobody is minding the site.',
        ],
      },
      {
        heading: 'With CampaignSites',
        paragraphs: [
          'When your site goes live for the first time, we email you a link to a launch checklist in your dashboard with these steps.',
        ],
      },
    ],
    races: ['mayor', 'city-council', 'party'],
    updated: '2026-12-09',
    author: null,
    reviewedBy: null,
  },
];

export function findGuide(slug: string): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug);
}

/** The guide's author, when it names one that exists. */
export function guideAuthor(guide: Guide): Author | undefined {
  return findAuthor(guide.author);
}

export function isPublished(guide: Guide): boolean {
  return !!guideAuthor(guide) && !!guide.reviewedBy;
}

export const PUBLISHED_GUIDES = GUIDES.filter(isPublished);
