/**
 * SEO-23: one page per race at /for/<slug>. Each says what that race's site
 * has to do, which pages to build, which template fits, and which plan.
 *
 * No two pages may share their text: pages that only swap the race name are
 * the doorway pattern search engines penalise (a test compares every
 * sentence). Claims about the product follow marketing-claims.test.ts.
 *
 * `reviewedBy` stays null until someone who has worked that kind of race reads
 * the page. Until then the page is served but noindex and left out of the
 * sitemap, like the disclaimer rules that wait for counsel (compliance-rules.json).
 */

export type PlanName = 'Starter' | 'Growth' | 'Enterprise';

export interface RacePage {
  slug: string;
  /** The race as people say it, in sentence case: "School board". */
  name: string;
  /** Shown with " · CampaignSites" when it fits in 60 characters. */
  title: string;
  /** 120 to 155 characters. */
  description: string;
  heading: string;
  intro: string;
  needs: Array<{ heading: string; text: string }>;
  /** The pages the site starts with, and what each carries. */
  pages: Array<{ name: string; text: string }>;
  template: 'modern-campaign' | 'classic-political' | 'grassroots' | 'issue-focused';
  templateWhy: string;
  plan: PlanName;
  planWhy: string;
  reviewedBy: string | null;
}

export const RACES: RacePage[] = [
  {
    slug: 'school-board',
    name: 'School board',
    title: 'School board campaign website',
    description:
      'A school board campaign website parents can read in two minutes: where you stand, your tie to the schools, forums to attend, and when the election is.',
    heading: 'A school board campaign website for parents with two minutes',
    intro:
      'Most people who look you up are parents checking where you stand before a forum or a vote. Many school board races are nonpartisan and some are held off-cycle, so your site may be the only place a voter learns there is an election at all.',
    needs: [
      {
        heading: 'Positions a parent can find fast',
        text: 'Budgets, safety, curriculum and class sizes are what get asked about. Put each in a short block on the home page, with a longer page for anyone who wants the detail.',
      },
      {
        heading: 'Why you, and your tie to the schools',
        text: 'A parent, a teacher, a graduate: say it in the first screen, with a photo taken at or near a school event.',
      },
      {
        heading: 'The date, and how to vote',
        text: 'An off-cycle date catches people out. A voting page with the date, registration deadline and a link to vote.gov answers that before they have to ask.',
      },
    ],
    pages: [
      { name: 'Home', text: 'Your photo, one line on why you are running, your three priorities and a sign-up form.' },
      { name: 'About', text: 'Your story and your connection to the district, in your own words.' },
      { name: 'Issues', text: 'A paragraph or two on each priority, written for a parent rather than a policy reader.' },
      { name: 'Vote', text: 'The election date and how to register and vote.' },
    ],
    template: 'modern-campaign',
    templateWhy: 'its portrait hero and priorities-first home page suit a candidate most voters have not met.',
    plan: 'Starter',
    planWhy: 'one site on a campaign-sites.com address is usually enough for a school board race, and it can move to your own domain later.',
    reviewedBy: null,
  },
  {
    slug: 'city-council',
    name: 'City council',
    title: 'City council campaign website',
    description:
      'A city council campaign website that works the district: neighborhood priorities, volunteer sign-ups for door-knocking, endorsements and upcoming events.',
    heading: 'A city council campaign website built for the district',
    intro:
      'A council race is won block by block. The site has two jobs: tell neighbors what you will do about the things they see every day, and turn the ones who agree into people who knock doors with you.',
    needs: [
      {
        heading: 'Local, specific priorities',
        text: 'Name the intersection, the park, the bus line. Specific beats general in a district race, and it shows you know the place.',
      },
      {
        heading: 'Volunteer sign-up up front',
        text: 'A short form on the home page for canvassing, phone banks and yard signs, with every sign-up collected in your dashboard.',
      },
      {
        heading: 'Endorsements from neighbors',
        text: 'Block captains, small-business owners and neighborhood associations carry weight a citywide name may not. List them with a line each.',
      },
    ],
    pages: [
      { name: 'Home', text: 'A full-width photo in the district, your priorities and a volunteer form.' },
      { name: 'About', text: 'How long you have lived there and what you have done for it.' },
      { name: 'Volunteer', text: 'Ways to help, with the next canvass and phone bank from your events list.' },
      { name: 'Endorsements', text: 'People and groups backing you, with their own words.' },
    ],
    template: 'grassroots',
    templateWhy: 'it leads with volunteer sign-ups and small-dollar giving, which is how district races are run.',
    plan: 'Starter',
    planWhy: 'a single site with forms and donate buttons covers a council race; choose Growth if you want your own domain.',
    reviewedBy: null,
  },
  {
    slug: 'mayor',
    name: 'Mayor',
    title: 'Mayoral campaign website',
    description:
      'A mayoral campaign website with plans in depth on housing, transit and the budget, press-ready news, endorsements, events and a live fundraising goal.',
    heading: 'A mayoral campaign website with plans people can check',
    intro:
      'A mayor\'s race draws reporters, editorial boards and organized groups as well as voters, and they read the plans. The site has to carry real detail without losing the voter who only reads the first screen.',
    needs: [
      {
        heading: 'Plans with depth',
        text: 'Housing, public safety, transit and the city budget each deserve a full page, with the short version on the home page.',
      },
      {
        heading: 'A newsroom',
        text: 'Statements, coverage and a contact for press in one place, so a reporter on deadline finds your position without calling.',
      },
      {
        heading: 'Momentum you can show',
        text: 'A fundraising goal filled by real contributions as they arrive, and a list of endorsements that grows through the race.',
      },
    ],
    pages: [
      { name: 'Home', text: 'A direct statement, every priority in short, and a donate ladder.' },
      { name: 'Issues', text: 'Each plan in depth.' },
      { name: 'News', text: 'Statements and coverage, newest first.' },
      { name: 'Events', text: 'Town halls, forums and rallies, with a map.' },
    ],
    template: 'issue-focused',
    templateWhy: 'it puts every priority on the home page and gives each plan its own space.',
    plan: 'Growth',
    planWhy: 'it adds your own domain, contributions sent to Salesforce or HubSpot, live fundraising goals, and approvals for a staff that edits the site together.',
    reviewedBy: null,
  },
  {
    slug: 'county-commission',
    name: 'County commission',
    title: 'County commission campaign website',
    description:
      'A county commission campaign website that explains the job, then your record and priorities on roads, land use and the county budget, and how to vote.',
    heading: 'A county commission campaign website that explains the job',
    intro:
      'Few voters can say what a county commission does, so the race is decided by people who are not sure why it matters. Explain the job in plain words first; your priorities make sense after that.',
    needs: [
      {
        heading: 'What the office does',
        text: 'Roads, zoning, the jail, the county budget: a short answer to "what does a commissioner do?" sits well in a questions section on the home page.',
      },
      {
        heading: 'A record people can trust',
        text: 'Commission races often go to people with years of local service. A timeline of what you have done says it better than adjectives.',
      },
      {
        heading: 'Rural and town voters alike',
        text: 'Pages that load quickly on a weak signal matter in a county with long drives between towns. Every page is built small and served from the edge.',
      },
    ],
    pages: [
      { name: 'Home', text: 'A statement, your priorities, and questions and answers about the office.' },
      { name: 'About', text: 'Your service, as a timeline.' },
      { name: 'Issues', text: 'Roads, land use, public safety and the budget.' },
      { name: 'Contact', text: 'How to reach you, with a photo from the county.' },
    ],
    template: 'classic-political',
    templateWhy: 'its timeline biography shows a record of local service at a glance.',
    plan: 'Starter',
    planWhy: 'one site covers a commission seat; Growth adds your own domain.',
    reviewedBy: null,
  },
  {
    slug: 'sheriff',
    name: 'Sheriff',
    title: 'Sheriff campaign website',
    description:
      'A sheriff campaign website that shows experience and command: a career timeline, public safety priorities, endorsements from those who served with you.',
    heading: 'A sheriff campaign website that shows experience',
    intro:
      'Voters choosing a sheriff are judging whether you can run a department, a jail and a budget. The site should show the career that prepared you and the people who worked alongside you.',
    needs: [
      {
        heading: 'A career, step by step',
        text: 'Each assignment, rank and command, with years, so a voter can see the path at a glance.',
      },
      {
        heading: 'Endorsements from people who served with you',
        text: 'Deputies, officers and community leaders who have seen your work are the strongest case you can make.',
      },
      {
        heading: 'Clear public safety priorities',
        text: 'Response times, the jail, school safety, mental health calls: say what you will change, and how you will know it worked.',
      },
    ],
    pages: [
      { name: 'Home', text: 'A statement, your priorities, and figures that show the department today.' },
      { name: 'About', text: 'Your career as a timeline.' },
      { name: 'Endorsements', text: 'Who backs you, in their words.' },
      { name: 'Contact', text: 'How to reach the campaign.' },
    ],
    template: 'classic-political',
    templateWhy: 'its timeline biography and statement hero suit a race decided on experience.',
    plan: 'Growth',
    planWhy: 'a countywide race benefits from your own domain and from team approvals before anything goes live.',
    reviewedBy: null,
  },
  {
    slug: 'judge',
    name: 'Judge',
    title: 'Judicial campaign website',
    description:
      'A judicial campaign website built around qualifications, experience and endorsements rather than promises, with a committee donate page and voting info.',
    heading: 'A judicial campaign website built on qualifications',
    intro:
      'Judicial campaigns have their own rules. Codes of judicial conduct in most states limit what a candidate may say about cases or issues that could come before the court, and many bar candidates from asking for money themselves. Your site should make the case on qualifications, and let your committee do the asking.',
    needs: [
      {
        heading: 'Qualifications, not pledges',
        text: 'Your practice, the courts you have appeared in, cases you can describe, and your bar standing. Leave out promises about how you would rule.',
      },
      {
        heading: 'Giving through the committee',
        text: 'Donate buttons lead to your committee\'s own page on ActBlue, WinRed or Anedot, and the "Paid for by" line names the committee. Check your state\'s code for what the candidate may say on it.',
      },
      {
        heading: 'Endorsements that carry weight',
        text: 'Lawyers, retired judges and community leaders who know your work. If your state\'s bar rates candidates, say what your rating is.',
      },
    ],
    pages: [
      { name: 'Home', text: 'Your photo, your qualifications in short, and what the court does.' },
      { name: 'About', text: 'Your career and the work that prepared you.' },
      { name: 'Endorsements', text: 'Who supports you.' },
      { name: 'Vote', text: 'Where the race is on the ballot, and the date.' },
    ],
    template: 'classic-political',
    templateWhy: 'its formal statement hero and photo-led biography fit the tone of a judicial race.',
    plan: 'Growth',
    planWhy: 'your own domain and approvals before publishing let your committee and counsel check every page before it goes live.',
    reviewedBy: null,
  },
  {
    slug: 'state-legislature',
    name: 'State legislature',
    title: 'State legislature campaign website',
    description:
      'A state house or senate campaign website for a district: priorities for the capitol, town halls and events, volunteer and donor sign-ups in one place.',
    heading: 'A campaign website for state house and state senate races',
    intro:
      'A legislative district is big enough that you cannot meet everyone, and small enough that most voters have never heard of you. The site introduces you, says what you will work on at the capitol, and gathers the people who will spread the word.',
    needs: [
      {
        heading: 'What you will do at the capitol',
        text: 'Two or three bills or budget fights you will take on, in plain words, with why they matter to the district.',
      },
      {
        heading: 'A calendar people can join',
        text: 'Town halls, coffees and canvasses in the towns across the district, each with a place and a time.',
      },
      {
        heading: 'Donors and volunteers kept apart',
        text: 'Small donors and volunteers want different things from you. Separate sign-ups put each in the right list.',
      },
    ],
    pages: [
      { name: 'Home', text: 'Your portrait, your priorities and a donate ladder.' },
      { name: 'About', text: 'Your story and your district.' },
      { name: 'Issues', text: 'What you will work on in the legislature.' },
      { name: 'Events', text: 'Where to meet you, across the district.' },
    ],
    template: 'modern-campaign',
    templateWhy: 'it balances an introduction, priorities and a strong donate section on the first page.',
    plan: 'Growth',
    planWhy: 'your own domain and contributions sent to Salesforce or HubSpot help a campaign with a finance director.',
    reviewedBy: null,
  },
  {
    slug: 'congress',
    name: 'Congress',
    title: 'Congressional campaign website',
    description:
      'A congressional campaign website with FEC-ready disclaimers, plans on every issue, news for the press, video, events and contributions recorded live.',
    heading: 'A congressional campaign website ready for a federal race',
    intro:
      'A federal race brings federal rules, national press and donors from outside the district. The site has to meet the disclaimer rules on every page, carry the detail reporters look for, and keep up with a campaign that changes daily.',
    needs: [
      {
        heading: 'Federal disclaimers handled',
        text: 'The "Paid for by" line follows the federal template for your committee, and a release is refused while a detail it needs is missing.',
      },
      {
        heading: 'Positions on everything',
        text: 'A congressional candidate gets asked about every issue. An issues page in depth, plus the short version up front.',
      },
      {
        heading: 'A site the whole staff can run',
        text: 'Communications edits the news, finance watches the fundraising goal, and nothing goes live until the right person approves it.',
      },
    ],
    pages: [
      { name: 'Home', text: 'A direct statement, every priority, video and a donate ladder.' },
      { name: 'Issues', text: 'Each position in depth.' },
      { name: 'News', text: 'Statements and coverage.' },
      { name: 'About', text: 'Your story.' },
    ],
    template: 'issue-focused',
    templateWhy: 'a federal race is asked about every issue, and this template gives each one room.',
    plan: 'Growth',
    planWhy: 'it adds your own domain, live fundraising goals from contributions, contributions sent to Salesforce or HubSpot, and team approvals.',
    reviewedBy: null,
  },
  {
    slug: 'ballot-measure',
    name: 'Ballot measure',
    title: 'Ballot measure campaign website',
    description:
      'A ballot measure campaign website that explains what a yes or no vote does, who supports it, and when to vote, with the disclaimer your committee needs.',
    heading: 'A campaign website for a ballot measure',
    intro:
      'An issue campaign has no candidate to put in the hero. The measure is the message: what it does, what it costs, who is for it, and what a yes or no vote means. Many voters meet the measure for the first time on the ballot, so the site has to answer their questions in seconds.',
    needs: [
      {
        heading: 'What your vote does',
        text: 'One sentence on what passing the measure changes, then questions and answers for the rest. Use the measure\'s number and name as voters will see them on the ballot.',
      },
      {
        heading: 'Coalition, not candidate',
        text: 'The organizations, leaders and residents who back the measure are your faces. An endorsements section with logos and quotes does the work a candidate photo does elsewhere.',
      },
      {
        heading: 'The right disclaimer',
        text: 'A committee not authorized by a candidate needs its address and a phone number or website in the "Paid for by" line, and the site will not publish until those are filled in.',
      },
    ],
    pages: [
      { name: 'Home', text: 'The measure in a sentence, key facts, and supporters.' },
      { name: 'Learn more', text: 'Questions and answers about the measure.' },
      { name: 'Endorsements', text: 'The coalition behind it.' },
      { name: 'Vote', text: 'The date, and how to vote.' },
    ],
    template: 'issue-focused',
    templateWhy: 'it leads with a direct statement and puts the case on the home page.',
    plan: 'Growth',
    planWhy: 'your own domain matters for a measure people search by name, and approvals let the coalition sign off on what goes live.',
    reviewedBy: null,
  },
  {
    slug: 'party',
    name: 'Party committee',
    title: 'Websites for county and state parties',
    description:
      'Websites for county and state party committees: one brand across the party and its candidates, each site run by its own team, with approvals before launch.',
    heading: 'Websites for county and state party committees',
    intro:
      'A party runs its own site and helps its candidates run theirs. The hard part is consistency: the same brand everywhere, without a central team doing every edit.',
    needs: [
      {
        heading: 'One brand, many sites',
        text: 'Set the party\'s colors and look once, and every site created under the party organization uses them.',
      },
      {
        heading: 'Each team runs its own site',
        text: 'County committees and candidates edit their own sites, with roles and approvals, while the party can see its committees\' sites from its own dashboard.',
      },
      {
        heading: 'A home for the slate',
        text: 'The party site introduces its candidates, its events and how to volunteer, and links to each candidate\'s own site.',
      },
    ],
    pages: [
      { name: 'Home', text: 'The party, its candidates and the next election.' },
      { name: 'Events', text: 'Meetings, fundraisers and canvasses across the county or state.' },
      { name: 'Volunteer', text: 'Ways to help, and a sign-up.' },
      { name: 'Contact', text: 'Officers and how to reach them.' },
    ],
    template: 'grassroots',
    templateWhy: 'it puts volunteering and small-dollar giving first, which is most of a party\'s work between elections.',
    plan: 'Enterprise',
    planWhy: 'a party with many committees and candidates needs more sites than Growth\'s five, under one organization.',
    reviewedBy: null,
  },
];

export function findRace(slug: string): RacePage | undefined {
  return RACES.find((r) => r.slug === slug);
}

/** Race pages search engines may index: the reviewed ones. */
export const PUBLISHED_RACES = RACES.filter((r) => r.reviewedBy);
