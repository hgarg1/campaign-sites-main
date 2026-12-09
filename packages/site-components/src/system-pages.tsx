import { Section, SectionHead } from './primitives';

/**
 * PW-116: where a form lands after it is sent (forms work without
 * JavaScript, so the renderer answers with a redirect). A site that defines
 * its own page at the same slug replaces these. Not indexed.
 */

export const SYSTEM_PAGES = {
  thanks: {
    title: 'Thank you',
    heading: 'Thank you',
    body: 'We got your form. The campaign will be in touch in the ways you agreed to.',
  },
  // PW-219: supporter-wall messages are published only after review.
  'message-received': {
    title: 'Message received',
    heading: 'Thank you for your message',
    body: 'The campaign reads every message before it goes on the site, so yours may take a little while to appear.',
  },
  'form-problem': {
    title: 'Form not sent',
    heading: 'We couldn’t send that form',
    body: 'Go back, check that each field is filled in correctly, and try again. If you just sent several forms, wait a few minutes first.',
  },
} as const;
export type SystemPageKind = keyof typeof SYSTEM_PAGES;

export function isSystemPageKind(slug: string): slug is SystemPageKind {
  return Object.prototype.hasOwnProperty.call(SYSTEM_PAGES, slug);
}

/**
 * PW-416: pages only a test site serves; the renderer decides when. A test
 * site's donate buttons all lead to /donate, which says donations are off.
 */
export const TEST_SITE_PAGES = {
  'donations-off': {
    slug: 'donate',
    title: 'Donations are off',
    heading: 'Donations are off on this test site',
    body: 'This site was made to test CampaignSites and is not a real campaign, so it takes no donations and links to no donation page.',
  },
} as const;
export type TestSitePageKind = keyof typeof TEST_SITE_PAGES;
/** Every page the renderer serves without a page row in the site. */
export type RendererPageKind = SystemPageKind | TestSitePageKind;

export function rendererPage(kind: RendererPageKind): { slug: string; title: string; heading: string; body: string } {
  return kind in TEST_SITE_PAGES ? TEST_SITE_PAGES[kind as TestSitePageKind] : { slug: kind, ...SYSTEM_PAGES[kind as SystemPageKind] };
}

export function SystemContent({ kind, lang }: { kind: RendererPageKind; lang?: string }) {
  const p = rendererPage(kind);
  return (
    <Section type="system" variant={kind} lang={lang}>
      <SectionHead as="h1" heading={p.heading} />
      <div className="cs-prose">
        <p>{p.body}</p>
        <p>
          <a href="/">Back to the home page</a>
        </p>
      </div>
    </Section>
  );
}
