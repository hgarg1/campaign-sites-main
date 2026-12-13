'use client';

/**
 * A section's tabs (Settings, a website, Team). Each tab is its own address, so a link, a
 * notice or Stripe's return can open it directly, and the section's layout keeps the shell
 * and these tabs mounted while only the tab's content changes.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

export interface SectionTab {
  href: string;
  label: string;
  /** One emoji; drawn aria-hidden. */
  icon: string;
  /** Active only on its own address, not on the addresses below it (a section's first tab). */
  exact?: boolean;
  /** What the tab is for, shown under the page title while it is open. */
  description?: string;
}

/** The open tab: the one whose address is the longest that matches. */
export function activeSectionTab(tabs: SectionTab[], pathname: string): SectionTab | undefined {
  const path = pathname.replace(/\/+$/, '');
  return tabs
    .filter((t) => path === t.href || (!t.exact && path.startsWith(`${t.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

export function SectionTabs({ tabs, label }: { tabs: SectionTab[]; label: string }) {
  const pathname = usePathname() ?? '';
  const active = activeSectionTab(tabs, pathname);
  const activeRef = useRef<HTMLAnchorElement | null>(null);

  // On a phone the bar scrolls sideways: the open tab is kept in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active?.href]);

  return (
    <nav aria-label={label} className="-mx-4 mb-6 border-b border-gray-200 px-4 sm:mx-0 sm:px-0">
      <ul className="flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:thin]">
        {tabs.map((tab) => {
          const current = tab === active;
          return (
            <li key={tab.href} className="flex-shrink-0">
              <Link
                ref={current ? activeRef : undefined}
                href={tab.href}
                aria-current={current ? 'page' : undefined}
                className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap rounded-t-md border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
                  current ? 'border-brand text-brand-700' : 'border-transparent text-gray-600 hover:border-gray-300 hover:text-gray-900'
                }`}
              >
                <span aria-hidden="true">{tab.icon}</span>
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
