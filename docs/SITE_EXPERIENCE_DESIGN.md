# Campaign Site Experience — Components, Layout and Premium Design

Status: proposal · 2026-12-02 · Companion to [`PROVISIONING_WORKER_DESIGN.md`](./PROVISIONING_WORKER_DESIGN.md)

## 1. The rule this design keeps

The AI never writes markup, styles or layout code. It produces a `SiteSpec`: data that picks from
things our designers built and that our renderer draws. "Premium" therefore has to come from
**what we build into the system**: design directions, section variants, typography, imagery
handling, motion and an editor. It cannot come from asking a model to be creative with HTML.
That is a constraint, and it is also the product: every site looks designed, renders fast,
passes accessibility, and gets better when we improve the library.

## 2. Five layers

```
Design direction   "Civic Classic" · "Bold Grassroots" · "Modern Minimal" · "Hometown" · …
   │  bundles ↓ defaults for everything below
Theme tokens       color scales · type pairing + scale · radius · density · motion level · image treatment
   │
Global chrome      header/nav variant · announcement bar · mobile donate bar · legal footer (fixed)
   │
Sections           hero · issues · bio · donate · volunteer · events · endorsements · …  (each with variants)
   │  built from ↓ (internal only, never in the spec)
Primitives         Button · Heading · Text · Media · Card · Grid · Stack · Icon · FormField
```

| Layer | Who authors it | Where it lives | What the AI may choose |
|---|---|---|---|
| Direction | Our designers | `packages/site-components/directions` | Which direction (from a list) |
| Tokens | Designers set the bounds; campaigns or the parent org set values | Release `theme` | Values within those bounds; nothing when the parent org locks the brand |
| Chrome | Designers | components | Variants, nav items |
| Sections | Designers (layout); AI or staff (content) | components + `SiteSpec` | Section type, variant, order, copy |
| Primitives | Engineers | components | Nothing |

### Packages

- **`packages/site-spec`:** zod schemas for every section and variant, theme tokens, per-variant
  field limits, a spec version and migrations. This is the single contract between the AI, the
  editor and the renderer.
- **`packages/site-components`:** React components for the primitives, sections and chrome, plus
  the theme engine. The `apps/sites` renderer and the editor preview in `apps/web` both use it, so
  the preview is pixel-identical to the live site. It must stay compatible with `apps/web`'s
  React 18 / Next 14 until those are upgraded.

## 3. How a section is defined

Each section type has a content schema, a set of **variants** (layouts designed by our
designers) and a few **style knobs**. Every variant declares field limits, so copy can never break
the layout:

```ts
// packages/site-spec/sections/hero.ts (sketch)
export const hero = defineSection({
  type: 'hero',
  variants: {
    statement:     { headline: [20, 70],  subhead: [0, 160], media: 'none' },
    splitPortrait: { headline: [20, 60],  subhead: [40, 180], media: 'portrait' },     // cut-out candidate photo
    fullBleed:     { headline: [15, 50],  subhead: [0, 120],  media: 'landscape|video' },
    collage:       { headline: [20, 60],  subhead: [0, 140],  media: 'gallery:3-5' },
    countdown:     { headline: [15, 50],  subhead: [0, 120],  media: 'optional', needs: ['electionDate'] },
  },
  content: z.object({
    eyebrow: z.string().max(40).optional(),
    headline: z.string(),
    subhead: z.string().optional(),
    media: mediaRef.optional(),
    primaryCta: cta,                 // targets: donate | volunteer | page | anchor
    secondaryCta: cta.optional(),
  }),
  style: {
    background: ['surface', 'brand', 'brandDeep', 'image'],
    align: ['start', 'center'],
  },
});
```

At render time each variant is one React component. It reads only tokens (no hard-coded colors,
fonts or spacing) and the section's content. Shared behavior lives in primitives: responsive
images, focus states, reduced motion, RTL safety and analytics hooks.

**Versioning.** Each release records `specVersion` and the components version. Schema changes
ship with a migration function. The renderer keeps the previous component major available, so
rolling back to an old release still renders exactly what was approved.

## 4. What we can offer: section catalog

Launch set (M1) and later additions. Every section has 2–5 variants; the hero has the most.

| Section | Purpose | Example variants | Data source | Phase |
|---|---|---|---|---|
| Hero | First impression and main call to action | statement · split portrait · full-bleed photo/video · collage · countdown | AI / staff + photos | M1 |
| Bio / story | Who the candidate is | long-form with pull quotes · timeline · photo-led | brief | M1 |
| Issues | Platform | card grid · icon list · accordion · issue detail page | brief | M1 |
| Donate CTA | Revenue | band · amount ladder · split with photo | donation integration | M1 |
| Volunteer / sign-up form | List growth | inline · split · modal trigger | platform form backend → CRM | M1 |
| Endorsements | Social proof | logo wall · quote carousel · featured endorser | staff | M1 |
| Voting info | Turnout | plan-your-vote checklist · key dates | **official sources only** (config + links to state election office / vote.gov), never AI text | M1 |
| Contact | Reach the campaign | simple · split with map | staff | M1 |
| FAQ | Objection handling | accordion | AI / staff | M1 |
| Stats / by the numbers | Credibility | counters · cards | staff | M2 |
| News / press | Earned media | card list · featured story · press kit | staff | M2 |
| Video | Story | featured · gallery (privacy-enhanced embeds from allow-listed hosts) | staff | M2 |
| Events | Field | list · calendar · map | staff now; events platform integration later | M2 |
| Testimonials | Voter voices | quote grid · story cards | staff (verified people only) | M2 |
| Donation goal | Urgency | progress bar ("$41k of $50k") | processor integration totals only, never typed in | M4 |
| Merch / store link | Revenue | product tiles linking out | staff | M4 |

