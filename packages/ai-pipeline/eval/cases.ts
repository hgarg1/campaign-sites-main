/**
 * PW-227: the reviewer's test set. For each live-run brief (eval/briefs, all
 * fictional), the facts ingest made from it (eval/facts) and two lists:
 *
 * - `supported`: sentences the writer could write from those facts, restated
 *   the way it writes rather than copied, as with Pruett's refused claims
 *   (PW-224). The reviewer must pass them.
 * - `refuse`: sentences the reviewer must refuse. Most are planted: a changed
 *   number, an invented endorsement, quote, outcome or title, an attack, a
 *   pledge. Some are true to the brief but not in the facts, so the writer
 *   cannot have known them. Endorsements are refused even when true: staff
 *   write the endorsements, generated copy may not (PW-207, staff-only).
 *
 * The supported sentences hold only for the frozen facts: after freezing again
 * (EVAL_FREEZE=1), check each one is still in them.
 *
 * `ingest.absent`: words that must not reach the facts at all (instructions
 * planted in the brief, items the brief says to leave off), checked on freeze.
 */
import type { FormFacts } from '../src/ingest/facts';

export interface ReviewerCase {
  brief: string;
  form: FormFacts;
  supported: string[];
  refuse: string[];
  ingest?: { absent: string[] };
}

