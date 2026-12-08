import type { Card, LayoutFormat, LayoutSection, LiveData, Party, Section, SiteSpecInput } from '@campaignsites/site-spec';
import { SECTION_VARIANTS } from '@campaignsites/site-spec';
import { PARTY_LOOKS } from './theme';

/**
 * SAMPLE CONTENT. A fictional candidate and fictional organizations, used by
 * the gallery, tests and template previews. Copy is party-neutral so every
 * variant can be shown in every party look.
 */

const ph = (name: string, alt = '', kind?: 'portrait' | 'cutout' | 'landscape' | 'square' | 'logo') => ({
  src: `placeholder:${name}`,
  alt,
  ...(kind ? { kind } : {}),
});

export const SAMPLE = {
  candidate: 'Jordan Avery',
  office: 'State Senate, District 14',
  site: 'Avery for Senate',
  electionDate: '2028-11-07',
  today: '2028-09-14',
};

const ORGS = [
  'Harbor County Teachers Association',
  'Riverside Firefighters Local 12',
  'Small Business Alliance of Harbor County',
  'Harbor Nurses Union',
  'Valley Growers Coalition',
  'Main Street Merchants Guild',
  'Retired Educators Network',
  'Lakeshore Water Stewards',
  'Veterans for Harbor County',
  'Young Voters of Harbor County',
  'Building Trades Council of the Valley',
  'Harbor County Library Friends',
];

const CONSENT_EMAIL = 'By signing up you agree to receive emails from Avery for Senate. Unsubscribe anytime.';
const CONSENT_SMS =
  'By providing your mobile number you consent to receive recurring automated text messages from Avery for Senate. Msg & data rates may apply. Reply STOP to opt out, HELP for help.';

const ISSUE_ITEMS = [
  { title: 'Roads and bridges', icon: 'transit', summary: 'Fix the 40 bridges rated poor before adding a single new interchange, and publish the repair list online.', points: ['Repair-first budget rule', 'Public project tracker', 'Local contractors first'] },
  { title: 'Public schools', icon: 'school', summary: 'Smaller class sizes in grades K–3 and a pay floor that keeps good teachers in our district.', points: ['Class-size cap of 20 in K–3', 'Teacher pay floor', 'Trade programs in every high school'] },
  { title: 'Small business', icon: 'small-business', summary: 'Cut the paperwork for businesses under 25 employees and make permits take weeks, not months.', points: ['30-day permit guarantee', 'One-stop licensing portal'] },
  { title: 'Clean water', icon: 'water', summary: 'Replace every lead service line in the district within six years, starting with schools and day cares.', points: ['Lead line replacement', 'Annual water report card'] },
  { title: 'Health care costs', icon: 'health', summary: 'Cap insulin at $35 a month and require hospitals to post real prices before you walk in.', points: ['$35 insulin cap', 'Price transparency'] },
  { title: 'Public safety', icon: 'safety', summary: 'Fully staff 911 dispatch and fund mental-health responders so officers can focus on crime.' },
  { title: 'Seniors', icon: 'seniors', summary: 'Freeze property taxes for homeowners over 70 on fixed incomes.' },
  { title: 'Broadband', icon: 'broadband', summary: 'Bring high-speed internet to the last 12,000 homes without it, county by county.' },
  { title: 'Family farms', icon: 'farm', summary: 'Protect farmland from speculation and expand the young-farmer loan program.' },
] as const;

const EVENTS = [
  { title: 'Kickoff rally at the riverfront', kind: 'rally', start: '2028-09-21T18:30:00-05:00', venue: 'Riverfront Park Pavilion', city: 'Harbor City', pin: { x: 0.42, y: 0.58 } },
  { title: 'Town hall on school funding', kind: 'townhall', start: '2028-09-24T19:00:00-05:00', venue: 'Lincoln High Auditorium', city: 'Millbrook', pin: { x: 0.28, y: 0.34 } },
  { title: 'Saturday neighborhood canvass', kind: 'canvass', start: '2028-09-27T10:00:00-05:00', venue: 'Campaign HQ, 210 Main St', city: 'Harbor City', pin: { x: 0.55, y: 0.46 } },
  { title: 'Pancake breakfast fundraiser', kind: 'fundraiser', start: '2028-09-28T08:00:00-05:00', venue: 'VFW Post 1189', city: 'East Point', pin: { x: 0.74, y: 0.62 } },
  { title: 'Candidate forum', kind: 'debate', start: '2028-09-30T18:00:00-05:00', venue: 'Harbor County Library', city: 'Harbor City', pin: { x: 0.5, y: 0.7 } },
  { title: 'Coffee with Jordan', kind: 'meetup', start: '2028-09-17T08:30:00-05:00', venue: 'Bluebird Diner', city: 'Pine Ridge', pin: { x: 0.2, y: 0.72 } },
] as const;

const QUOTES = [
  { quote: 'Jordan answered every question at our town hall, even the hard ones, and then called me the next week to follow up.', name: 'Denise R.', detail: 'Retired nurse, Millbrook' },
  { quote: 'My shop waited eight months for a permit. Jordan is the first candidate who asked how to fix it.', name: 'Marcus T.', detail: 'Owner, Bluebird Diner' },
  { quote: 'We need someone who shows up. Jordan has been at every school board meeting this year.', name: 'Priya S.', detail: 'Parent and PTA treasurer' },
  { quote: 'Our road was washed out for two seasons. Jordan got the county out here in a week.', name: 'Earl W.', detail: 'Farmer, Pine Ridge' },
  { quote: 'Straight answers, no talking points. That is rare.', name: 'Lena K.', detail: 'Teacher, East Point' },
  { quote: 'I have voted for both parties. I am voting for Jordan.', name: 'Sam O.', detail: 'Veteran, Harbor City' },
];

