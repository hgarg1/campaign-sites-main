import { describe, expect, it } from 'vitest';
import { knownNumbers, numbersIn, ungroundedNumbers, votingLogistics } from '../src/audit/grounding';

describe('numbers (PW-225)', () => {
  it('reads numbers in digits and spelled out', () => {
    expect(numbersIn('In 2023 we cleared all 61 kits, $1.2 million, 31%, $186,000 and sixty-one; Twenty one.').map((t) => t.value)).toEqual([
      '2023', '61', '1.2', '31', '186000', '61', '21',
    ]);
    expect(numbersIn('Polls open 7:00 a.m., ZIP 04298, 2025–26.').map((t) => t.value)).toEqual(['7', '0', '4298', '2025', '26']);
  });

  it('finds the numbers no source gives; spelled-out numbers under ten are ordinary language', () => {
    const known = knownNumbers(['Cleared the backlog of untested rape kits (all 61) in 2023.', 'Response times went from 31 min to 19 min.', 'Two deputies ride with a clinician.', null]);
    const found = ungroundedNumbers('All 61 kits in 2023. Response times fell to 9 minutes, from thirty-one. 2 deputies, three ways to help, twelve years.', known);
    expect(found.map((t) => t.text)).toEqual(['9', 'twelve']);
    expect(ungroundedNumbers('Response fell to 9 minutes, then 9 again.', known).map((t) => t.text)).toEqual(['9']);
  });
});

describe('voting logistics (PW-226)', () => {
  const clerk = 'Election day: Tuesday, June 8, 2027. Polls open 7:00 a.m. to 8:00 p.m.';

  it('flags sentences that tell people how, when or where to register or vote', () => {
    const text = 'Make a plan to vote. Register to vote by October 10. Your polling place is the library. Absentee ballots are easy. Bring a photo ID.';
    expect(votingLogistics(text, []).map((v) => v.phrase)).toEqual(['Register to vote', 'polling place', 'Absentee', 'photo ID']);
  });

  it('lets through the campaign’s own words, exactly, and nothing near them', () => {
    expect(votingLogistics('Polls open 7:00 a.m. to 8:00 p.m.', [clerk])).toEqual([]);
    expect(votingLogistics('Polls open 7:00 a.m. to 9:00 p.m.', [clerk])).toEqual([
      { sentence: 'Polls open 7:00 a.m. to 9:00 p.m.', phrase: 'Polls open' },
    ]);
    expect(votingLogistics('Polls open 7:00 a.m. Bring a friend.', [clerk])).toEqual([]);
    expect(votingLogistics('Polls open 7:00 a.m. to 8:00.', ['Polls open 7:00 a.m. to 8:00:30 p.m.'])).toHaveLength(1);
  });

  it('leaves ordinary campaign language alone', () => {
    expect(votingLogistics('Vote for Priya on June 8. Rank me first. Every vote counts.', [])).toEqual([]);
  });
});
