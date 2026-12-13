/**
 * The tenant portal's sections with tabs. Every tab is its own address, the one it had as a
 * page before (so links in notices, emails, the app and Stripe's return keep working).
 */
import type { SectionTab } from './SectionTabs';

export function settingsTabs(orgId: string): SectionTab[] {
  const base = `/tenant/${orgId}/settings`;
  return [
    { href: base, label: 'General', icon: '⚙️', exact: true, description: 'Your organization’s name, web address and publishing' },
    { href: `${base}/branding`, label: 'Branding', icon: '🎨', description: 'Colours, logo and favicon for your portal' },
    { href: `${base}/notifications`, label: 'Notifications', icon: '🔔', description: 'What you hear about, and your webhook' },
    { href: `${base}/billing`, label: 'Billing', icon: '💳', description: 'Your plan, usage, plans on offer and invoices' },
    { href: `${base}/restrictions`, label: 'What you can do', icon: '🔒', description: 'What your organization’s policies allow' },
  ];
}

export function websiteTabs(orgId: string, websiteId: string): SectionTab[] {
  const base = `/tenant/${orgId}/websites/${websiteId}`;
  return [
    { href: base, label: 'Overview', icon: '🏠', exact: true, description: 'Status, builds, releases and details' },
    { href: `${base}/editor`, label: 'Editor', icon: '✏️', description: 'Sections, pages and theme' },
    { href: `${base}/pages`, label: 'Pages', icon: '📄', description: 'The pages on the site' },
    { href: `${base}/additions`, label: 'Additions', icon: '🧩', description: 'Ask for something new, preview it, then put it live once approved' },
    { href: `${base}/launch`, label: 'Launch', icon: '🚀', description: 'Help people find the site when they search for the candidate' },
    { href: `${base}/submissions`, label: 'Submissions', icon: '📬', description: 'People who signed up, volunteered or wrote in' },
    { href: `${base}/supporter-wall`, label: 'Supporter wall', icon: '💬', description: 'Messages visitors left, and which ones are shown' },
    { href: `${base}/activity`, label: 'Activity', icon: '📜', description: 'Petitions, RSVPs, questions and posts' },
    { href: `${base}/integrations`, label: 'Integrations', icon: '🔌', description: 'Services connected to this site' },
    { href: `${base}/domains`, label: 'Domains', icon: '🌐', description: 'Put the site on a domain you own' },
  ];
}

export function teamTabs(orgId: string): SectionTab[] {
  const base = `/tenant/${orgId}/team`;
  return [
    { href: base, label: 'Members', icon: '👥', exact: true, description: 'Who is in your organization, and their roles' },
    { href: `${base}/invite`, label: 'Invites', icon: '✉️', description: 'Invite someone, and the invites still open' },
    { href: `${base}/activity`, label: 'Activity', icon: '📜', description: 'Recent changes to your team' },
    { href: `${base}/roles`, label: 'Roles', icon: '🎭', description: 'Custom permission sets for your team' },
  ];
}
