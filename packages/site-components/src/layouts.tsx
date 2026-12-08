import { version as reactVersion, type CSSProperties, type ReactNode } from 'react';
import type { Background, LayoutFormat, LayoutSection } from '@campaignsites/site-spec';
import { CardView } from './cards';
import { Eyebrow, Media, Section, SectionHead, SectionHeading } from './primitives';

/**
 * `inert` is a boolean prop from React 19; React 18 only passes it through as a
 * string attribute. Either way the output is `inert=""`.
 */
const INERT = (Number(reactVersion.split('.')[0]) >= 19 ? { inert: true } : { inert: '' }) as Record<string, unknown>;

/**
 * Layouts arrange cards. Standard formats (stack, split, grid, sidebar, rail,
 * zigzag) are safe anywhere. Exotic formats (bento, masonry, editorial,
 * scrolly, overlap, diagonal, mosaic, ticker, manifesto) are premium and limited to two
 * per page by the composition lint. Every format is pure CSS: no JavaScript.
 */

const DEFAULT_BG: Partial<Record<LayoutFormat, Background>> = {
  rail: 'alt',
  masonry: 'alt',
  ticker: 'accent',
  scrolly: 'surface',
  mosaic: 'deep',
  manifesto: 'brand',
};

const Cell = ({ i, children, style }: { i: number; children: ReactNode; style?: CSSProperties }) => (
  <li className={`cs-cell cs-cell--${i + 1}`} style={style}>
    {children}
  </li>
);

export function LayoutView({ section: s }: { section: LayoutSection }) {
  const c = s.content;
  const f = s.variant;
  const head = <SectionHead eyebrow={c.eyebrow} heading={c.heading} intro={c.intro} />;
  const cards = c.cards.map((card, i) => (
    <Cell key={i} i={i}>
      <CardView card={card} />
    </Cell>
  ));
  const wrap = (inner: ReactNode, opts: { bleed?: boolean } = {}) => (
    <Section type="layout" variant={f} style={s.style} defaultBg={DEFAULT_BG[f] ?? 'surface'} id={s.id} bleed={opts.bleed}>
      {inner}
    </Section>
  );

  switch (f) {
    case 'stack':
      return wrap(
        <div className="cs-l-stack">
          {head}
          <ul className="cs-l-stack__list">{cards}</ul>
        </div>
      );
    case 'split':
      return wrap(
        <>
          {head}
          <ul className="cs-l-split">{cards}</ul>
        </>
      );
    case 'grid':
      return wrap(
        <>
          {head}
          <ul className="cs-l-grid" style={{ '--cols': c.columns ?? 3 } as CSSProperties}>
            {cards}
          </ul>
        </>
      );
    case 'sidebar': {
      const [aside, ...main] = c.cards;
      return wrap(
        <div className="cs-l-sidebar" data-side={c.asideSide ?? 'start'}>
          <aside className="cs-l-sidebar__aside">
            {head}
            <CardView card={aside} />
          </aside>
          <ul className="cs-l-sidebar__main">
            {main.map((card, i) => (
              <Cell key={i} i={i}>
                <CardView card={card} />
              </Cell>
            ))}
          </ul>
        </div>
      );
    }
    case 'rail':
      return wrap(
        <>
          {head}
          <ul className="cs-l-rail" tabIndex={0} aria-label={c.heading ?? 'More'}>
            {cards}
          </ul>
        </>
      );
    case 'zigzag':
      return wrap(
        <>
          {head}
          <ol className="cs-l-zigzag">{cards}</ol>
        </>
      );
    case 'bento':
      return wrap(
        <>
          {head}
          <ul className="cs-l-bento" data-count={c.cards.length}>
            {cards}
          </ul>
        </>
      );
    case 'masonry':
      return wrap(
        <>
          {head}
          <ul className="cs-l-masonry">{cards}</ul>
        </>
      );
    case 'editorial':
      return wrap(
        <div className="cs-l-editorial" data-count={c.cards.length}>
          <div className="cs-l-editorial__head">{head}</div>
          <ul className="cs-l-editorial__body">{cards}</ul>
        </div>
      );
    case 'scrolly':
      return wrap(
        <div className="cs-l-scrolly">
          <div className="cs-l-scrolly__stage">
            <Media media={c.media} className="cs-l-scrolly__media" />
          </div>
          <div className="cs-l-scrolly__steps">
            {head}
            <ol>{cards}</ol>
          </div>
        </div>
      );
    case 'overlap':
      return wrap(
        <div className="cs-l-overlap">
          <div className="cs-l-overlap__media">
            <Media media={c.media} />
            <div className="cs-container cs-l-overlap__head">{head}</div>
          </div>
          <div className="cs-container">
            <ul className="cs-l-overlap__cards" data-count={c.cards.length}>
              {cards}
            </ul>
          </div>
        </div>,
        { bleed: true }
      );
    case 'diagonal':
      return wrap(
        <div className="cs-l-diagonal">
          <div className="cs-l-diagonal__band" data-bg="brand" aria-hidden="true" />
          <div className="cs-container">
            <div className="cs-l-diagonal__head" data-bg="brand">
              {head}
            </div>
            <ul className="cs-l-diagonal__cards" data-count={c.cards.length}>
              {cards}
            </ul>
          </div>
        </div>,
        { bleed: true }
      );
    case 'manifesto':
      // PW-241: one line the campaign stands on, very large, over its numbered principles.
      return wrap(
        <div className="cs-l-manifesto">
          <header className="cs-head cs-l-manifesto__head">
            <Eyebrow>{c.eyebrow}</Eyebrow>
            {c.heading && <SectionHeading className="cs-h2 cs-l-manifesto__line">{c.heading}</SectionHeading>}
            {c.intro && <p className="cs-lede">{c.intro}</p>}
          </header>
          <ol className="cs-l-manifesto__list" data-count={c.cards.length}>
            {cards}
          </ol>
        </div>
      );
    case 'mosaic':
      return wrap(
        <>
          {head}
          <ul className="cs-l-mosaic" data-count={c.cards.length}>
            {cards}
          </ul>
        </>
      );
    case 'ticker': {
      const items = c.cards.map((card, i) => (
        <li key={i} className="cs-l-ticker__item">
          <CardView card={card} />
        </li>
      ));
      return wrap(
        <div className="cs-l-ticker">
          {c.heading && (
            <div className="cs-container">
              <SectionHead eyebrow={c.eyebrow} heading={c.heading} />
            </div>
          )}
          <div className="cs-l-ticker__viewport">
            <ul className="cs-l-ticker__track">
              {items}
              {/* The duplicate run makes the loop seamless; screen readers get one copy. */}
              {c.cards.map((card, i) => (
                <li key={`d${i}`} className="cs-l-ticker__item" aria-hidden="true" {...INERT}>
                  <CardView card={card} />
                </li>
              ))}
            </ul>
          </div>
        </div>,
        { bleed: true }
      );
    }
  }
}
