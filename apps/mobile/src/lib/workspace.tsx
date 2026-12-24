/**
 * The campaign workspace that is open (docs/MOBILE_APP_PLAN.md §2.1): one of
 * the account's organizations, remembered between launches. Its overview
 * (sites, votes waiting, colour) is loaded for Home and Sites, and its colour
 * becomes the app's accent. Someone with one campaign never sees a switcher.
 *
 * PUSH-10: Home and Sites keep the overview current while they are in front
 * (`useLiveRefresh(overviewTopics, refreshOverview)`): the provider loads it
 * when the campaign changes, and they follow its changes after that.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MobileOverview, OrganizationSummary } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { failedWith, isOffline, isRefusal, useLiveRefresh, type Loader, type LoadOutcome } from './live-load';
import { readSecure, writeSecure } from './secure-storage';
import { useSession, type MeProblem } from './session';
import { describeUse } from './telemetry';
import { useSetCampaignColor } from '@/theme/ThemeProvider';

const WORKSPACE_KEY = 'campaignsites.workspace';
/**
 * Above this many sites, the overview listens for the campaign's own topics only (4, plus 3 a site
 * otherwise): the socket's topics (at most 200, lib/live MAX_TOPICS) stay for the other screens.
 * The overview route lists at most 50 sites (`MAX_SITES` there), so today this is the same 50: at most
 * 154 topics. Kept as a guard in case that cap rises (PUSH-12).
 */
export const MAX_SITES_HEARD = 50;

type Overview =
  | { status: 'idle' | 'loading' }
  | {
      status: 'ready';
      data: MobileOverview;
      loadedAt: number;
      offline?: boolean;
      /** A quiet refresh failed for another reason: what was loaded stays, no longer known to be current. */
      stale?: boolean;
    }
  | { status: 'error'; message: string };

/**
 * Whether the account's campaigns are known yet: `loading` until the server has said who the person
 * is (and the remembered campaign is read), `failed` when it couldn't (offline, an error: see
 * `membershipProblem`), else `ready`. Until it is ready, "no campaign" isn't known to be true.
 */
export type Membership = 'loading' | 'ready' | 'failed';

type WorkspaceContext = {
  membership: Membership;
  membershipProblem: MeProblem | null;
  /** Asks the server again who the person is (after `failed`). */
  retryMembership: () => Promise<void>;
  organizations: OrganizationSummary[];
  current: OrganizationSummary | null;
  choose: (orgId: string) => void;
  overview: Overview;
  reload: () => Promise<void>;
  /**
   * PUSH-10: what the overview shows changes with these: the campaign's websites, votes, team (the
   * person's role) and settings (its colour), and each site's versions and additions (what waits
   * on the person) and domains (its address).
   */
  overviewTopics: readonly string[];
  /** PUSH-10: the overview's loader for `useLiveRefresh`; quiet keeps what is shown when it fails. */
  refreshOverview: Loader;
};

const Ctx = createContext<WorkspaceContext | null>(null);

