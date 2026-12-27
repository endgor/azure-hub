import { describe, expect, it } from 'vitest';
import { samePrices, splitDueRegions } from './updateVmPricing';

const TODAY = '2026-12-27';

describe('splitDueRegions', () => {
  it('takes the stalest third and leaves the rest', () => {
    const { due, rest } = splitDueRegions(
      new Map([
        ['a', '2026-12-26'],
        ['b', '2026-12-25'],
        ['c', '2026-12-26'],
        ['d', '2026-12-25'],
        ['e', '2026-12-26'],
        ['f', '2026-12-26']
      ]),
      TODAY
    );
    expect(due).toEqual(['b', 'd']);
    expect(rest).toEqual(['a', 'c', 'e', 'f']);
  });

  it('always takes new regions and regions three days old', () => {
    const { due, rest } = splitDueRegions(
      new Map([
        ['a', '2026-12-24'],
        ['b', '2026-12-23'],
        ['c', '2026-12-25'],
        ['new', null]
      ]),
      TODAY
    );
    expect(due).toEqual(['new', 'b', 'a']);
    expect(rest).toEqual(['c']);
  });

  it('reaches every region within three quiet nights', () => {
    const dates = new Map<string, string | null>(
      Array.from({ length: 76 }, (_, i) => [`region${i}`, '2026-12-26'])
    );
    for (const night of ['2026-12-27', '2026-12-28', '2026-12-29']) {
      for (const region of splitDueRegions(dates, night).due) dates.set(region, night);
    }
    expect([...dates.values()].every((date) => date !== '2026-12-26')).toBe(true);
  });
});

describe('samePrices', () => {
  it('ignores SKU order', () => {
    expect(samePrices({ x: [1, null, 2], y: [3] }, { y: [3], x: [1, null, 2] })).toBe(true);
  });

  it('notices changed, added and removed SKUs', () => {
    expect(samePrices({ x: [1] }, { x: [2] })).toBe(false);
    expect(samePrices({ x: [1] }, { x: [1], y: [3] })).toBe(false);
    expect(samePrices({ x: [1] }, { y: [1] })).toBe(false);
  });
});