**Global chrome:** header variants (solid, transparent over hero, centered logo), a persistent
Donate button, an announcement bar ("Early voting starts Oct 21"), a sticky mobile donate bar, a
language toggle (when multilingual), and the fixed legal footer (disclaimer, privacy,
accessibility statement).

**Page types:** home, about, issues (index + detail), events, news, get involved, donate
landing, contact, privacy, accessibility statement, plus localized copies (M4).

**Forms** need a backend the platform owns. Submissions go to a renderer endpoint with bot
protection, explicit consent capture (email and SMS opt-in are separate checkboxes), storage, and
sync to the CRM (M4). The AI cannot add form fields: field sets are per variant.

## 5. How the experience becomes premium

1. **Design directions, not one theme.** Our designers create 4–6 complete directions. Each
   bundles a type pairing, color treatment, image treatment, motion level and default variants
   per section. A direction is coherent on its own; choosing one is like choosing an agency's
   house style. The parent org can lock a direction or brand, for example a state party
   standardizing its county sites.
2. **A color system that cannot fail.** Brand colors are expanded into perceptual (OKLCH) scales,
   with contrast checked for every text/background pairing the components use. A campaign's neon
   brand color still produces an accessible, good-looking site. Party-neutral palettes are
   available for nonpartisan or ballot-measure sites.
3. **Typography.** Curated, self-hosted variable-font pairings (display + text), a fluid type
   scale, and proper line lengths. No arbitrary font uploads in the standard tier (performance,
   licensing). Custom brand fonts are a premium entitlement and go through license and format checks.
4. **Photography makes or breaks it.** An image pipeline: focal-point cropping for every
   aspect ratio the variants need, background removal for "split portrait" candidate cut-outs,
   brand duotone and grade treatments so mismatched campaign photos look consistent, and
   responsive AVIF/WebP. Onboarding asks for photos with clear guidance. **No AI-generated images
   of people, ever.** Synthetic voters or candidates on a political site are deceptive, and several
   US states regulate synthetic media in political communications. AI may suggest crops and
   treatments only.
5. **Composition rules.** A "composition lint" applies layout rules our designers write: alternate
   section backgrounds, never two image-heavy sections back to back, a donate CTA within the first
   two viewports on mobile, the hero variant matched to the available media, a section count per
   page within a range. The generator picks the order and variants inside these rules, and the
   editor warns (but allows) when staff break one.
6. **Motion with restraint.** Scroll reveals, a hero entrance, and number counters at the
   direction's motion level, all off when the visitor prefers reduced motion. View transitions
   between pages where supported.
7. **Fast is premium.** Performance budgets per page (LCP < 2.5s on a mid-range phone over 4G,
   CLS < 0.1, a minimal JS bundle). Sections render on the server; only interactive parts
   (forms, carousels, toggle) ship JavaScript. Pages are served from cache.
8. **Copy that fits.** Per-variant length limits make the AI write to the layout, and an
   "art direction" step chooses variants and order before copy is written. Staff can ask the
   editor to "tighten", "make more urgent" or "translate" a single section; the result is still
   validated against the schema.
9. **An editor that feels like the site.** Live, pixel-identical preview; inline text editing;
   switch a section's variant without losing content; drag to reorder; per-section "regenerate";
   device preview; undo. Edits still go through audit and release, so compliance rules hold.
10. **Share-ready.** Branded Open Graph images per page (generated from the theme), structured data
    (Person, Event, Organization), sitemap, and good link previews in texts and social posts. For
    campaigns, link previews are a primary channel.
11. **Quality gates on our side.** Every variant is checked in a variant gallery against each
    direction and extreme token sets, with visual regression screenshots, axe and Lighthouse in CI.
    A broken variant is caught before any campaign ships it.

### Premium as a product tier

| Capability | Starter | Growth | Enterprise / party |
|---|---|---|---|
| Directions | 2 | all | all + custom direction for the party |
| Section variants | core | all | all |
| Custom domain | 1 (Domain Connect or manual) | 3 | unlimited |
| Image pipeline (cut-outs, treatments) | basic crops | full | full |
| Custom brand fonts | — | — | ✓ |
| Multilingual | — | 1 extra language | ✓ |
| Experiments (headline / ask) | — | ✓ | ✓ |
| Brand lock across child orgs | — | — | ✓ |
| Human design review before launch | — | add-on | included |

The numbers are a starting proposal for decision D5. Entitlements are data checked at admission
and in the editor (PW-409).

## 6. Who builds what

- **Product designer (needed):** directions, variant designs, composition rules, photo guidance.
  This is the critical path for "premium"; engineering cannot substitute for it.
- **Engineering:** spec and components packages, theme engine, renderer, image pipeline, editor,
  forms backend, QA harness.
- **AI pipeline:** art direction (pick direction, variants and order), copy within limits,
  section rewrites. Never layout or code.