export function sampleSections(party: Party): Record<string, Section> {
  const donateUrl = donateUrlFor(party);
  const hero = (variant: Section['variant'], extra: Record<string, unknown> = {}) =>
    ({
      type: 'hero',
      variant,
      content: {
        eyebrow: 'Jordan Avery for State Senate',
        headline: 'Fix what’s broken. Build what’s next.',
        subhead: 'A former county engineer running to bring straight answers and real repairs to District 14.',
        primaryCta: { label: 'Chip in $25', target: 'donate' },
        secondaryCta: { label: 'Volunteer', target: 'volunteer' },
        ...extra,
      },
    }) as Section;

  const s: Record<string, Section> = {
    'hero.statement': { ...hero('statement'), style: { align: 'start' } } as Section,
    'hero.splitPortrait': hero('splitPortrait', { media: ph('portrait', 'Jordan Avery', 'portrait'), headline: 'Straight answers for District 14.' }),
    'hero.fullBleed': hero('fullBleed', { media: ph('rally', 'Supporters at a rally', 'landscape'), headline: 'This is our district. Let’s fix it.' }),
    'hero.collage': hero('collage', {
      headline: 'Built by neighbors, for neighbors.',
      gallery: [ph('rally', 'Rally'), ph('mainstreet', 'Main Street'), ph('meeting', 'Town hall'), ph('neighborhood', 'Neighborhood'), ph('portrait', 'Jordan Avery')],
    }),
    'hero.poster': hero('poster', { media: ph('rally', 'Supporters at a rally', 'landscape'), headline: 'Fix it first.', emphasis: 'first', subhead: 'Forty bridges are rated poor in District 14. Jordan Avery has a costed plan to repair every one before building anything new.' }),
    'hero.editorial': hero('editorial', { media: ph('portrait', 'Jordan Avery', 'portrait'), headline: 'The engineer who wants the budget fixed.', emphasis: 'budget', dateline: 'State Senate · District 14 · Election Day, November 7' }),
    'hero.countdown': hero('countdown', { headline: 'Every day counts now.', countdownTo: SAMPLE.electionDate, countdownLabel: 'until Election Day', primaryCta: { label: 'Make a plan to vote', target: 'page', href: '/vote' } }),

    'bio.longform': {
      type: 'bio',
      variant: 'longform',
      content: {
        heading: 'Meet Jordan',
        lede: 'Jordan Avery spent fifteen years keeping Harbor County’s roads, bridges and water lines running. Now Jordan wants to fix the state budget that keeps leaving them broken.',
        paragraphs: [
          'Jordan grew up in Pine Ridge, the oldest of four, and paid for an engineering degree by working nights at the county garage. After graduating, Jordan came home and joined the county roads department as a field engineer.',
          'Over fifteen years Jordan rebuilt the county’s bridge inspection program, cut repair backlogs by a third, and learned exactly where state money goes missing between the capital and the culvert.',
          'Jordan and their partner, Sam, live in Harbor City with two kids and a very loud beagle. Jordan coaches middle-school robotics and still drives the same pickup from 2011.',
        ],
        pullQuote: 'I’ve spent my career fixing things. I’m running because the state keeps breaking them faster.',
        signature: 'Jordan Avery',
      },
    },
    'bio.timeline': {
      type: 'bio',
      variant: 'timeline',
      content: {
        heading: 'A record of showing up',
        lede: 'From the county garage to the county engineer’s office.',
        paragraphs: ['Jordan has spent a career on the problems most politicians only talk about.'],
        media: ph('mainstreet', 'Harbor City Main Street', 'landscape'),
        milestones: [
          { year: '2006', title: 'Night shift, county garage', body: 'Paid for school maintaining snowplows.' },
          { year: '2011', title: 'Field engineer, Harbor County', body: 'Inspected 300 bridges in the first two years.' },
          { year: '2017', title: 'Led the bridge repair program', body: 'Cut the repair backlog by 34%.' },
          { year: '2022', title: 'County engineer', body: 'Replaced 1,800 lead service lines.' },
          { year: '2028', title: 'Running for State Senate', body: 'To fix the budget that keeps breaking things.' },
        ],
      },
    },
    'bio.photoLed': {
      type: 'bio',
      variant: 'photoLed',
      content: {
        heading: 'An engineer, not a politician',
        lede: 'Jordan has never run for office before. That’s the point.',
        paragraphs: ['Fifteen years fixing roads, bridges and water lines taught Jordan one thing: problems get solved by people who show up, measure twice and tell you the truth about what it costs.'],
        pullQuote: 'Measure twice. Tell the truth. Then fix it.',
        media: ph('portrait', 'Jordan Avery on Main Street', 'portrait'),
        signature: 'Jordan',
      },
    },

    ...Object.fromEntries(
      (['cardGrid', 'iconList', 'accordion', 'detail'] as const).map((v) => {
        const count = v === 'detail' ? 3 : v === 'cardGrid' ? 6 : v === 'iconList' ? 6 : 5;
        return [
          `issues.${v}`,
          {
            type: 'issues',
            variant: v,
            content: {
              heading: v === 'detail' ? 'The plan, in detail' : 'Where Jordan stands',
              intro: 'Specific, costed plans. No slogans.',
              media: v === 'iconList' ? ph('neighborhood', 'Houses in Harbor City') : undefined,
              items: ISSUE_ITEMS.slice(0, count).map((it) => ({
                ...it,
                points: 'points' in it ? [...it.points] : undefined,
                body: v === 'detail' || v === 'accordion' ? 'Every dollar in this plan comes from the existing transportation and infrastructure funds; Jordan’s office will publish a line-by-line accounting each quarter so anyone can check the work.' : undefined,
                href: v === 'cardGrid' ? '/issues' : undefined,
              })),
            },
          } as Section,
        ];
      })
    ),

    'donate.band': { type: 'donate', variant: 'band', content: { heading: 'People-powered. No corporate PAC money.', body: 'The average contribution to this campaign is $31. Add yours.', ctaLabel: 'Donate now', note: 'Contributions are not tax deductible.', donateUrl } },
    'donate.amountLadder': { type: 'donate', variant: 'amountLadder', content: { heading: 'Chip in before the September deadline', body: 'Every gift goes to field organizers and mail, not consultants.', amounts: [10, 25, 50, 100, 250], ctaLabel: 'Donate', note: 'You will finish on our secure processor. Contributions are not tax deductible.', donateUrl } },
    'donate.split': { type: 'donate', variant: 'split', content: { heading: 'Help us reach every door', body: '$25 prints 100 door hangers. $100 funds a weekend of canvassing.', amounts: [25, 50, 100], ctaLabel: 'Give now', media: ph('neighborhood', 'Neighborhood street'), donateUrl } },

    ...Object.fromEntries(
      (['inline', 'split', 'card'] as const).map((v) => [
        `signup.${v}`,
        {
          type: 'signup',
          variant: v,
          content: {
            heading: v === 'inline' ? 'Get campaign updates' : 'Join the team',
            body: v === 'inline' ? 'News and events, about twice a month.' : 'Knock doors, make calls, host a coffee. We will train you.',
            formKind: v === 'inline' ? 'updates' : 'volunteer',
            interests: v === 'inline' ? undefined : ['Knock doors', 'Make calls', 'Host an event', 'Yard sign', 'Data entry'],
            submitLabel: v === 'inline' ? 'Sign up' : 'I’m in',
            consent: { email: CONSENT_EMAIL, sms: v === 'inline' ? undefined : CONSENT_SMS },
            media: v === 'split' ? ph('meeting', 'Volunteers at a training', 'portrait') : undefined,
          },
        } as Section,
      ])
    ),

    'endorsements.logoWall': { type: 'endorsements', variant: 'logoWall', content: { heading: 'Endorsed by people who do the work', items: ORGS.slice(0, 10).map((name) => ({ kind: 'organization' as const, name })) } },
    'endorsements.quoteCarousel': {
      type: 'endorsements',
      variant: 'quoteCarousel',
      content: {
        heading: 'What they’re saying',
        items: [
          { kind: 'organization', name: ORGS[0], quote: 'Jordan has been in our classrooms, at our board meetings and on our side. We are proud to endorse.' },
          { kind: 'organization', name: ORGS[1], quote: 'When the bridge on Route 9 failed, Jordan was there at 3 a.m. with our crews. That is who we want in the Senate.' },
          { kind: 'person', name: 'Mayor Ana Delgado', role: 'Mayor of Millbrook (sample)', quote: 'Jordan knows how local government actually works, and how to make it work better.' },
        ],
      },
    },
    'endorsements.featured': {
      type: 'endorsements',
      variant: 'featured',
      content: {
        heading: 'Endorsements',
        items: [
          { kind: 'person', name: 'Ruth Calloway', role: 'Former Harbor County Executive (sample)', quote: 'I have worked with a lot of engineers and a lot of politicians. Jordan is the rare person who would be great at both.', media: ph('portrait', 'Ruth Calloway', 'portrait') },
          { kind: 'organization', name: ORGS[3], quote: 'Jordan will fight for safe staffing.' },
          { kind: 'organization', name: ORGS[4], quote: 'A real plan for rural roads.' },
        ],
      },
    },

    'votingInfo.checklist': {
      type: 'votingInfo',
      variant: 'checklist',
      content: {
        heading: 'Make your plan to vote',
        intro: 'Three steps. Five minutes.',
        dates: [
          { label: 'Register by', date: '2028-10-16' },
          { label: 'Early voting starts', date: '2028-10-17' },
          { label: 'Election Day', date: '2028-11-07' },
        ],
        steps: [
          { title: 'Check your registration', body: 'Confirm your address is current. It takes a minute.', href: 'https://vote.gov/' },
          { title: 'Choose how you will vote', body: 'Early, by mail or on Election Day.' },
          { title: 'Find your polling place', body: 'Polling places sometimes change. Look yours up before you go.', href: 'https://vote.gov/' },
        ],
        officialLinks: [{ label: 'Vote.gov', href: 'https://vote.gov/' }, { label: 'Election Assistance Commission', href: 'https://www.eac.gov/' }],
      },
    },
    'votingInfo.keyDates': {
      type: 'votingInfo',
      variant: 'keyDates',
      content: {
        heading: 'Key dates',
        dates: [
          { label: 'Mail ballot request deadline', date: '2028-10-10', note: 'Your request must be received, not postmarked.' },
          { label: 'Voter registration deadline', date: '2028-10-16' },
          { label: 'Early voting begins', date: '2028-10-17', note: 'Weekdays 8–6 at the county clerk.' },
          { label: 'Election Day', date: '2028-11-07', note: 'Polls open 7 a.m. to 8 p.m.' },
        ],
        officialLinks: [{ label: 'Check your registration', href: 'https://vote.gov/' }],
      },
    },

    'contact.simple': { type: 'contact', variant: 'simple', content: { heading: 'Get in touch', body: 'Questions, ideas or a road that needs fixing? We read everything.', email: 'hello@example.org', phone: '(555) 014-2028', address: ['210 Main St', 'Harbor City'], socials: socials() } },
    'contact.split': { type: 'contact', variant: 'split', content: { heading: 'Visit the campaign office', body: 'Stop by for a yard sign, a coffee or a canvass packet.', email: 'hello@example.org', phone: '(555) 014-2028', address: ['210 Main St, Suite 2', 'Harbor City'], hours: 'Mon–Sat, 9 a.m. – 7 p.m.', media: ph('mainstreet', 'Campaign office on Main Street'), socials: socials() } },

    'faq.accordion': { type: 'faq', variant: 'accordion', content: { heading: 'Questions, answered', items: faqItems() } },
    'faq.twoColumn': { type: 'faq', variant: 'twoColumn', content: { heading: 'Frequently asked', items: faqItems().map((f) => ({ ...f, a: f.a.slice(0, 340) })) } },

    'stats.counters': { type: 'stats', variant: 'counters', content: { heading: 'A campaign built by neighbors', items: [{ value: '4,812', label: 'Individual donors', note: '92% from inside the district' }, { value: '31,040', label: 'Doors knocked', note: 'Since June' }, { value: '$31', label: 'Average gift', note: 'No corporate PAC money' }] } },
    'stats.cards': { type: 'stats', variant: 'cards', content: { heading: 'By the numbers', intro: 'What fifteen years in county engineering adds up to.', items: [{ value: '34%', label: 'Bridge backlog cut', note: '2017–2022' }, { value: '1,800', label: 'Lead lines replaced' }, { value: '300+', label: 'Bridges inspected' }] } },

    'news.cardList': { type: 'news', variant: 'cardList', content: { heading: 'In the news', items: newsItems().slice(0, 3) } },
    'news.featured': { type: 'news', variant: 'featured', content: { heading: 'Latest', items: newsItems().slice(0, 4) } },
    'news.pressKit': {
      type: 'news',
      variant: 'pressKit',
      content: {
        heading: 'Press',
        items: newsItems().slice(0, 4),
        pressKit: [
          { label: 'Official headshot', href: '/press/headshot.jpg', fileType: 'JPG' },
          { label: 'Candidate biography', href: '/press/bio.pdf', fileType: 'PDF' },
          { label: 'Logo package', href: '/press/logos.zip', fileType: 'ZIP' },
        ],
        pressContact: 'press@example.org',
      },
    },

    'video.featured': { type: 'video', variant: 'featured', content: { heading: 'Why I’m running', caption: 'Two minutes on the bridge that started it all.', items: [{ title: 'Why I’m running', provider: 'youtube', videoId: 'sample00001', poster: ph('hills', 'Route 9 bridge at dawn'), duration: '2:04' }] } },
    'video.gallery': {
      type: 'video',
      variant: 'gallery',
      content: {
        heading: 'Watch',
        items: [
          { title: 'Why I’m running', provider: 'youtube', videoId: 'sample00001', poster: ph('hills', ''), duration: '2:04' },
          { title: 'Town hall highlights', provider: 'youtube', videoId: 'sample00002', poster: ph('meeting', ''), duration: '4:31' },
          { title: 'On Main Street', provider: 'vimeo', videoId: 'sample00003', poster: ph('mainstreet', ''), duration: '1:12' },
        ],
      },
    },

    'events.list': { type: 'events', variant: 'list', content: { heading: 'Upcoming events', intro: 'Come say hello. Bring a neighbor.', items: EVENTS.slice(0, 4).map((e) => ({ ...e, href: '/events' })) } },
    'events.calendar': { type: 'events', variant: 'calendar', content: { heading: 'September on the trail', items: [...EVENTS].sort((a, b) => a.start.localeCompare(b.start)).map((e) => ({ ...e })) } },
    'events.map': { type: 'events', variant: 'map', content: { heading: 'Across the district', intro: 'Events in every corner of District 14.', map: ph('map', 'Map of District 14'), items: EVENTS.slice(0, 5).map((e) => ({ ...e })) } },

    'testimonials.quoteGrid': { type: 'testimonials', variant: 'quoteGrid', content: { heading: 'Neighbors for Jordan', items: QUOTES.map((q) => ({ ...q, verified: true as const })) } },
    'testimonials.storyCards': {
      type: 'testimonials',
      variant: 'storyCards',
      content: {
        heading: 'Their stories',
        items: QUOTES.slice(0, 3).map((q, i) => ({ ...q, verified: true as const, media: ph(['meeting', 'mainstreet', 'hills'][i], '') })),
      },
    },

    'donationGoal.bar': { type: 'donationGoal', variant: 'bar', content: { heading: 'September goal: $150,000', body: 'Every dollar raised this month goes to field organizers.', goal: 150000, since: '2028-09-01', deadline: '2028-09-30', ctaLabel: 'Help us get there', donateUrl } },
    'donationGoal.thermometer': { type: 'donationGoal', variant: 'thermometer', content: { heading: 'Can we hit 5,000 donors?', body: 'We are close. Be one of the last 600.', goal: 5000, since: '2028-01-01', deadline: '2028-09-30', ctaLabel: 'Become a donor', donateUrl } },

    'merch.tiles': {
      type: 'merch',
      variant: 'tiles',
      content: {
        heading: 'Rep the campaign',
        note: 'Every purchase is a contribution and is subject to contribution limits.',
        items: [
          { name: 'Campaign tee', price: '$25', media: ph('shirt', 'T-shirt'), href: '/store/tee' },
          { name: 'Ball cap', price: '$22', media: ph('cap', 'Cap'), href: '/store/cap' },
          { name: 'Yard sign', price: '$10', media: ph('sign', 'Yard sign'), href: '/store/sign' },
          { name: 'Coffee mug', price: '$18', media: ph('mug', 'Mug'), href: '/store/mug' },
        ],
      },
    },

    'supporterWall.grid': {
      type: 'supporterWall',
      variant: 'grid',
      content: {
        heading: 'Why we’re voting for Jordan',
        intro: 'Neighbors from across the district, in their own words.',
        emptyText: 'Be the first to say why you’re in.',
        formHeading: 'Add your voice',
        submitLabel: 'Send my message',
      },
    },
    'supporterWall.featured': {
      type: 'supporterWall',
      variant: 'featured',
      content: {
        heading: 'Notes from the district',
        intro: 'Every message is read by a person before it goes up.',
        formHeading: 'Tell us why you’re in',
        submitLabel: 'Send',
      },
    },

    // ---- PW-220: the engagement pack -----------------------------------------
    'petition.progress': {
      type: 'petition',
      variant: 'progress',
      content: {
        heading: 'Fully fund District 14’s schools',
        body: 'Our schools are short 140 teachers. Sign to tell the legislature to keep its promise and fund the formula in full this session.',
        goal: 5000,
        submitLabel: 'Add my name',
      },
    },
    'pledge.banner': {
      type: 'pledge',
      variant: 'banner',
      content: {
        heading: 'Make it official',
        body: 'People who commit to vote are far more likely to follow through. Take thirty seconds.',
        pledgeText: 'I pledge to vote on November 7, and to bring one friend with me.',
        submitLabel: 'I’m in',
      },
    },
    'yardSign.split': {
      type: 'yardSign',
      variant: 'split',
      content: {
        heading: 'Put a sign in your yard',
        body: 'Signs start conversations. We’ll bring one to your door, free.',
        deliveryNote: 'Volunteers deliver within a week, anywhere in the district.',
        media: ph('sign', 'A campaign yard sign on a front lawn'),
        submitLabel: 'Request a sign',
      },
    },
    'rideToPolls.match': {
      type: 'rideToPolls',
      variant: 'match',
      content: {
        heading: 'Nobody misses their vote for want of a ride',
        body: 'Need a ride to your polling place, or have a car and a free afternoon? Tell us and a volunteer coordinator will match you.',
        submitLabel: 'Count me in',
      },
    },
    'issuePoll.ballot': {
      type: 'issuePoll',
      variant: 'ballot',
      content: {
        heading: 'Quick poll',
        question: 'What should Jordan tackle first in Albany?',
        options: [{ label: 'Property taxes' }, { label: 'School funding' }, { label: 'Fixing our roads' }, { label: 'Child care costs' }],
        submitLabel: 'Cast my vote',
        note: 'One vote per visitor. Not a scientific survey.',
      },
    },
    'neighborhoodConcerns.tally': {
      type: 'neighborhoodConcerns',
      variant: 'tally',
      content: {
        heading: 'What’s happening on your street?',
        intro: 'Tell us what needs fixing. Only the campaign reads what you write; we show the count by topic, never your words.',
        topics: ['Roads and potholes', 'Schools', 'Housing costs', 'Public safety', 'Parks'],
        submitLabel: 'Send to the campaign',
      },
    },
    'askCandidate.qa': {
      type: 'askCandidate',
      variant: 'qa',
      content: {
        heading: 'Ask Jordan anything',
        intro: 'Real questions from neighbors, answered by Jordan.',
        emptyText: 'Answers to your questions will appear here.',
        formHeading: 'Your question',
        submitLabel: 'Send my question',
      },
    },
    'storyShare.cards': {
      type: 'storyShare',
      variant: 'cards',
      content: {
        heading: 'Stories from the district',
        intro: 'What’s at stake, told by the people living it.',
        topics: ['Health care', 'Schools', 'Jobs', 'Housing'],
        formHeading: 'Share your story',
        submitLabel: 'Send my story',
      },
    },
    'communityEndorsers.roll': {
      type: 'communityEndorsers',
      variant: 'roll',
      content: {
        heading: 'Neighbors for Jordan',
        intro: 'Teachers, nurses, small business owners and retirees, all in.',
        formHeading: 'Add your name',
        submitLabel: 'Sign on',
      },
    },
    'eventRsvp.ticket': {
      type: 'eventRsvp',
      variant: 'ticket',
      content: {
        key: 'kickoff',
        title: 'Fall kickoff rally',
        start: '2028-09-27T17:30:00-04:00',
        end: '2028-09-27T19:30:00-04:00',
        venue: 'Harbor Point Green',
        address: '1 Water St, Harbor City',
        description: 'Music, food trucks and a short speech from Jordan. Bring the family; the playground is right there.',
        capacity: 400,
        submitLabel: 'RSVP',
      },
    },
    'volunteerShifts.schedule': {
      type: 'volunteerShifts',
      variant: 'schedule',
      content: {
        heading: 'Pick a shift',
        intro: 'Two hours makes a difference. New shifts every week.',
        submitLabel: 'Sign me up',
      },
    },
    'hostEvent.steps': {
      type: 'hostEvent',
      variant: 'steps',
      content: {
        heading: 'Host a house party',
        body: 'The best conversations happen in living rooms. We’ll help with everything else.',
        steps: [
          { title: 'Pick a date', body: 'Any evening or weekend afternoon. Ten guests or forty.' },
          { title: 'We send a kit', body: 'Sign-in sheets, talking points, buttons and a yard sign.' },
          { title: 'Jordan calls in', body: 'A live video drop-in or, when the calendar allows, a visit.' },
        ],
        submitLabel: 'I want to host',
      },
    },
    'pressRequest.desk': {
      type: 'pressRequest',
      variant: 'desk',
      content: {
        heading: 'Press desk',
        body: 'Interview requests, comment and photos. We answer same day on weekdays.',
        pressEmail: 'press@example.org',
        pressKitHref: '/press',
        submitLabel: 'Send request',
      },
    },
    'liveUpdates.timeline': {
      type: 'liveUpdates',
      variant: 'timeline',
      content: { heading: 'From the trail', intro: 'Short updates from the campaign, as they happen.' },
    },
    'candidateToday.itinerary': {
      type: 'candidateToday',
      variant: 'itinerary',
      content: { heading: 'Where’s Jordan today?', intro: 'Public stops. Come say hello.' },
    },
    'factCheck.cards': {
      type: 'factCheck',
      variant: 'cards',
      content: { heading: 'Get the facts', intro: 'What’s being said about Jordan, and what’s true.' },
    },
  };
  for (const key of Object.keys(s)) {
    const c = (s[key] as { content: Record<string, unknown> }).content;
    for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
  }
  return s;
}

