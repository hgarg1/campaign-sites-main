import type { ReactNode } from 'react';
import { siteNav, type Page, type PageSection, type SiteSpec } from '@campaignsites/site-spec';
import { AnnouncementBar, Footer, Header, MobileDonateBar } from './chrome';
import { defaultSiteContext, SiteContextProvider, type SiteContextValue } from '#site-context';
import { LayoutView } from './layouts';
import { BioSection, EndorsementsSection, TestimonialsSection } from './sections/story';
import { HeroSection } from './sections/hero';
import { IssuesSection } from './sections/issues';
import { DonateSection, DonationGoalSection, MerchSection, SignupSection } from './sections/action';
import { ContactSection, FaqSection, StatsSection, VotingInfoSection } from './sections/info';
import { EventsSection, NewsSection, VideoSection } from './sections/media';
import { buildTheme, type Theme } from './theme';
import { LegalContent, type LegalPageKind } from './legal';
import { SystemContent, type SystemPageKind } from './system-pages';

export function SectionView({ section }: { section: PageSection }) {
  switch (section.type) {
    case 'hero':
      return <HeroSection section={section} />;
    case 'bio':
      return <BioSection section={section} />;
    case 'issues':
      return <IssuesSection section={section} />;
    case 'donate':
      return <DonateSection section={section} />;
    case 'signup':
      return <SignupSection section={section} />;
    case 'endorsements':
      return <EndorsementsSection section={section} />;
    case 'votingInfo':
      return <VotingInfoSection section={section} />;
    case 'contact':
      return <ContactSection section={section} />;
    case 'faq':
      return <FaqSection section={section} />;
    case 'stats':
      return <StatsSection section={section} />;
    case 'news':
      return <NewsSection section={section} />;
    case 'video':
      return <VideoSection section={section} />;
    case 'events':
      return <EventsSection section={section} />;
    case 'testimonials':
      return <TestimonialsSection section={section} />;
    case 'donationGoal':
      return <DonationGoalSection section={section} />;
    case 'merch':
      return <MerchSection section={section} />;
    case 'layout':
      return <LayoutView section={section} />;
  }
}

export interface SiteRootProps {
  spec: SiteSpec;
  theme?: Theme;
  context?: Partial<SiteContextValue>;
  children: ReactNode;
  /** Inline the theme stylesheet (true for standalone renders; the app may hoist it instead). */
  inlineTheme?: boolean;
}

/** Theme scope and site context. Everything a section needs comes from here. */
export function SiteRoot({ spec, theme, context, children, inlineTheme = true }: SiteRootProps) {
  const t = theme ?? buildTheme(spec.theme);
  const value: SiteContextValue = {
    ...defaultSiteContext,
    candidateName: spec.site.candidateName,
    donateUrl: spec.integrations.donateUrl,
    refcode: spec.integrations.refcode,
    volunteerHref: spec.integrations.volunteerHref,
    treatment: spec.theme.imageTreatment,
    ...context,
  };
  return (
    <SiteContextProvider value={value}>
      {inlineTheme && <style dangerouslySetInnerHTML={{ __html: t.css }} />}
      <div className="cs-site" data-direction={spec.theme.direction} data-allow-dark={spec.theme.allowDark || undefined}>
        {children}
      </div>
    </SiteContextProvider>
  );
}

type FrameProps = { spec: SiteSpec; theme?: Theme; context?: Partial<SiteContextValue> };

/** The chrome every page shares: skip link, announcement, header, footer, mobile donate bar. */
export function SiteFrame({ spec, theme, context, children, current }: FrameProps & { children: ReactNode; current?: string }) {
  const { chrome } = spec;
  return (
    <SiteRoot spec={spec} theme={theme} context={context}>
      <a className="cs-skip" href="#main">
        Skip to content
      </a>
      {chrome.announcement && <AnnouncementBar bar={chrome.announcement} />}
      <Header header={chrome.header} name={spec.site.name} office={spec.site.office} items={siteNav(spec)} current={current} />
      <main id="main">{children}</main>
      <Footer footer={chrome.footer} name={spec.site.name} />
      {chrome.mobileDonateBar.enabled && <MobileDonateBar label={chrome.mobileDonateBar.label} />}
    </SiteRoot>
  );
}

/** A whole page: chrome around the page's sections. */
export function SitePage({ page, ...frame }: FrameProps & { page: Page }) {
  return (
    <SiteFrame {...frame} current={`/${page.slug}`}>
      {page.sections.map((s, i) => (
        <SectionView key={s.id ?? i} section={s} />
      ))}
    </SiteFrame>
  );
}

/** Where a sent form lands (PW-116), for sites that do not define their own page. */
export function SiteSystemPage({ kind, ...frame }: FrameProps & { kind: SystemPageKind }) {
  return (
    <SiteFrame {...frame} current={`/${kind}`}>
      <SystemContent kind={kind} />
    </SiteFrame>
  );
}

/** The standard privacy or accessibility page, for sites that do not define their own. */
export function SiteLegalPage({ kind, ...frame }: FrameProps & { kind: LegalPageKind }) {
  return (
    <SiteFrame {...frame} current={`/${kind}`}>
      <LegalContent spec={frame.spec} kind={kind} />
    </SiteFrame>
  );
}