/** The organization to open: the remembered one if the account still belongs to it, else the first. */
export function pickWorkspace(orgs: OrganizationSummary[], remembered: string | null): OrganizationSummary | null {
  return orgs.find((o) => o.id === remembered) ?? orgs[0] ?? null;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { state, api, meProblem, refreshMe } = useSession();
  const setCampaignColor = useSetCampaignColor();
  const organizations = useMemo(() => (state.status === 'signedIn' ? (state.me?.organizations ?? []) : []), [state]);
  const [remembered, setRemembered] = useState<string | null | undefined>(undefined);
  const [overview, setOverview] = useState<Overview>({ status: 'idle' });

  useEffect(() => {
    readSecure(WORKSPACE_KEY)
      .catch(() => null)
      .then((v) => setRemembered(v ?? null));
  }, []);

  const current = remembered === undefined ? null : pickWorkspace(organizations, remembered);
  const meKnown = state.status === 'signedIn' && state.me !== null;
  const membership: Membership = !meKnown ? (meProblem ? 'failed' : 'loading') : remembered === undefined ? 'loading' : 'ready';
  const retryMembership = useCallback(async () => {
    await refreshMe().catch(() => undefined);
  }, [refreshMe]);

  const choose = useCallback((orgId: string) => {
    setRemembered(orgId);
    void writeSecure(WORKSPACE_KEY, orgId).catch(() => undefined);
  }, []);

  /** The campaign whose overview was asked for last: an answer for an earlier one is dropped. */
  const asked = useRef<string | null>(null);
  /** A quiet refresh on its way: another asked for meanwhile (two screens hearing one change) shares it. */
  const quietOne = useRef<{ orgId: string; done: Promise<LoadOutcome> } | null>(null);

  const load = useCallback(
    async (orgId: string, keep: boolean, quiet = false, held: () => boolean = () => false): Promise<LoadOutcome> => {
      asked.current = orgId;
      if (!keep) setOverview({ status: 'loading' });
      try {
        const data = await api.get<MobileOverview>(`/api/tenant/${encodeURIComponent(orgId)}/mobile/overview`);
        if (asked.current !== orgId) return 'ok';
        if (quiet && held()) return 'held';
        setOverview({ status: 'ready', data, loadedAt: Date.now() });
        return 'ok';
      } catch (e) {
        if (asked.current !== orgId) return 'ok';
        if (quiet && held()) return 'held';
        // Offline: keep what was loaded, marked as such (§5.5). A quiet refresh keeps it on any
        // failure but a refusal; otherwise say what went wrong.
        setOverview((prev) =>
          prev.status === 'ready' && isOffline(e)
            ? { ...prev, offline: true }
            : prev.status === 'ready' && quiet && !isRefusal(e)
              ? { ...prev, stale: true }
              : { status: 'error', message: e instanceof Error ? e.message : 'Could not load this campaign.' },
        );
        return failedWith(e);
      }
    },
    [api],
  );

  useEffect(() => {
    if (!current) {
      setOverview({ status: 'idle' });
      return;
    }
    void load(current.id, false);
  }, [current?.id, load]); // eslint-disable-line react-hooks/exhaustive-deps

  // The open campaign's colour is the accent; none outside a campaign.
  const color = overview.status === 'ready' && overview.data.organization.id === current?.id ? overview.data.theme.primaryColor : null;
  useEffect(() => setCampaignColor(color), [color, setCampaignColor]);

  // Usage is broken down by role (owner, admin, member), never by campaign.
  const role = overview.status === 'ready' && overview.data.organization.id === current?.id ? overview.data.organization.role : null;
  useEffect(() => describeUse({ workspace_role: role }), [role]);

  const reload = useCallback(async () => {
    if (current) await load(current.id, true);
  }, [current, load]);

  const currentId = current?.id ?? null;
  const refreshOverview = useCallback<Loader>(
    async (quiet, held) => {
      if (!currentId) return 'ok';
      if (!quiet) return load(currentId, true);
      const running = quietOne.current;
      if (running && running.orgId === currentId) return running.done;
      const done = load(currentId, true, true, held).finally(() => {
        if (quietOne.current?.done === done) quietOne.current = null;
      });
      quietOne.current = { orgId: currentId, done };
      return done;
    },
    [currentId, load],
  );

  // Each site's id, as one string: the topics change only when the sites do.
  const siteIds = overview.status === 'ready' && overview.data.organization.id === currentId ? (overview.data.sites ?? []).map((s) => s.id).join(',') : '';
  const overviewTopics = useMemo(() => {
    if (!currentId) return [];
    const org = topics.org(currentId);
    const sites = siteIds ? siteIds.split(',') : [];
    const whole = [org.websites, org.governance, org.team, org.settings];
    // A campaign with very many sites listens for the whole only (the socket listens for at most
    // MAX_TOPICS, lib/live): a site's own changes then come with its poll.
    if (sites.length > MAX_SITES_HEARD) return whole;
    // A site's address changes with its primary domain.
    return [...whole, ...sites.flatMap((id) => [topics.site(id).releases, topics.site(id).additions, topics.site(id).domains])];
  }, [currentId, siteIds]);

  const value = useMemo(
    () => ({ membership, membershipProblem: meKnown ? null : meProblem, retryMembership, organizations, current, choose, overview, reload, overviewTopics, refreshOverview }),
    [membership, meKnown, meProblem, retryMembership, organizations, current, choose, overview, reload, overviewTopics, refreshOverview],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useWorkspace outside WorkspaceProvider');
  return ctx;
}

/**
 * PUSH-10: Home and Sites follow the open campaign's changes while they are in front, once its
 * overview is loaded. `refresh` is a pull; `live` says "Live" (the socket is up, every topic is
 * published, and the last refresh worked).
 */
export function useFollowOverview(): { refresh: () => Promise<unknown>; live: boolean } {
  const { current, overview, overviewTopics, refreshOverview } = useWorkspace();
  const ready = overview.status === 'ready' ? overview : null;
  const follow = useLiveRefresh(overviewTopics, refreshOverview, {
    key: `overview:${current?.id ?? ''}`,
    enabled: Boolean(current) && (overview.status === 'ready' || overview.status === 'error'),
    loadedAt: ready?.loadedAt,
    // Access changed (a 4403): lib/live-session asks again which campaigns this person belongs to.
  });
  return { refresh: follow.refresh, live: follow.live && Boolean(ready) && !ready?.offline && !ready?.stale };
}