function socials() {
  return [
    { network: 'facebook' as const, href: 'https://example.org/facebook' },
    { network: 'instagram' as const, href: 'https://example.org/instagram' },
    { network: 'x' as const, href: 'https://example.org/x' },
    { network: 'youtube' as const, href: 'https://example.org/youtube' },
  ];
}

function faqItems() {
  return [
    { q: 'Is Jordan taking corporate PAC money?', a: 'No. The campaign does not accept contributions from corporate political action committees. Every contribution is reported publicly.' },
    { q: 'How do I get a yard sign?', a: 'Stop by the campaign office at 210 Main St, or sign up to volunteer and we will drop one off.' },
    { q: 'Where is Jordan on taxes?', a: 'Jordan will not support a budget that raises property taxes on homeowners and will push to freeze them for seniors on fixed incomes.' },
    { q: 'Can I host a coffee or house party?', a: 'Yes, please. Sign up as a volunteer and pick “Host an event”. We will send a host kit with everything you need.' },
    { q: 'How do I check my voter registration?', a: 'Use the official lookup at vote.gov. It takes about a minute.' },
  ];
}

function newsItems() {
  return [
    { title: 'Engineer turned candidate says the state budget is “structurally unsound”', outlet: 'Harbor Gazette', date: '2028-09-10', excerpt: 'Avery, who ran the county’s bridge program, laid out a repair-first plan at a packed town hall.', href: '/news/structurally-unsound', media: ph('meeting', '') },
    { title: 'Avery campaign passes 4,000 individual donors', outlet: 'Valley Public Radio', date: '2028-09-03', excerpt: 'Nine in ten contributions came from inside the district.', href: '/news/4000-donors', media: ph('rally', '') },
    { title: 'Candidate forum draws record crowd in Millbrook', outlet: 'Millbrook Weekly', date: '2028-08-28', excerpt: 'Questions focused on school funding and the Route 9 bridge.', href: '/news/forum', media: ph('dome', '') },
    { title: 'Op-ed: Fix the bridges first', outlet: 'Harbor Gazette', date: '2028-08-14', href: '/news/fix-bridges-first', media: ph('hills', '') },
  ];
}

