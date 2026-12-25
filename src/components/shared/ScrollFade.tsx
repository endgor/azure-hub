import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getScrollEdges, type ScrollEdges } from '@/lib/scrollEdges';

interface ScrollFadeProps {
  children: ReactNode;
  /** Classes for the outer box, such as margins */
  className?: string;
  /** Puts the content on the raised card that data tables share */
  surface?: boolean;
}

const EDGE =
  'absolute inset-y-0 w-8 from-slate-900/[0.16] to-transparent transition-opacity duration-200 dark:from-black/70';

/** Sideways scroll container that shades an edge while more content is hidden past it. */
export default function ScrollFade({ children, className = '', surface = false }: ScrollFadeProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ left: false, right: false });

  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;

    const update = () => {
      const next = getScrollEdges(scroller);
      setEdges((current) => (current.left === next.left && current.right === next.right ? current : next));
    };

    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    observer.observe(content);

    return () => {
      scroller.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, []);

  return (
    <div className={`relative ${surface ? 'surface' : ''} ${className}`}>
      <div ref={scrollerRef} className={`overflow-x-auto ${surface ? 'rounded-[inherit] p-2' : ''}`}>
        {/* Grows with the table, so the observer also sees rows and columns being added */}
        <div ref={contentRef} className="w-fit min-w-full">
          {children}
        </div>
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[inherit]">
        <div className={`${EDGE} left-0 bg-linear-to-r ${edges.left ? 'opacity-100' : 'opacity-0'}`} />
        <div className={`${EDGE} right-0 bg-linear-to-l ${edges.right ? 'opacity-100' : 'opacity-0'}`} />
      </div>
    </div>
  );
}
