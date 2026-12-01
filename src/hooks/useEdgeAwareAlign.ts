import { useLayoutEffect, useState, type RefObject } from 'react';

export type PanelAlign = 'left' | 'right';

const EDGE_GAP = 12;

/** Flips a dropdown panel to the other side of its trigger when it would run past the viewport edge. */
export function useEdgeAwareAlign(
  isOpen: boolean,
  panelRef: RefObject<HTMLElement | null>,
  preferred: PanelAlign = 'left'
): PanelAlign {
  const [align, setAlign] = useState<PanelAlign>(preferred);

  useLayoutEffect(() => {
    if (!isOpen) {
      setAlign(preferred);
      return;
    }

    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (align === 'left' && rect.right > window.innerWidth - EDGE_GAP) {
      setAlign('right');
    } else if (align === 'right' && rect.left < EDGE_GAP) {
      setAlign('left');
    }
  }, [isOpen, preferred, align, panelRef]);

  return align;
}
