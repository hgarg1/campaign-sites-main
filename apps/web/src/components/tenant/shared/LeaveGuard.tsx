'use client';

/**
 * Unsaved edits are not lost by a click. A form that has edits calls `useLeaveGuard(dirty)`;
 * then following any link to another page of the app (a section's tab, the sidebar, a banner's
 * "Choose a plan", a breadcrumb) first asks in the app's own dialog, and closing or reloading
 * the tab gets the browser's "leave site?" prompt.
 *
 * The provider sits in TenantLayout and watches clicks on links for the whole document, so no
 * link needs wiring of its own. It never holds a click that cannot lose anything: one that opens
 * a new tab or window, a download, a link to another site, or a jump within the same page.
 * Outside a provider (a test, an admin page) the hook only adds the browser prompt.
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useDialogs } from '@/components/ui/Dialogs';

interface LeaveGuard {
  set: (id: string, dirty: boolean) => void;
}

const LeaveGuardContext = createContext<LeaveGuard | null>(null);

/** The in-app address a click on this link would go to, or null when the click is not ours to hold. */
export function heldDestination(e: MouseEvent, origin: string, here: { pathname: string; search: string }): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const anchor = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor) return null;
  if (anchor.hasAttribute('download')) return null;
  const target = anchor.getAttribute('target');
  if (target && target !== '_self') return null;
  let url: URL;
  try {
    url = new URL(anchor.getAttribute('href') ?? '', `${origin}${here.pathname}${here.search}`);
  } catch {
    return null;
  }
  // Another site, or mail and phone links: never routed through the app.
  if (url.origin !== origin) return null;
  // `/.//evil.com` resolves to this origin with the path `//evil.com`, which the router would
  // read as protocol-relative and leave the site on: the browser handles those itself.
  if (url.pathname.startsWith('//')) return null;
  // A jump within this page loses nothing.
  if (url.pathname === here.pathname && url.search === here.search && url.hash) return null;
  const to = `${url.pathname}${url.search}${url.hash}`;
  // Belt and braces: what the router is given must resolve to this site.
  try {
    if (new URL(to, origin).origin !== origin) return null;
  } catch {
    return null;
  }
  return to;
}

export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const forms = useRef(new Set<string>());
  const dialogs = useDialogs();
  const router = useRouter();
  const asking = useRef(false);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (forms.current.size === 0) return;
      const to = heldDestination(e, window.location.origin, window.location);
      if (!to) return;
      // Held before the link (or Next's Link) acts on it.
      e.preventDefault();
      e.stopPropagation();
      if (asking.current) return;
      asking.current = true;
      void dialogs
        .confirm({
          title: 'Leave without saving?',
          body: 'You have changes here that are not saved yet. If you leave now, they are lost.',
          emoji: '📝',
          // Losing edits cannot be undone: the safe choice, Keep editing, has the focus.
          tone: 'danger',
          confirmLabel: 'Leave without saving',
          cancelLabel: 'Keep editing',
        })
        .then((leave) => {
          asking.current = false;
          if (leave) router.push(to);
        });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [dialogs, router]);

  const value = useMemo<LeaveGuard>(
    () => ({
      set: (id, dirty) => {
        if (dirty) forms.current.add(id);
        else forms.current.delete(id);
      },
    }),
    [],
  );
  return <LeaveGuardContext.Provider value={value}>{children}</LeaveGuardContext.Provider>;
}

/** Report whether this form has unsaved edits. */
export function useLeaveGuard(dirty: boolean) {
  const guard = useContext(LeaveGuardContext);
  const id = useId();

  useEffect(() => {
    guard?.set(id, dirty);
    return () => guard?.set(id, false);
  }, [guard, id, dirty]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older browsers need a returnValue to show their prompt.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
}
