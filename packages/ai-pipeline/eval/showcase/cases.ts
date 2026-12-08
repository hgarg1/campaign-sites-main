/**
 * PW-230: the showcase set. Each live-run brief (eval/briefs, all fictional)
 * becomes a site the way a real build would make it: the wizard's template and
 * the party's starting look, the frozen facts (eval/facts) as ingest's answer,
 * and a set of photos. The photos are the illustrated placeholders the
 * templates use (silhouettes: we never generate images of people), standing
 * in for uploads of the same kind.
 *
 * `lock` gives a case a parent org's design lock (PW-106), to show the
 * builder still varies what the lock leaves open.
 */
import type { Direction, Party } from '@campaignsites/site-spec';

export type PhotoArt = 'portrait' | 'cutout' | 'rally' | 'hills' | 'mainstreet' | 'dome' | 'meeting' | 'neighborhood';

export interface ShowcasePhoto {
  art: PhotoArt;
  kind: 'portrait' | 'cutout' | 'landscape' | 'square';
  alt: string;
}

export interface ShowcaseCase {
  id: string;
  /** eval/facts/<id>.json */
  facts: string;
  name: string;
  party: Party;
  template: 'modern-campaign' | 'classic-political' | 'grassroots' | 'issue-focused';
  /** The wizard's description of the campaign (untrusted, like the brief). */
  description: string;
  photos: ShowcasePhoto[];
  lock?: { direction?: Direction; brand?: string; accent?: string };
  /** The campaign's own colors, picked in the editor (not the party's starting look). */
  ownColors?: { brand: string; accent: string };
}

const portrait = (alt: string): ShowcasePhoto => ({ art: 'portrait', kind: 'portrait', alt });
const cutout = (alt: string): ShowcasePhoto => ({ art: 'cutout', kind: 'cutout', alt });
const wide = (art: PhotoArt, alt: string): ShowcasePhoto => ({ art, kind: 'landscape', alt });

export const SHOWCASE_CASES: ShowcaseCase[] = [
  {
    id: '01-ruiz-halvorsen-senate',
    facts: '01-ruiz-halvorsen-senate.json',
    name: 'Ruiz-Halvorsen for Arizona',
    party: 'DEMOCRAT',
    template: 'modern-campaign',
    description: 'A civil engineer who has spent her career on Arizona water, running for the U.S. Senate.',
    photos: [portrait('Elena Ruiz-Halvorsen'), wide('hills', 'The Santa Catalina foothills'), wide('rally', 'Supporters in Tucson'), wide('mainstreet', 'Downtown Nogales')],
  },
  {
    id: '02-pruett-sheriff',
    facts: '02-pruett-sheriff.json',
    name: 'Wade Pruett for Sheriff',
    party: 'REPUBLICAN',
    template: 'classic-political',
    description: 'Calloway County Sheriff Wade Pruett, running for a fourth term.',
    photos: [portrait('Sheriff Wade Pruett'), wide('mainstreet', 'The Calloway County courthouse square')],
  },
  {
    id: '03-natarajan-cole-school-committee',
    facts: '03-natarajan-cole-school-committee.json',
    name: 'Priya for School Committee',
    party: 'NONPARTISAN',
    template: 'issue-focused',
    description: 'A former chemistry teacher running for the Harrow Falls School Committee.',
    photos: [portrait('Priya Natarajan-Cole'), wide('meeting', 'A school committee meeting')],
  },
  {
    id: '04-yes-on-measure-k',
    facts: '04-yes-on-measure-k.json',
    name: 'Yes on Measure K',
    party: 'NONPARTISAN',
    template: 'issue-focused',
    description: 'The committee for Measure K, a water bond for the Alder Valley Water District.',
    photos: [wide('hills', 'Lake Corwin'), wide('neighborhood', 'Homes in Ferndale Heights'), wide('dome', 'The Mill Road treatment plant')],
  },
  {
    id: '05-vang-mayor',
    facts: '05-vang-mayor.json',
    name: 'Kao Lee Vang for Mayor',
    party: 'INDEPENDENT',
    template: 'grassroots',
    description: 'Council member Kao Lee Vang, an independent, running for mayor of Riverbend.',
    photos: [cutout('Kao Lee Vang'), wide('rally', 'Neighbors at a Riverbend block party'), wide('neighborhood', 'The East Bank neighborhood'), wide('meeting', 'A community meeting')],
  },
  {
    id: '06-delacroix-byrne-congress',
    facts: '06-delacroix-byrne-congress.json',
    name: 'Delacroix-Byrne for Congress',
    party: 'LIBERTARIAN',
    template: 'grassroots',
    description: 'A small-business owner and Air Force veteran running for Congress in Colorado.',
    photos: [portrait('Marcus Delacroix-Byrne'), wide('mainstreet', 'South Tejon Street, Colorado Springs')],
  },
  {
    id: '07-okonkwo-reyes-supreme-court',
    facts: '07-okonkwo-reyes-supreme-court.json',
    name: 'Judge Okonkwo-Reyes',
    party: 'NONPARTISAN',
    template: 'classic-political',
    description: 'Court of Appeals Judge Margaret Okonkwo-Reyes, candidate for the Wisconsin Supreme Court.',
    photos: [portrait('Judge Margaret Okonkwo-Reyes'), wide('dome', 'The Wisconsin State Capitol')],
    lock: { direction: 'civic-classic' },
  },
];