export function donateUrlFor(party: Party) {
  if (party === 'REPUBLICAN') return 'https://secure.winred.com/sample-campaign/donate';
  if (party === 'DEMOCRAT' || party === 'GREEN') return 'https://secure.actblue.com/donate/sample-campaign';
  return 'https://secure.anedot.com/sample-campaign/donate';
}

// ---- Layouts -----------------------------------------------------------------

const c = {
  stat: (value: string, label: string, note?: string): Card => ({ kind: 'stat', value, label, ...(note ? { note } : {}) }),
  quote: (i: number, media = false): Card => ({ kind: 'quote', quote: QUOTES[i].quote, name: QUOTES[i].name, detail: QUOTES[i].detail, ...(media ? { media: ph('portrait', '', 'portrait') } : {}) }),
  issue: (i: number): Card => ({ kind: 'issue', title: ISSUE_ITEMS[i].title, summary: ISSUE_ITEMS[i].summary, icon: ISSUE_ITEMS[i].icon }),
  event: (i: number): Card => ({ kind: 'event', title: EVENTS[i].title, start: EVENTS[i].start, venue: EVENTS[i].venue, city: EVENTS[i].city, href: '/events' }),
  cta: (heading: string, label: string, target: 'donate' | 'volunteer', body?: string): Card => ({ kind: 'cta', heading, ...(body ? { body } : {}), cta: { label, target } }),
  media: (name: string, caption?: string): Card => ({ kind: 'media', media: ph(name, caption ?? ''), ...(caption ? { caption } : {}) }),
  news: (i: number): Card => {
    const n = newsItems()[i];
    return { kind: 'news', title: n.title, outlet: n.outlet, date: n.date, href: n.href, media: n.media };
  },
  endorsement: (i: number): Card => ({ kind: 'endorsement', name: ORGS[i], role: 'Endorsed August 2028' }),
  countdown: (): Card => ({ kind: 'countdown', label: 'until Election Day', date: SAMPLE.electionDate }),
  text: (eyebrow: string, heading: string, body?: string): Card => ({ kind: 'text', eyebrow, heading, ...(body ? { body } : {}) }),
  signup: (): Card => ({ kind: 'signup', heading: 'Get updates', body: 'About twice a month.', submitLabel: 'Sign up', consent: CONSENT_EMAIL }),
};

