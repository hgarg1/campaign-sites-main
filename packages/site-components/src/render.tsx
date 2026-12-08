import type { ReactNode } from 'react';
import { siteNav, type Page, type PageSection, type SectionOf, type SectionType, type SiteSpec } from '@campaignsites/site-spec';
import { AnnouncementBar, Footer, Header, MobileDonateBar } from './chrome';
import { defaultSiteContext, SiteContextProvider, type SiteContextValue } from '#site-context';
import { LayoutView } from './layouts';
import { BioSection, EndorsementsSection, TestimonialsSection } from './sections/story';
import { HeroSection } from './sections/hero';
import { IssuesSection } from './sections/issues';
import { DonateSection, DonationGoalSection, MerchSection, SignupSection } from './sections/action';
import { ContactSection, FaqSection, StatsSection, VotingInfoSection } from './sections/info';
import { EventsSection, NewsSection, VideoSection } from './sections/media';
import { SupporterWallSection } from './sections/community';
import { ENGAGE_VIEWS } from './sections/engage';
import { buildTheme, type Theme } from './theme';
import { LegalContent, type LegalPageKind } from './legal';
import { rendererPage, SystemContent, type RendererPageKind } from './system-pages';

/**
 * PW-218: one view per section type. The mapped type makes a section type
 * without a view a compile error, the component half of the capability
 * registry (`CAPABILITIES` in site-spec is the other).
 */
export const SECTION_VIEWS: { [T in SectionType]: (props: { section: SectionOf<T> }) => ReactNode } = {
  hero: HeroSection,
  bio: BioSection,
  issues: IssuesSection,
  donate: DonateSection,
  signup: SignupSection,
  endorsements: EndorsementsSection,
  votingInfo: VotingInfoSection,
  contact: ContactSection,
  faq: FaqSection,
  stats: StatsSection,
  news: NewsSection,
  video: VideoSection,
  events: EventsSection,
  testimonials: TestimonialsSection,
  donationGoal: DonationGoalSection,
  merch: MerchSection,
  supporterWall: SupporterWallSection,
  ...ENGAGE_VIEWS,
};

export function SectionView({ section }: { section: PageSection }) {
  if (section.type === 'layout') return <LayoutView section={section} />;
  const View = SECTION_VIEWS[section.type] as (props: { section: PageSection }) => ReactNode;
  return <View section={section} />;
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
    live: {},
    ...context,
  };
  return (
    <SiteContextProvider value={value}>
      {inlineTheme && <style dangerouslySetInnerHTML={{ __html: t.css }} />}
      <div
        className="cs-site"
        data-direction={spec.theme.direction}
        data-allow-dark={spec.theme.allowDark || undefined}
        data-edge={spec.theme.edge && spec.theme.edge !== 'straight' ? spec.theme.edge : undefined}
        data-texture={spec.theme.texture && spec.theme.texture !== 'none' ? spec.theme.texture : undefined}
      >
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

/** Where a sent form lands (PW-116), for sites that do not define their own page; on a test site, also /donate (PW-416). */
export function SiteSystemPage({ kind, ...frame }: FrameProps & { kind: RendererPageKind }) {
  return (
    <SiteFrame {...frame} current={`/${rendererPage(kind).slug}`}>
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
