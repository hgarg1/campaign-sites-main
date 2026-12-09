/**
 * SEO-29: a server component. The page's text and links are in the HTML as
 * sent, and the header loads no animation library; the current-page marker
 * and the mobile menu are the small client parts in marketing-nav.tsx.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { FooterAuthButton } from './footer-auth-button';
import { MobileMenu, NavLink } from './marketing-nav';
import { RACES } from '@/content/races';

type MarketingLayoutProps = {
  children: ReactNode;
};

const topNavLinks = [
  { href: '/features', label: 'Features' },
  { href: '/product', label: 'Product' },
  { href: '/pricing', label: 'Pricing' },
];

const footerSections = [
  {
    title: 'Product',
    links: [
      { href: '/features', label: 'Features' },
      { href: '/templates', label: 'Templates' },
      { href: '/integrations', label: 'Integrations' },
      { href: '/pricing', label: 'Pricing' },
    ],
  },
  {
    title: 'Company',
    links: [
      { href: '/about', label: 'About' },
      { href: '/blog', label: 'Blog' },
      { href: '/guides', label: 'Guides' },
      { href: '/careers', label: 'Careers' },
      { href: '/contact', label: 'Contact' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
      { href: '/security', label: 'Security' },
    ],
  },
];

export function MarketingLayout({ children }: MarketingLayoutProps) {
  return (
    <div className="min-h-screen bg-white overflow-x-hidden">
      <nav className="fixed top-0 left-0 right-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link
            href="/"
            className="text-2xl font-bold bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent z-10"
          >
            CampaignSites
          </Link>

          {/* Desktop Menu */}
          <div className="hidden md:flex items-center gap-2">
            {topNavLinks.map((link) => (
              <NavLink key={link.href} href={link.href} label={link.label} />
            ))}
            <Link
              href="/get-started"
              className="ml-4 px-6 py-2 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-full hover:from-blue-700 hover:to-purple-700 transition duration-200 hover:shadow-lg hover:shadow-blue-500/30 hover:scale-110 active:scale-95 font-semibold"
            >
              Get Started
            </Link>
          </div>

          <MobileMenu links={topNavLinks} />
        </div>
      </nav>

      <main>{children}</main>

      <footer className="bg-gray-900 text-white py-12 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto">
          {/* Mobile: Horizontal scrollable chip layout, Desktop: Grid layout */}
          <div className="hidden md:grid md:grid-cols-4 gap-8 mb-8">
            <div>
              <Link
                href="/"
                className="text-2xl font-bold bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent mb-4 inline-block"
              >
                CampaignSites
              </Link>
              <p className="text-gray-400 text-sm mb-5">
                AI-powered campaign website builder for the modern era.
              </p>
              <FooterAuthButton />
            </div>

            {footerSections.map((section) => (
              <div key={section.title}>
                <h4 className="font-semibold mb-4 text-white">{section.title}</h4>
                <ul className="space-y-2.5 text-gray-400 text-sm">
                  {section.links.map((link) => (
                    <li key={link.href}>
                      <Link 
                        href={link.href} 
                        className="hover:text-white transition-colors inline-block py-0.5"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Mobile: Innovative chip-based layout */}
          <div className="md:hidden mb-8">
            <Link
              href="/"
              className="text-xl font-bold bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent mb-4 block"
            >
              CampaignSites
            </Link>
            <p className="text-gray-400 text-xs mb-6 leading-relaxed">
              AI-powered campaign website builder for the modern era.
            </p>
            
            {/* All links as wrapping chips */}
            <div className="flex flex-wrap gap-2 mb-6">
              {footerSections.flatMap((section) =>
                section.links.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="inline-flex items-center px-3 py-1.5 rounded-full bg-gray-800 hover:bg-blue-600/30 text-gray-300 hover:text-white text-xs font-medium transition-colors border border-gray-700 hover:border-blue-500/50"
                  >
                    {link.label}
                  </Link>
                ))
              )}
            </div>

            <div className="w-full">
              <FooterAuthButton />
            </div>
          </div>

          {/* SEO-23: the race pages, on every marketing page. */}
          <nav aria-label="Campaign websites by race" className="border-t border-gray-800 pt-6 pb-6 text-xs sm:text-sm text-gray-400">
            <span className="font-semibold text-gray-300 mr-2">Campaign websites for:</span>
            {RACES.map((race, i) => (
              <span key={race.slug}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                <Link href={`/for/${race.slug}`} className="hover:text-white transition-colors">
                  {race.name}
                </Link>
              </span>
            ))}
          </nav>

          <div className="border-t border-gray-800 pt-8 text-center text-gray-400 text-xs sm:text-sm">
            © {new Date().getFullYear()} CampaignSites. Built with ❤️ for democracy.
          </div>
        </div>
      </footer>
    </div>
  );
}