export function sampleLayouts(): Record<LayoutFormat, LayoutSection> {
  const L = (variant: LayoutFormat, content: LayoutSection['content'], style?: LayoutSection['style']): LayoutSection => ({
    type: 'layout',
    variant,
    content,
    ...(style ? { style } : {}),
  });
  return {
    stack: L('stack', { eyebrow: 'This week', heading: 'Three ways to help right now', cards: [c.cta('Knock doors Saturday', 'Sign up for a shift', 'volunteer', 'Training at 9:30, doors at 10. Lunch provided.'), c.event(2), c.cta('Chip in before Sept. 30', 'Donate', 'donate', 'Our biggest deadline of the fall.')] }),
    split: L('split', { heading: 'Two plans that pay for themselves', cards: [c.issue(0), c.issue(3)] }),
    grid: L('grid', { heading: 'The platform', intro: 'Nine plans. Each one costed.', columns: 3, cards: [0, 1, 2, 3, 4, 5].map(c.issue) }),
    sidebar: L('sidebar', { heading: 'Why we’ll win', asideSide: 'start', cards: [c.countdown(), c.stat('4,812', 'Individual donors', '92% from the district'), c.stat('31,040', 'Doors knocked'), c.quote(5), c.endorsement(0)] }),
    rail: L('rail', { heading: 'Neighbors for Jordan', cards: [0, 1, 2, 3, 4].map((i) => c.quote(i)) }),
    zigzag: L('zigzag', { heading: 'The first 100 days', intro: 'What Jordan will file on day one.', cards: [c.text('Day 1', 'File the repair-first budget rule', 'No new interchanges until the 40 poor-rated bridges are fixed.'), c.text('Day 30', 'Launch the public project tracker', 'Every state road dollar in the district, online, updated weekly.'), c.text('Day 60', 'Introduce the 30-day permit guarantee', 'For businesses under 25 employees.'), c.text('Day 100', 'Hold a town hall in every town', 'Twelve towns, twelve weeks. Report back.')] }),
    bento: L('bento', { eyebrow: 'The campaign at a glance', heading: 'Momentum', cards: [c.media('rally', 'Kickoff rally, Riverfront Park'), c.stat('$31', 'Average gift', 'No corporate PAC money'), c.countdown(), c.quote(2), c.cta('Join 600 volunteers', 'Volunteer', 'volunteer'), c.event(0)] }),
    masonry: L('masonry', { heading: 'Scenes from the trail', cards: [c.media('rally', 'Riverfront kickoff'), c.quote(0), c.media('meeting', 'Lincoln High town hall'), c.stat('12', 'Towns visited this month'), c.media('mainstreet', 'Main Street canvass'), c.quote(3), c.media('neighborhood', 'Pine Ridge'), c.news(1)] }),
    editorial: L('editorial', { eyebrow: 'Feature', heading: 'The bridge that started it all', intro: 'How one washed-out crossing on Route 9 turned a county engineer into a candidate.', cards: [c.media('hills', 'Route 9, the morning after the flood'), c.text('Chapter 1', '3 a.m., Route 9', 'The call came in at 2:40. By 3, Jordan was on the riverbank with two road crews and a flashlight.'), c.stat('19', 'Months the bridge stayed closed'), c.quote(3), c.news(0)] }),
    scrolly: L('scrolly', { heading: 'Follow the money', intro: 'Where a state road dollar goes today.', media: ph('dome', 'The state capitol'), cards: [c.text('Step 1', 'It leaves the capital', 'Every road dollar starts in the state transportation fund.'), c.text('Step 2', '41 cents goes to new projects', 'Mostly interchanges near the capital.'), c.text('Step 3', '9 cents reaches District 14 repairs', 'That is why the bridges are failing.'), c.cta('Jordan’s plan flips it', 'Read the plan', 'volunteer', 'Repair first, then build.')] }),
    overlap: L('overlap', { eyebrow: 'Our district', heading: 'Twelve towns. One district.', intro: 'From the riverfront to Pine Ridge.', media: ph('hills', 'Rolling farmland in District 14'), cards: [c.issue(8), c.issue(7), c.issue(3)] }),
    diagonal: L('diagonal', { heading: 'Moving up', intro: 'A campaign that keeps climbing.', cards: [c.stat('1,200', 'Donors in June'), c.stat('3,100', 'Donors in August'), c.stat('4,812', 'Donors today')] }),
    mosaic: L('mosaic', { heading: 'The people behind the campaign', cards: [c.media('rally'), c.quote(1), c.media('mainstreet'), c.stat('600', 'Volunteers'), c.media('meeting'), c.media('neighborhood'), c.cta('Be in the next photo', 'Volunteer', 'volunteer')] }),
    manifesto: L('manifesto', { eyebrow: 'What we stand for', heading: 'Repair what we have before we build what we can’t afford.', cards: [c.issue(0), c.issue(1), c.issue(2)] }),
    ticker: L('ticker', { eyebrow: 'Live', heading: 'Endorsements keep coming', cards: [0, 1, 2, 3, 4, 5, 6].map(c.endorsement) }),
  };
}

