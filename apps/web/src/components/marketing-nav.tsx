'use client';

/**
 * SEO-29: the only parts of the marketing chrome that need the browser: which
 * page is current, and the mobile menu. Both run on CSS transitions, so the
 * marketing pages no longer load framer-motion for their header. Everything
 * else in the layout is server-rendered.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

export type NavItem = { href: string; label: string };

export function NavLink({ href, label }: NavItem) {
  const pathname = usePathname();
  const isActive = pathname === href;

  return (
    <Link
      href={href}
      aria-current={isActive ? 'page' : undefined}
      className={[
        'relative px-4 py-2 font-medium transition-colors duration-200 rounded-lg group',
        isActive ? 'text-blue-600 bg-blue-50' : 'text-gray-600 hover:text-blue-600 hover:bg-blue-50',
      ].join(' ')}
    >
      {label}
      {isActive ? (
        <div className="absolute bottom-1 left-2 right-2 h-1 bg-gradient-to-r from-blue-600 to-purple-600 rounded-full"></div>
      ) : (
        <div className="absolute bottom-1 left-2 right-2 h-1 bg-gradient-to-r from-blue-400 to-purple-400 rounded-full opacity-0 group-hover:opacity-100 scale-x-0 group-hover:scale-x-100 transition duration-300 origin-left"></div>
      )}
    </Link>
  );
}

const QUICK_LINKS: NavItem[] = [
  { href: '/blog', label: 'Blog' },
  { href: '/careers', label: 'Careers' },
  { href: '/contact', label: 'Contact' },
  { href: '/login', label: 'Sign In' },
];

/** The hamburger and the panel it opens; the panel's links are in the HTML whether or not it is open. */
export function MobileMenu({ links }: { links: NavItem[] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // 9px, not the 8px entrance offset: the bars sit 9px apart in an h-5 stack
  // and have to meet exactly in the middle to form the X.
  const bar = 'h-0.5 bg-gray-800 rounded-full transition duration-200 motion-reduce:transition-none';
  const shown = open ? 'opacity-100 translate-y-0 visible' : 'opacity-0 -translate-y-2 invisible pointer-events-none';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="marketing-mobile-menu"
        aria-label={open ? 'Close menu' : 'Open menu'}
        className="md:hidden relative z-10 p-2 rounded-lg hover:bg-gray-100 transition-colors"
      >
        <span className="w-6 h-5 flex flex-col justify-between relative">
          <span className={`${bar} ${open ? 'translate-y-[9px] rotate-45' : ''}`} />
          <span className={`${bar} ${open ? 'opacity-0' : ''}`} />
          <span className={`${bar} ${open ? '-translate-y-[9px] -rotate-45' : ''}`} />
        </span>
      </button>

      <div
        aria-hidden="true"
        onClick={close}
        className={`fixed inset-0 bg-black/20 backdrop-blur-sm md:hidden z-30 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0 invisible pointer-events-none'}`}
      />

      <div
        id="marketing-mobile-menu"
        className={`md:hidden absolute top-full left-0 right-0 bg-white border-b border-gray-200 shadow-xl z-40 transition duration-200 motion-reduce:transition-none ${shown}`}
      >
        <div className="px-6 py-8 max-w-7xl mx-auto">
          <div className="space-y-3 mb-6">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={close}
                className="block px-4 py-3 rounded-lg text-gray-700 font-medium hover:bg-blue-50 hover:text-blue-600 transition duration-200 transform hover:translate-x-1"
              >
                {link.label}
              </Link>
            ))}
          </div>

          <div className="pt-6 border-t border-gray-200">
            <Link
              href="/get-started"
              onClick={close}
              className="block w-full px-6 py-3 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-full hover:from-blue-700 hover:to-purple-700 transition duration-200 hover:shadow-lg hover:shadow-blue-500/30 font-semibold text-center transform hover:scale-105"
            >
              Get Started
            </Link>
          </div>

          <div className="mt-8 pt-6 border-t border-gray-200 text-sm text-gray-600">
            <p className="mb-4">Quick Links:</p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {QUICK_LINKS.map((link) => (
                <Link key={link.href} href={link.href} onClick={close} className="text-blue-600 hover:text-blue-700 transition-colors">
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
