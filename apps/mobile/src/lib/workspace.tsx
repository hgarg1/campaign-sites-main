/**
 * The campaign workspace that is open (docs/MOBILE_APP_PLAN.md §2.1): one of
 * the account's organizations, remembered between launches. Its overview
 * (sites, votes waiting, colour) is loaded for Home and Sites, and its colour
 * becomes the app's accent. Someone with one campaign never sees a switcher.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MobileOverview, OrganizationSummary } from '@campaignsites/api-types';
import { ApiError } from './api';
import { readSecure, writeSecure } from './secure-storage';
import { useSession } from './session';
import { describeUse } from './telemetry';
import { useSetCampaignColor } from '@/theme/ThemeProvider';

const WORKSPACE_KEY = 'campaignsites.workspace';

type Overview =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; data: MobileOverview; loadedAt: number; offline?: boolean }
  | { status: 'error'; message: string };

type WorkspaceContext = {
  organizations: OrganizationSummary[];
  current: OrganizationSummary | null;
  choose: (orgId: string) => void;
  overview: Overview;
  reload: () => Promise<void>;
};

const Ctx = createContext<WorkspaceContext | null>(null);

/** The organization to open: the remembered one if the account still belongs to it, else the first. */
export function pickWorkspace(orgs: OrganizationSummary[], remembered: string | null): OrganizationSummary | null {
  return orgs.find((o) => o.id === remembered) ?? orgs[0] ?? null;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { state, api } = useSession();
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

  const choose = useCallback((orgId: string) => {
    setRemembered(orgId);
    void writeSecure(WORKSPACE_KEY, orgId).catch(() => undefined);
  }, []);

  const load = useCallback(
    async (orgId: string, keep: boolean) => {
      if (!keep) setOverview({ status: 'loading' });
      try {
        const data = await api.get<MobileOverview>(`/api/tenant/${encodeURIComponent(orgId)}/mobile/overview`);
        setOverview({ status: 'ready', data, loadedAt: Date.now() });
      } catch (e) {
        // Offline: keep what was loaded, marked as such (§5.5); otherwise say what went wrong.
        setOverview((prev) =>
          prev.status === 'ready' && e instanceof ApiError && e.status === 0
            ? { ...prev, offline: true }
            : { status: 'error', message: e instanceof Error ? e.message : 'Could not load this campaign.' },
        );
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

  const value = useMemo(() => ({ organizations, current, choose, overview, reload }), [organizations, current, choose, overview, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useWorkspace outside WorkspaceProvider');
  return ctx;
}