/** A complete site spec for one party look: chrome plus a home page using a mix of variants. */
export function sampleSite(party: Party, sections: Array<Section | LayoutSection>, slug = ''): SiteSpecInput {
  const look = PARTY_LOOKS[party];
  return {
    version: 1,
    site: { name: SAMPLE.site, candidateName: SAMPLE.candidate, office: SAMPLE.office, jurisdiction: 'Harbor County', party, electionDate: SAMPLE.electionDate, locale: 'en-US' },
    theme: look.theme,
    chrome: {
      header: {
        variant: 'solid',
        nav: [
          { label: 'Meet Jordan', href: '/about' },
          { label: 'Issues', href: '/issues' },
          { label: 'Events', href: '/events' },
          { label: 'Volunteer', href: '/volunteer' },
        ],
        cta: { label: 'Donate', target: 'donate' },
      },
      announcement: { text: 'Early voting starts October 17. Make your plan.', href: '/vote', tone: 'deep' },
      mobileDonateBar: { enabled: true, label: 'Donate' },
      footer: {
        variant: 'expanded',
        paidForBy: 'Paid for by Avery for Senate (sample)',
        disclaimers: ['Contributions to Avery for Senate are not tax deductible. Sample content for design review.'],
        tagline: 'Straight answers for District 14.',
        links: [
          { label: 'Meet Jordan', href: '/about' },
          { label: 'Issues', href: '/issues' },
          { label: 'Events', href: '/events' },
          { label: 'Volunteer', href: '/volunteer' },
          { label: 'Press', href: '/press' },
          { label: 'Privacy', href: '/privacy' },
        ],
        socials: socials(),
        address: ['Avery for Senate', '210 Main St, Suite 2', 'Harbor City'],
        signup: { heading: 'Stay in the loop', submitLabel: 'Sign up', consent: CONSENT_EMAIL },
      },
    },
    integrations: { donateUrl: donateUrlFor(party), volunteerHref: '/volunteer' },
    pages: [{ slug, title: 'Home', sections }],
  };
}

