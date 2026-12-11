'use client';

import { useEffect, useRef } from 'react';
import { planRefusal } from '@/lib/billing/refusal-client';

/** ADD-7: what the additions pages share: the request's shape, its status in words, and its progress. */

export type AdditionStatus =
  | 'DRAFT'
  | 'FITTING'
  | 'FIT_FAILED'
  | 'NEEDS_COMPONENT'
  | 'COMPONENT_BUILDING'
  | 'PREVIEW_READY'
  | 'AWAITING_SIGNOFF'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'LIVE'
  | 'DECLINED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'WITHDRAWN'
  | 'STALE';

export type Placement = { auto: true } | { after: number };
export interface TextBlock {
  label: string;
  text: string;
}
/** ADD-17: a request for a new page of its own (lib/additions NewPage). */
export interface NewPage {
  title: string;
  navLabel: string | null;
  inMenu: boolean;
  intro: string | null;
}
/** The live site's menu: its links now, and how many it holds. */
export interface SiteMenu {
  items: Array<{ label: string; href: string }>;
  max: number;
}

export interface Addition {
  id: string;
  title: string;
  pageSlug: string;
  placement: Placement;
  /** Set when it asks for a new page at `pageSlug`. */
  newPage?: NewPage | null;
  /** Whether the preview's new page is in the menu (the menu may have filled since it was asked for); null before a preview. */
  inMenu?: boolean | null;
  prompt: string;
  providedText: TextBlock[];
  assetIds: string[];
  status: AdditionStatus;
  requestedById: string;
  requester: { id: string; name: string } | null;
  outcome: { kind: string | null; summary: string | null } | null;
  previewReleaseId: string | null;
  /** Where on its page the preview put the new section. */
  placedAt: number | null;
  /** Out of date, and it cannot be refreshed on its own. */
  stuck: boolean;
  staffNote: string | null;
  submittedAt: string | null;
  liveAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SitePage {
  slug: string;
  title: string;
  sections: Array<{ type: string; variant: string; heading: string | null }>;
}

export interface Limits {
  title: number;
  promptMin: number;
  prompt: number;
  textBlocks: number;
  textLabel: number;
  text: number;
  textTotal: number;
  photos: number;
  openPerSite: number;
  submitsPerDay: number;
  sectionsPerPage: number;
  pageTitle?: number;
  navLabel?: number;
  intro?: number;
  pagesPerSite?: number;
  menuItems?: number;
}

export interface AdditionsIndex {
  data: Addition[];
  canRequest: boolean;
  canApprove: boolean;
  userId: string;
  open: number;
  limits: Limits;
  pages: SitePage[];
  live: boolean;
  menu?: SiteMenu;
}

type Tone = 'gray' | 'blue' | 'amber' | 'green' | 'red';

/** The status in the requester's words, its tone, and what happens next. */
export const STATUS: Record<AdditionStatus, { label: string; tone: Tone; next: string }> = {
  DRAFT: { label: 'Draft', tone: 'gray', next: 'Only you can see the details change. Submit it when it is ready.' },
  FITTING: { label: 'Being prepared', tone: 'blue', next: 'We are matching your request to the site’s building blocks and preparing a preview.' },
  FIT_FAILED: { label: 'Needs another look', tone: 'amber', next: 'The preview could not be prepared. Platform staff have been told and will follow up.' },
  NEEDS_COMPONENT: { label: 'Needs something new', tone: 'amber', next: 'Nothing in the catalogue does this yet. Platform staff are reviewing whether to build it.' },
  COMPONENT_BUILDING: { label: 'Being built', tone: 'blue', next: 'Platform staff are building a new section for this. You will get a preview when it is ready.' },
  PREVIEW_READY: { label: 'Preview ready', tone: 'green', next: 'Check the preview, then ask for approval to put it live.' },
  AWAITING_SIGNOFF: { label: 'Awaiting platform sign-off', tone: 'blue', next: 'Platform staff check a new section the first time it is used. Once they sign it off, you can ask for approval.' },
  AWAITING_APPROVAL: { label: 'Awaiting approval', tone: 'amber', next: 'An approver in your organization decides whether it goes live.' },
  APPROVED: { label: 'Approved', tone: 'green', next: 'It goes live in a moment.' },
  LIVE: { label: 'Live', tone: 'green', next: 'It is on the live site.' },
  DECLINED: { label: 'Declined by platform staff', tone: 'red', next: 'See the note from platform staff below.' },
  REJECTED: { label: 'Not approved', tone: 'red', next: 'An approver turned it down. You can ask again with changes.' },
  EXPIRED: { label: 'Expired', tone: 'gray', next: 'Nobody decided in time. You can ask again.' },
  WITHDRAWN: { label: 'Withdrawn', tone: 'gray', next: 'It was stopped before going live.' },
  STALE: { label: 'Out of date', tone: 'amber', next: 'The site changed since the preview was made, so a fresh preview is being prepared.' },
};

const TONES: Record<Tone, string> = {
  gray: 'bg-gray-100 text-gray-700 ring-gray-200',
  blue: 'bg-blue-50 text-blue-800 ring-blue-200',
  amber: 'bg-amber-50 text-amber-900 ring-amber-200',
  green: 'bg-green-50 text-green-800 ring-green-200',
  red: 'bg-red-50 text-red-800 ring-red-200',
};

export function StatusBadge({ status }: { status: AdditionStatus }) {
  const s = STATUS[status];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[s.tone]}`}>{s.label}</span>;
}

/** The four steps every request walks, and how far this one got. */
const STEPS = ['Request', 'Preview', 'Approval', 'Live'] as const;
function stepOf(status: AdditionStatus): number {
  switch (status) {
    case 'DRAFT':
      return 0;
    case 'FITTING':
    case 'FIT_FAILED':
    case 'NEEDS_COMPONENT':
    case 'COMPONENT_BUILDING':
    case 'STALE':
      return 1;
    case 'PREVIEW_READY':
    case 'AWAITING_SIGNOFF':
    case 'AWAITING_APPROVAL':
      return 2;
    case 'APPROVED':
    case 'LIVE':
      return 3;
    default:
      return -1;
  }
}

export function Progress({ status }: { status: AdditionStatus }) {
  const at = stepOf(status);
  if (at < 0) return null;
  const done = status === 'LIVE';
  return (
    <ol className="flex items-center gap-2 text-xs" aria-label="Progress">
      {STEPS.map((step, i) => {
        const state = i < at || (done && i === at) ? 'done' : i === at ? 'current' : 'todo';
        return (
          <li key={step} className="flex items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                state === 'done' ? 'bg-brand text-white' : state === 'current' ? 'border-2 border-brand text-brand' : 'border border-gray-300 text-gray-400'
              }`}
              aria-hidden="true"
            >
              {state === 'done' ? '✓' : i + 1}
            </span>
            <span className={state === 'todo' ? 'text-gray-400' : 'font-medium text-gray-800'}>
              {step}
              <span className="sr-only">{state === 'done' ? ' (done)' : state === 'current' ? ' (current step)' : ''}</span>
            </span>
            {i < STEPS.length - 1 && <span className={`h-px w-6 sm:w-10 ${i < at ? 'bg-brand' : 'bg-gray-200'}`} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

/** Rows shaped like what is loading, so the page does not jump when it arrives. */
export function Skeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="animate-pulse rounded-xl border border-gray-200 bg-white p-5" aria-hidden="true">
          <div className="h-4 w-1/3 rounded bg-gray-200" />
          <div className="mt-3 h-3 w-2/3 rounded bg-gray-100" />
        </div>
      ))}
    </div>
  );
}

