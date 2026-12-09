import type { ReactNode } from 'react';
import type { SiteSpec } from '@campaignsites/site-spec';
import { Section, SectionHead } from './primitives';

/**
 * PW-104: every site has a privacy notice and an accessibility statement, and
 * the footer always links to both. The spec cannot remove them. A site that
 * defines its own page at the same slug replaces the standard text.
 *
 * The wording is the platform's, not generated: it describes only what the
 * platform actually does (see apps/sites forms handling, PW-116). Counsel
 * should review it before launch.
 */

export const LEGAL_PAGES = {
  privacy: { title: 'Privacy notice', label: 'Privacy' },
  accessibility: { title: 'Accessibility statement', label: 'Accessibility' },
} as const;
export type LegalPageKind = keyof typeof LEGAL_PAGES;

/** The footer links that are always rendered, in order. */
export const LEGAL_LINKS = (Object.keys(LEGAL_PAGES) as LegalPageKind[]).map((kind) => ({
  label: LEGAL_PAGES[kind].label,
  href: `/${kind}`,
}));

export function isLegalPageKind(slug: string): slug is LegalPageKind {
  return Object.prototype.hasOwnProperty.call(LEGAL_PAGES, slug);
}

/** Where people can reach the campaign: the site's contact email, else the first contact section's. */
export function campaignContactEmail(spec: SiteSpec): string | undefined {
  if (spec.site.contactEmail) return spec.site.contactEmail;
  for (const page of spec.pages) {
    for (const s of page.sections) if (s.type === 'contact' && s.content.email) return s.content.email;
  }
  return undefined;
}

function ContactLine({ spec, what }: { spec: SiteSpec; what: string }) {
  const email = campaignContactEmail(spec);
  return email ? (
    <p>
      {what} Email <a href={`mailto:${email}`}>{email}</a>.
    </p>
  ) : (
    <p>{what} Use the contact details on this site.</p>
  );
}

function H({ children }: { children: ReactNode }) {
  return <h2 className="cs-h3">{children}</h2>;
}

function Privacy({ spec }: { spec: SiteSpec }) {
  const name = spec.site.name;
  return (
    <>
      <p>
        This site belongs to {name}. CampaignSites hosts it for the campaign. This notice explains what the site
        collects and what happens to it.
      </p>
      <H>What you give us</H>
      <p>
        When you fill in a form on this site, the campaign receives what you typed (for example your name, email
        address, phone number, ZIP code, interests or message). We store the consent wording you agreed to and the
        time you agreed with it. We only send you text messages if you separately ask for them.
      </p>
      <H>What is collected automatically</H>
      <p>
        Like any website, the servers that deliver this site process your IP address and browser details to send you
        pages and to protect the site from abuse. To limit automated form spam we keep a one-way hash of your IP
        address with each form submission, not the address itself. To keep pages fast we measure how quickly they load,
        as anonymous figures with no cookies. This site sets no advertising or tracking cookies.
      </p>
      <H>Donations</H>
      <p>
        Donate buttons take you to the campaign’s payment processor. What you enter there is covered by that
        processor’s own privacy policy.
      </p>
      <H>Your choices</H>
      <p>
        You can ask the campaign to stop emailing or texting you at any time. To see, correct or delete what you
        have given the campaign, contact the campaign.
      </p>
      <ContactLine spec={spec} what="Questions about this notice?" />
    </>
  );
}

function Accessibility({ spec }: { spec: SiteSpec }) {
  return (
    <>
      <p>
        {spec.site.name} wants everyone to be able to use this site. It aims to meet the Web Content Accessibility
        Guidelines (WCAG) 2.2 at level AA.
      </p>
      <H>What we do</H>
      <p>
        The site is built from components whose colors are checked so text keeps enough contrast against its
        background. They work with a keyboard, always show where focus is, and stop animating when your device asks
        for reduced motion. The campaign is asked to describe every meaningful image.
      </p>
      <H>Known limits</H>
      <p>
        Pages on other sites that this site links to, such as donation pages and embedded videos, are run by others
        and may not meet the same standard.
      </p>
      <ContactLine spec={spec} what="Found something hard to use? Tell us and we will fix it or get you the information another way." />
    </>
  );
}

export function LegalContent({ spec, kind }: { spec: SiteSpec; kind: LegalPageKind }) {
  return (
    <Section type="legal" variant={kind} lang={spec.site.locale.startsWith('en') ? undefined : 'en-US'}>
      <SectionHead as="h1" heading={LEGAL_PAGES[kind].title} />
      <div className="cs-prose">{kind === 'privacy' ? <Privacy spec={spec} /> : <Accessibility spec={spec} />}</div>
    </Section>
  );
}
