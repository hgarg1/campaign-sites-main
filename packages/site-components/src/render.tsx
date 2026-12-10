import { Fragment, type ReactNode } from 'react';
import { siteNav, variantsOf, type Page, type PageSection, type SectionOf, type SectionType, type SiteSpec } from '@campaignsites/site-spec';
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
  // ADD-14: a section this build does not know (a newer release, or a renderer rolled back)
  // draws nothing rather than failing the whole page. Publish refuses such a release first.
  if (!variantsOf(section.type).includes(section.variant)) {
    console.error(`[render] unknown section ${String(section.type)}.${String(section.variant)}: not drawn`);
    return null;
  }
  if (section.type === 'layout') return <LayoutView section={section} />;
  const View = SECTION_VIEWS[section.type] as ((props: { section: PageSection }) => ReactNode) | undefined;
  if (!View) {
    console.error(`[render] no view for section ${String(section.type)}: not drawn`);
    return null;
  }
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
        // SEO-5: the page's language, for search engines, screen readers and hyphenation.
        lang={spec.site.locale}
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
        {spec.site.locale === 'es-US' ? 'Saltar al contenido' : 'Skip to content'}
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
/** SEO-13: ends the first section's claim on the page's h1, whether or not it used it. */
function EndLead({ lead }: { lead: { pending: boolean } }) {
  lead.pending = false;
  return null;
}

/**
 * SEO-13: every page has one h1. A hero holds it; on a page that opens with
 * another section, that section's heading is promoted to h1 (same look); a page
 * whose first section has no heading gets its title as a quiet h1.
 */
export function SitePage({ page, ...frame }: FrameProps & { page: Page }) {
  const first = page.sections[0];
  const heading = first && first.type !== 'hero' ? (first.content as { heading?: unknown }).heading : undefined;
  const promote = typeof heading === 'string' && heading.trim() !== '';
  const lead = { pending: promote };
  return (
    <SiteFrame {...frame} context={{ ...frame.context, lead }} current={`/${page.slug}`}>
      {first && first.type !== 'hero' && !promote && (
        <div className="cs-container">
          <h1 className="cs-page-title">{page.title}</h1>
        </div>
      )}
      {page.sections.map((s, i) => (
        <Fragment key={s.id ?? i}>
          <SectionView section={s} />
          {i === 0 && <EndLead lead={lead} />}
        </Fragment>
      ))}
    </SiteFrame>
  );
}

/** Where a sent form lands (PW-116), for sites that do not define their own page; on a test site, also /donate (PW-416). */
export function SiteSystemPage({ kind, ...frame }: FrameProps & { kind: RendererPageKind }) {
  return (
    <SiteFrame {...frame} current={`/${rendererPage(kind).slug}`}>
      {/* SEO-5: platform text is English; on a Spanish site it says so. */}
      <SystemContent kind={kind} lang={frame.spec.site.locale.startsWith('en') ? undefined : 'en-US'} />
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