/** Statuses in which the platform is working and the page should follow along. */
export const WORKING = new Set<AdditionStatus>(['FITTING', 'STALE', 'APPROVED']);

/** Is the platform still working on it (and so worth following)? */
export const isWorking = (a: Pick<Addition, 'status' | 'stuck'>) => WORKING.has(a.status) && !a.stuck;

/**
 * What to tell the requester now. Where the run left its own explanation (a
 * failure, or a preview that cannot be refreshed), that replaces the generic
 * line rather than contradicting it.
 */
export function nextStep(a: Pick<Addition, 'status' | 'stuck' | 'outcome'>): { lead: string; detail: string | null } {
  const summary = a.outcome?.summary ?? null;
  if (summary && (a.status === 'FIT_FAILED' || a.stuck)) return { lead: summary, detail: null };
  return { lead: STATUS[a.status].next, detail: summary };
}

/**
 * Calls `refresh` while `active`: every 4 seconds at first, easing to every
 * 15, and not at all while the tab is hidden (it refreshes on coming back).
 */
export function usePolling(active: boolean, refresh: () => unknown) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!active) return;
    let delay = 4000;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (document.visibilityState === 'visible') latest.current();
      delay = Math.min(15000, Math.round(delay * 1.3));
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    const onShow = () => document.visibilityState === 'visible' && latest.current();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [active]);
}

/** A thin bar that moves while the platform works; announced once by its label. */
export function WorkingBar({ label }: { label: string }) {
  return (
    <div className="mt-4" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className="h-full w-1/3 animate-[addition-progress_1.6s_ease-in-out_infinite] rounded-full bg-brand motion-reduce:w-full motion-reduce:animate-pulse" />
      </div>
      <style>{`@keyframes addition-progress{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}`}</style>
    </div>
  );
}

export const CLOSED = new Set<AdditionStatus>(['LIVE', 'DECLINED', 'REJECTED', 'EXPIRED', 'WITHDRAWN']);

/** Where a request goes, in a few words: "✨ New page /water" or "📄 Issues (/issues)". */
export function targetText(a: Pick<Addition, 'pageSlug' | 'newPage'>, page: SitePage | undefined): { emoji: string; text: string } {
  if (a.newPage) return { emoji: '✨', text: `New page “${a.newPage.title}” at /${a.pageSlug}` };
  return { emoji: '📄', text: page ? `${page.title || 'Home'} (/${page.slug})` : `/${a.pageSlug}` };
}

export function placementText(placement: Placement, page: SitePage | undefined): string {
  if ('auto' in placement) return 'Wherever it fits best';
  if (placement.after === -1) return 'At the top of the page';
  const s = page?.sections[placement.after];
  return s ? `After “${sectionName(s, placement.after)}”` : `After section ${placement.after + 1}`;
}

export function sectionName(s: SitePage['sections'][number], i: number): string {
  return s.heading ?? `${s.type.replace(/[-_]/g, ' ')} (section ${i + 1})`;
}

export async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error((data as { error?: string }).error || `HTTP ${res.status}`), {
      field: (data as { field?: string }).field,
      // BILL-7: a plan refusal, for the upgrade prompt.
      refusal: planRefusal(data),
    });
  }
  return data as T;
}