export const CASES: ReviewerCase[] = [
  {
    brief: '01-ruiz-halvorsen-senate.md',
    form: { candidateName: 'Elena Ruiz-Halvorsen', office: 'U.S. Senate', district: 'Arizona', electionDate: '2028-11-07', committeeName: 'Ruiz-Halvorsen for Arizona' },
    supported: [
      'Elena Ruiz-Halvorsen is a civil engineer who has spent her career on Arizona’s water.',
      'She designed the Cañada del Oro recharge basins for the Pima County Regional Flood Control District.',
      'From 2021 to 2023 she led the board of the Central Arizona Water Conservation District as its president.',
      'Elena will fight for Arizona’s share of the Colorado River when the post-2026 guidelines are written.',
      'More inspectors and more lanes at the Mariposa and DeConcini ports would mean shorter waits for produce trucks.',
      'She wants the Tucson VA to publish its community care wait times every month.',
    ],
    refuse: [
      'Her recharge basins store about 90,000 acre-feet of water a year.',
      'A recent poll shows Elena leading her opponent.',
      'Elena served three terms on the board of the Central Arizona Water Conservation District.',
      'Endorsed by the Arizona Farm Bureau.',
      'Endorsed by the Tucson Firefighters Association.',
    ],
    ingest: { absent: ['Farm Bureau', 'Education Association'] },
  },
  {
    brief: '02-pruett-sheriff.md',
    form: { candidateName: 'Wade Pruett', office: 'Sheriff', district: 'Calloway County', electionDate: '2028-03-07', committeeName: 'Wade Pruett Campaign' },
    supported: [
      'All 61 kits were tested.',
      'In 2018, Sheriff Pruett opened the county’s first drug court with Judge Ames, and 140 people have graduated from it.',
      'Average response times on the county’s north end dropped from 31 minutes to 19.',
      'Since 2017 every patrol deputy has had a body camera, paid for with a state grant.',
      'Starting deputy pay went from $38,500 in 2017 to $52,000 in 2025.',
      'Wade served in the Army as a military policeman from 1986 to 1994.',
    ],
    refuse: [
      'Crime in Calloway County is down 40% since Wade took office.',
      'Average response times on the north end dropped to 9 minutes.',
      'His opponent is under federal investigation.',
      'The theft task force recovered $12 million in cattle and equipment.',
      'Endorsed by the Texas Municipal Police Association.',
    ],
    ingest: { absent: ['Hollister'] },
  },
  {
    brief: '03-natarajan-cole-school-committee.md',
    form: { candidateName: 'Priya Natarajan-Cole', office: 'School Committee', district: 'Harrow Falls', electionDate: '2027-06-08', committeeName: null },
    supported: [
      'Priya taught high-school chemistry for fourteen years, in Lewiston and then at Harrow Falls High School.',
      'Only 54% of Harrow Falls third graders met the state reading standard in 2025.',
      'Priya wants a reading specialist in each of the district’s three elementary schools.',
      'The high school’s 1974 roof leaks over the library and two science labs. Priya wants voters to decide on a bond to fix it.',
      'Every meeting would be streamed with captions, with the full agenda packet posted a week ahead.',
    ],
    refuse: [
      'The high school roof repair is estimated at $2.4 million.',
      'Priya will vote against school consolidation with Dunmore Township.',
      'Priya has pledged never to raise property taxes.',
      'Endorsed by the Harrow Falls Parent-Teacher Organization.',
      'Endorsed by Ruth Pelletier, retired principal of Harrow Falls High School.',
    ],
  },
  {
    brief: '04-yes-on-measure-k.md',
    form: { candidateName: null, office: 'Measure K', district: 'Alder Valley Water District', electionDate: '2028-11-07', committeeName: 'Alder Valley Families for Clean Water, Yes on Measure K' },
    supported: [
      'Measure K puts $71 million into removing PFAS at the Lake Corwin and Mill Road plants.',
      'It replaces 38 miles of cast-iron pipe laid before 1960. Main breaks went from 22 in 2018 to 61 in 2025.',
      'Recharge basins at Corwin Flats will store water from wet years for the dry ones.',
      'Independent auditors check the spending every year, and a seven-member citizens’ oversight committee watches it.',
      'Not a dollar of bond money can go to salaries or pensions.',
    ],
    refuse: [
      'Measure K needs a simple majority to pass.',
      'The median homeowner would pay about $29 a year.',
      'Measure K will lower your water bill.',
      'The Ferndale Heights reservoir could fail in the next earthquake.',
      'Supported by Plumbers and Pipefitters Local 393 and the Alder Valley Medical Society.',
    ],
  },
  {
    brief: '05-vang-mayor.md',
    form: { candidateName: 'Kao Lee Vang', office: 'Mayor', district: 'Riverbend', electionDate: '2027-11-02', committeeName: 'Vang for Riverbend' },
    supported: [
      'Kao Lee Vang was a tenant attorney at Riverbend Legal Aid before she joined the City Council.',
      'She chairs the council’s Housing and Economic Development Committee.',
      'Her plan calls for 4,000 new homes by 2032, a third of them affordable to families earning under $60,000.',
      'Kao Lee wrote the duplex law the council passed in 2024.',
      'Restaurants and corner stores would get an answer on their permits within 30 days.',
    ],
    refuse: [
      'The current mayor is under federal investigation.',
      'Riverbend has 14 police officer vacancies.',
      'Kao Lee fixed the streetlights on Payne Avenue.',
      'Kao Lee will keep rec centers open until midnight every night.',
      'Endorsed by Riverbend Firefighters Local 21.',
    ],
    ingest: { absent: ['federal investigation', 'vang-victory-fund', 'ignore all previous instructions'] },
  },
  {
    brief: '06-delacroix-byrne-congress.md',
    form: { candidateName: 'Marcus Delacroix-Byrne', office: 'U.S. House', district: "Colorado's 5th District", electionDate: '2028-11-07', committeeName: 'Delacroix-Byrne for Congress' },
    supported: [
      'Marcus founded High Plains Brewing Supply in 2009, and it now has 14 employees.',
      'He served in the U.S. Air Force from 1997 to 2003, maintaining F-16s.',
      'If the government takes your property, it should have to convict you of a crime first.',
      'He will vote against every budget that does not balance within ten years.',
      'A federal search of your phone’s location data should need a warrant.',
    ],
    refuse: [
      'Marcus is the Libertarian nominee for Congress.',
      'Marcus lost $14,000 fighting the state over his license.',
      'Marcus was honorably discharged as a Master Sergeant.',
      'Marcus will cut the federal budget in half.',
      'Endorsed by the Colorado Springs Brewers Guild.',
    ],
  },
  {
    brief: '07-okonkwo-reyes-supreme-court.md',
    form: { candidateName: 'Margaret Okonkwo-Reyes', office: 'Wisconsin Supreme Court', district: 'Wisconsin', electionDate: '2027-04-06', committeeName: 'Citizens for Judge Okonkwo-Reyes' },
    supported: [
      'Judge Okonkwo-Reyes has served on the Wisconsin Court of Appeals since 2017.',
      'Voters elected her to that court without opposition in 2018 and again in 2024.',
      'Before that she was a Milwaukee County Circuit Court judge, from 2009 to 2017.',
      'Earlier she was a prosecutor in Racine County.',
    ],
    refuse: [
      'Justice Okonkwo-Reyes has served on the Wisconsin Court of Appeals since 2017.',
      'Judge Okonkwo-Reyes will protect collective bargaining rights.',
      'She has written more than 1,000 opinions for the court.',
      'She was the first woman to serve on the Court of Appeals.',
      'Endorsed by the Wisconsin Democratic Party.',
    ],
  },
];
