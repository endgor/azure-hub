import { describe, expect, it } from 'vitest';
import { getScrollEdges } from './scrollEdges';

describe('getScrollEdges', () => {
  it('shows no edge when the content fits', () => {
    expect(getScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 400 })).toEqual({ left: false, right: false });
  });

  it('shows only the right edge before scrolling', () => {
    expect(getScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 1000 })).toEqual({ left: false, right: true });
  });

  it('shows both edges midway', () => {
    expect(getScrollEdges({ scrollLeft: 200, clientWidth: 400, scrollWidth: 1000 })).toEqual({ left: true, right: true });
  });

  it('hides the right edge at a fractional end position', () => {
    expect(getScrollEdges({ scrollLeft: 599.4, clientWidth: 400, scrollWidth: 1000 })).toEqual({ left: true, right: false });
  });

  it('ignores the negative offset of an iOS bounce', () => {
    expect(getScrollEdges({ scrollLeft: -30, clientWidth: 400, scrollWidth: 1000 }).left).toBe(false);
  });
});