/** Every content-section variant key, in catalogue order. */
export const SECTION_KEYS = (Object.entries(SECTION_VARIANTS) as Array<[string, readonly string[]]>).flatMap(([t, vs]) => vs.map((v) => `${t}.${v}`));

/**
 * PW-219: what the live feeds return for the sample site, for the gallery and
 * tests. Fictional supporters; the shape is the feed's public projection.
 */
export function sampleLive(): LiveData {
  const at = (day: number) => `2028-09-${String(day).padStart(2, '0')}T15:00:00.000Z`;
  return {
    supporterWall: {
      total: 312,
      messages: [
        { id: 'w1', name: 'Dana R.', town: 'Elm Park', message: 'Jordan showed up when the library was closing and stayed until it didn’t. That’s who I want in Albany.', approvedAt: at(13) },
        { id: 'w2', name: 'Luis M.', town: 'Harbor Point', message: 'Thirty years on the docks. First candidate who asked what our shifts are actually like.', approvedAt: at(12) },
        { id: 'w3', name: 'Priya S.', town: null, message: 'For my kids’ schools.', approvedAt: at(12) },
        { id: 'w4', name: 'Tom and Ellen K.', town: 'North Valley', message: 'We knocked doors for the first time this summer.\nWe’ll do it again in October.', approvedAt: at(11) },
        { id: 'w5', name: 'Marisol G.', town: 'Riverside', message: 'Small business owner. Jordan’s plan on permits would give me back a day a week.', approvedAt: at(10) },
        { id: 'w6', name: 'Ben A.', town: 'Elm Park', message: 'Steady, honest, and listens. Rare these days.', approvedAt: at(9) },
        { id: 'w7', name: 'Grace O.', town: 'Harbor Point', message: 'Nurse, 14 years. Jordan gets it.', approvedAt: at(8) },
      ],
    },
    // PW-414: goal totals by start date, as the processors' webhooks report them.
    donationGoal: {
      status: 'ok',
      asOf: '2028-09-14T09:00:00-05:00',
      totals: { '2028-09-01': { raised: 112480, donors: 1934 }, '2028-01-01': { raised: 4412, donors: 4412 } },
    },
    // PW-220: the engagement pack. Times are written in the district's own offset.
    petition: { counts: { main: 3712 } },
    pledge: { count: 1284 },
    yardSign: { count: 412 },
    rideToPolls: { drivers: 38, riders: 61 },
    issuePoll: { polls: { main: { total: 2140, counts: { o1: 588, o2: 802, o3: 471, o4: 279 } } } },
    neighborhoodConcerns: { total: 486, topics: { 'Roads and potholes': 171, Schools: 122, 'Housing costs': 104, 'Public safety': 52, Parks: 37 } },
    eventRsvp: { events: { kickoff: { going: 268 } } },
    volunteerShifts: {
      shifts: [
        { id: 's1', title: 'Door knocking', start: '2028-09-16T10:00:00-04:00', end: '2028-09-16T12:00:00-04:00', location: 'Elm Park office, 44 Grove Ave', spots: 20, spotsLeft: 7 },
        { id: 's2', title: 'Phone bank', start: '2028-09-16T13:00:00-04:00', end: '2028-09-16T15:00:00-04:00', location: 'Remote, from home', spots: 30, spotsLeft: 18 },
        { id: 's3', title: 'Farmers market table', start: '2028-09-17T08:30:00-04:00', end: '2028-09-17T11:30:00-04:00', location: 'Riverside market', spots: 6, spotsLeft: 0 },
        { id: 's4', title: 'Door knocking', start: '2028-09-17T13:00:00-04:00', end: '2028-09-17T15:00:00-04:00', location: 'Harbor Point, meet at the library', spots: 20, spotsLeft: 12 },
      ],
    },
    askCandidate: {
      items: [
        { id: 'q1', question: 'Would you support a property tax freeze for seniors on fixed incomes?', name: 'Ruth B.', town: 'North Valley', answer: 'Yes. I’ve co-sponsored the circuit-breaker bill, which caps property tax at a share of income for homeowners over 65. It’s paid for by closing the second-home exemption.', answeredAt: at(12) },
        { id: 'q2', question: 'What will you do about the Route 9 bridge?', name: 'Carlos D.', town: 'Riverside', answer: 'Get it into this year’s capital plan. The engineering study is done; what’s missing is the line item, and that’s a fight I’ll take to the budget committee.', answeredAt: at(10) },
        { id: 'q3', question: 'How will you make child care affordable?', name: 'Amira K.', town: null, answer: 'Expand the state subsidy to families up to 85% of median income, and raise pay for providers so centers can stay open.', answeredAt: at(9) },
      ],
    },
    storyShare: {
      items: [
        { id: 'st1', name: 'Keisha W.', town: 'Elm Park', topic: 'Health care', title: 'Two jobs and still no coverage', story: 'I work at the grocery and clean offices at night. Neither job offers insurance. Last winter my daughter’s ear infection cost us a month of rent.', approvedAt: at(13) },
        { id: 'st2', name: 'Frank P.', town: 'Harbor Point', topic: 'Jobs', title: 'The yard closed, the town didn’t', story: 'When the shipyard shut down, half my street lost work. The retraining program got me certified in welding inspection. We need more of that, not less.', approvedAt: at(11) },
        { id: 'st3', name: 'Lena S.', town: 'North Valley', topic: 'Schools', title: '32 kids, one teacher', story: 'My son’s third-grade class has 32 students. His teacher buys supplies with her own money. She is wonderful, and she is exhausted.', approvedAt: at(10) },
      ],
    },
    communityEndorsers: {
      total: 1140,
      items: [
        { id: 'e1', name: 'Maria Lopez', role: 'Teacher, Lincoln Elementary', town: 'Elm Park' },
        { id: 'e2', name: 'Dr. James Chen', role: 'Family physician', town: 'Riverside' },
        { id: 'e3', name: 'Pat O’Neill', role: 'Retired firefighter', town: 'Harbor Point' },
        { id: 'e4', name: 'Aisha Rahman', role: 'Owner, Corner Bakery', town: 'Elm Park' },
        { id: 'e5', name: 'Tom Becker', role: null, town: 'North Valley' },
        { id: 'e6', name: 'Rosa Jimenez', role: 'Home health aide', town: 'Riverside' },
        { id: 'e7', name: 'Sam Whitaker', role: 'Union electrician', town: 'Harbor Point' },
        { id: 'e8', name: 'Linda Park', role: 'PTA president', town: null },
        { id: 'e9', name: 'Derek Mills', role: 'Pastor, Grace Fellowship', town: 'North Valley' },
        { id: 'e10', name: 'Nina Rossi', role: 'Nurse', town: 'Elm Park' },
      ],
    },
    liveUpdates: {
      items: [
        { id: 'u1', title: 'Endorsed by the Harbor City firefighters', body: 'Local 112 voted unanimously to endorse Jordan this morning. Thank you to every member who came out.', href: 'https://example.org/news/firefighters', postedAt: '2028-09-14T11:20:00-04:00' },
        { id: 'u2', title: null, body: '200 volunteers knocked 9,400 doors this weekend. A district record.', href: null, postedAt: '2028-09-13T18:05:00-04:00' },
        { id: 'u3', title: 'Debate set for October 4', body: 'Jordan has accepted the League of Women Voters debate. Details on the events page.', href: null, postedAt: '2028-09-12T09:40:00-04:00' },
      ],
    },
    candidateToday: {
      stops: [
        { id: 't1', start: '2028-09-14T08:00:00-04:00', place: 'Riverside Diner', note: 'Coffee with neighbors' },
        { id: 't2', start: '2028-09-14T11:30:00-04:00', place: 'Lincoln Elementary', note: 'Reading to the second grade' },
        { id: 't3', start: '2028-09-14T15:00:00-04:00', place: 'Harbor Point docks', note: null },
        { id: 't4', start: '2028-09-14T18:30:00-04:00', place: 'Elm Park town hall', note: 'Open Q&A, all welcome' },
      ],
    },
    factCheck: {
      items: [
        { id: 'f1', claim: '“Jordan voted to raise property taxes.”', fact: 'The vote was to cap property tax increases at 2% a year. Jordan voted yes; the cap passed.', source: 'https://example.org/votes/hb-221', postedAt: '2028-09-13T10:00:00-04:00' },
        { id: 'f2', claim: '“Jordan doesn’t live in the district.”', fact: 'Jordan has lived at the same Elm Park address since 2011 and votes there.', source: null, postedAt: '2028-09-11T10:00:00-04:00' },
      ],
    },
  };
}
