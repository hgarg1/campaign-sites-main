/**
 * SEO-12: what only the campaign can do to be found when people search the
 * candidate's name. Links from trusted places (Ballotpedia, Vote411, the
 * election office, local news) and verified ownership do more for that search
 * than anything on the site itself. Shown in the portal after launch
 * (websites/<id>/launch) and pointed to by the first "is live" email.
 */
export interface LaunchStep {
  id: string;
  title: string;
  text: string;
  /** An external page to start from, or a portal path relative to the website (`domains`). */
  link?: { label: string; href?: string; portal?: string };
}

export const LAUNCH_STEPS: LaunchStep[] = [
  {
    id: 'search-console',
    title: 'Verify your site with Google and Bing',
    text: 'It shows you which searches find your site and lets you ask Google to look at a page again. Paste the codes Search Console and Bing Webmaster Tools give you, and we add them to your site.',
    link: { label: 'Add the verification codes', portal: 'domains' },
  },
  {
    id: 'knowledge-panel',
    title: 'Claim your Google knowledge panel',
    text: 'When a search for the candidate shows a panel beside the results, claim it, so you can suggest changes and make sure it links to this site.',
    link: { label: 'How to claim a knowledge panel', href: 'https://support.google.com/knowledgepanel/' },
  },
  {
    id: 'ballotpedia',
    title: 'Add your site to Ballotpedia',
    text: 'Voters and reporters look candidates up there. Fill in Ballotpedia’s candidate survey and include your website address.',
    link: { label: 'Ballotpedia', href: 'https://ballotpedia.org/' },
  },
  {
    id: 'vote411',
    title: 'Answer the Vote411 questionnaire',
    text: 'The League of Women Voters’ voter guide asks candidates about their positions. Answer it and add your website.',
    link: { label: 'Vote411', href: 'https://www.vote411.org/' },
  },
  {
    id: 'election-office',
    title: 'Ask your election office to list your website',
    text: 'Many county and state election offices publish a list of candidates. Ask whether they include a website and send them yours.',
  },
  {
    id: 'social',
    title: 'Link the site from every social profile, and the profiles from the site',
    text: 'Put the site in each profile’s bio, and add each profile to your site’s footer. Search engines use those links both ways to tell which profiles are the candidate’s.',
    link: { label: 'Edit the footer links', portal: 'editor' },
  },
  {
    id: 'links',
    title: 'Ask endorsers and local news to link to you',
    text: 'When an endorser announces their support or a reporter covers the race, ask them to link to your site. A few links from local sources help more than many from elsewhere.',
  },
];
