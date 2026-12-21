/**
 * MOB-37: an organization and a website open inside the tab they're opened
 * from, so Back comes back to where the person was: More (websites), the
 * Organizations tab, or the Users tab each have their own copy of the two
 * screens. Website builds exist only under More.
 */
export type AdminStack = 'more' | 'organizations' | 'users';

export function adminStack(pathname: string): AdminStack {
  if (pathname.startsWith('/admin/more/')) return 'more';
  if (pathname.startsWith('/admin/users/')) return 'users';
  return 'organizations';
}

const ORG: Record<AdminStack, string> = {
  more: '/admin/more/websites/organization/',
  organizations: '/admin/organizations/',
  users: '/admin/users/organization/',
};
const SITE: Record<AdminStack, string> = {
  more: '/admin/more/websites/',
  organizations: '/admin/organizations/website/',
  users: '/admin/users/website/',
};

/** An organization's screen in this stack. */
export const orgPath = (stack: AdminStack, id: string) => `${ORG[stack]}${encodeURIComponent(id)}`;
/** A website's screen in this stack. */
export const sitePath = (stack: AdminStack, id: string) => `${SITE[stack]}${encodeURIComponent(id)}`;
