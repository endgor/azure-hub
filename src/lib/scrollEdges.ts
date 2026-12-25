export interface ScrollEdges {
  left: boolean;
  right: boolean;
}

/** Zoomed and high-density screens report fractional positions that never quite reach the end. */
const TOLERANCE = 2;

/** Which sides of a horizontal scroller still have content hidden past them. */
export function getScrollEdges({
  scrollLeft,
  clientWidth,
  scrollWidth
}: Pick<HTMLElement, 'scrollLeft' | 'clientWidth' | 'scrollWidth'>): ScrollEdges {
  return {
    left: scrollLeft > TOLERANCE,
    right: scrollWidth - clientWidth - scrollLeft > TOLERANCE
  };
}
