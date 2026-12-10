/** The kinds a campaign's people get, in the words the app uses. Other kinds keep their setting. */
export const NOTIFICATION_GROUPS: { title: string; types: [type: string, label: string][] }[] = [
  {
    title: 'Sites',
    types: [
      ['WEBSITE_BUILD_FAILED', 'A build failed'],
      ['WEBSITE_APPROVAL_REQUESTED', 'A version needs approval'],
      ['WEBSITE_PUBLISHED', 'A site went live'],
      ['WEBSITE_DOMAIN_LIVE', 'A domain is connected'],
      ['WEBSITE_DOMAIN_PROBLEM', 'A domain has a problem'],
      ['SITE_PROBLEM', 'A live site has a problem'],
      ['SITE_RECOVERED', 'A live site works again'],
      ['DONATE_LINK_BROKEN', 'A donate link is broken'],
      ['DONATE_LINK_RECOVERED', 'A donate link works again'],
    ],
  },
  {
    title: 'Site additions',
    types: [
      ['ADDITION_APPROVAL_REQUESTED', 'An addition needs approval'],
      ['ADDITION_PREVIEW_READY', 'Your addition has a preview'],
      ['ADDITION_UPDATED', 'An addition was decided or expired'],
      ['ADDITION_LIVE', 'An addition went live'],
    ],
  },
  {
    title: 'Votes',
    types: [
      ['GOVERNANCE_VOTE_REQUESTED', 'Your vote is needed'],
      ['GOVERNANCE_PROPOSAL_APPROVED', 'A proposal passed'],
      ['GOVERNANCE_PROPOSAL_REJECTED', 'A proposal was rejected'],
      ['GOVERNANCE_PROPOSAL_EXPIRED', 'A proposal expired'],
    ],
  },
  {
    title: 'Team and contributions',
    types: [
      ['ORG_MEMBER_ADDED', 'Someone joined'],
      ['ORG_MEMBER_REMOVED', 'Someone was removed'],
      ['ORG_ROLE_CHANGED', 'A role changed'],
      ['CONTRIBUTION_SYNC_FAILED', 'Contributions didn’t reach the CRM'],
    ],
  },
];
