/**
 * MOB-29: whether this person may open the platform-admin workspace, and what
 * their role lets them do there (GET /api/mobile/admin/me, MOB-27). Asked once
 * signed in, and again each time the workspace opens. With no answer yet
 * (offline, a server error) the entry stays hidden rather than showing a door
 * that won't open; a failed check later keeps what was known. The server checks every
 * admin request on its own; this only decides what the app offers.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { router } from 'expo-router';
import type { MobileAdminCapability, MobileAdminMe } from '@campaignsites/api-types';
import { ADMIN } from '@campaignsites/design-tokens';
import { useSession } from './session';

/** What the app offers: nothing, an entry that explains it needs a passkey sign-in, or the workspace. */
export type AdminEntry = 'loading' | 'hidden' | 'needs_passkey' | 'open';

export function adminEntry(me: MobileAdminMe | null | undefined): AdminEntry {
  if (me === undefined) return 'loading';
  if (me === null || me.access === 'none') return 'hidden';
  return me.access === 'granted' ? 'open' : 'needs_passkey';
}

type AdminAccessContext = {
  me: MobileAdminMe | null | undefined;
  entry: AdminEntry;
  reload: () => Promise<void>;
};

const Ctx = createContext<AdminAccessContext>({
  me: null,
  entry: 'hidden',
  reload: async () => undefined,
});

export function AdminAccessProvider({ children }: { children: ReactNode }) {
  const { state, api } = useSession();
  const userId = state.status === 'signedIn' ? state.session.user.id : null;
  const method = state.status === 'signedIn' ? state.session.signedInWith : null;
  // The answer, with the session it is for: one for an earlier session is never this one's.
  const key = userId ? `${userId}:${method}` : null;
  const [answer, setAnswer] = useState<{ key: string; me: MobileAdminMe | null } | null>(null);
  const me = key === null ? null : answer?.key === key ? answer.me : undefined;
  const asked = useRef(0);

  const reload = useCallback(async () => {
    if (key === null) return;
    // Only the latest question's answer is kept.
    const ask = ++asked.current;
    let next: MobileAdminMe;
    try {
      next = await api.get<MobileAdminMe>('/api/mobile/admin/me');
    } catch {
      // No answer (offline, a timeout) changes nothing already known for this
      // session: an open workspace stays open, and every admin request is
      // checked by the server anyway. With nothing known, nothing is offered.
      if (ask === asked.current) setAnswer((prev) => (prev?.key === key ? prev : { key, me: null }));
      return;
    }
    if (ask === asked.current) setAnswer({ key, me: next });
  }, [api, key]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = useMemo(() => ({ me, entry: adminEntry(me), reload }), [me, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAdminAccess(): AdminAccessContext {
  return useContext(Ctx);
}

/** Open the workspace from a campaign. */
export function openAdmin() {
  router.push('/admin');
}

/**
 * Back to the campaign workspace the admin one was opened from. A dismiss,
 * not a back: back from an admin tab only goes to its first tab, and a
 * redirect would stack a second campaign workspace (MOB-29 audit).
 */
export function leaveAdmin() {
  if (router.canDismiss()) router.dismiss();
  else router.replace('/');
}

/** What asks for the person's passkey each time (MOB-28's step-up). */
export const STEP_UP_CAPABILITIES: MobileAdminCapability[] = ['suspendUsers', 'signOutDevices', 'suspendOrganizations', 'archiveWebsites'];

/** One line of "What your role allows": an area, what may be done there, and its tab once it has one here. */
export type AllowedArea = { emoji: string; area: string; verbs: string[]; tab?: AdminTab };

/** The admin areas in the app so far (MOB-30 on): a tab of their own, or under More (websites, builds, releases). */
export type AdminTab = 'alerts' | 'users' | 'organizations' | 'websites' | 'builds' | 'releases';

/** Where each opens. */
export const ADMIN_TAB_HREF: Record<AdminTab, string> = {
  alerts: '/admin/alerts',
  users: '/admin/users',
  organizations: '/admin/organizations',
  websites: '/admin/more/websites',
  builds: '/admin/more/builds',
  releases: '/admin/more/releases',
};

const AREAS: {
  emoji: string;
  area: string;
  see: MobileAdminCapability;
  acts: [MobileAdminCapability, string][];
  tab?: AdminTab;
}[] = [
  { emoji: ADMIN.monitoring, area: 'Alerts', see: 'alerts', acts: [], tab: 'alerts' },
  { emoji: ADMIN.builds, area: 'Builds', see: 'builds', acts: [], tab: 'builds' },
  {
    emoji: ADMIN.users,
    area: 'Users',
    see: 'users',
    tab: 'users',
    acts: [
      ['suspendUsers', 'suspend'],
      ['reinstateUsers', 'unsuspend'],
      ['signOutDevices', 'sign devices out'],
    ],
  },
  {
    emoji: ADMIN.organizations,
    area: 'Organizations',
    see: 'organizations',
    tab: 'organizations',
    acts: [
      ['suspendOrganizations', 'suspend'],
      ['reactivateOrganizations', 'reactivate'],
    ],
  },
  {
    emoji: ADMIN.websites,
    area: 'Websites',
    see: 'websites',
    tab: 'websites',
    acts: [
      ['rebuildWebsites', 'rebuild'],
      ['archiveWebsites', 'archive'],
      ['previewWebsites', 'issue preview links'],
    ],
  },
  { emoji: ADMIN.mobile, area: 'App releases', see: 'releases', acts: [], tab: 'releases' },
];

/** The areas this admin may see, each with what they may do there. An action is only listed where its area can be seen. */
export function allowedAreas(can: MobileAdminCapability[]): AllowedArea[] {
  const has = new Set(can);
  return AREAS.filter((a) => has.has(a.see)).map((a) => ({
    emoji: a.emoji,
    area: a.area,
    verbs: ['see', ...a.acts.filter(([c]) => has.has(c)).map(([, verb]) => verb)],
    ...(a.tab ? { tab: a.tab } : {}),
  }));
}
