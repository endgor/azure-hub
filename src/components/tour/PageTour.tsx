import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Button from '@/components/shared/Button';
import { disableAllTours, markTourSeen } from './tourStorage';

export interface TourStep {
  /** `data-tour` attribute value of the element to spotlight. Omit for a centred card. */
  target?: string;
  title: string;
  body: ReactNode;
  /** Runs before the step is shown, e.g. to switch to the tab the step talks about. */
  before?: () => void;
}

export interface TourConfig {
  /** Stable id, used to remember that this tour was seen. Bump it to re-show a reworked tour. */
  id: string;
  steps: TourStep[];
  /** Runs when the tour closes for any reason (finish, skip, Escape). */
  onEnd?: () => void;
}

interface PageTourProps {
  tour: TourConfig;
  open: boolean;
  onClose: () => void;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const HOLE_PADDING = 8;
const GAP = 14;
const MARGIN = 16;
const POPOVER_MAX_WIDTH = 360;
const MOBILE_BREAKPOINT = 640;
/** Inset of the full-width tour card on phones. */
const MOBILE_EDGE = 12;
/** Lazy-loaded panels (Suspense) may need a moment before their target exists. */
const TARGET_WAIT_MS = 1500;

/** First element with the given `data-tour` value that is actually rendered (some exist twice: mobile + desktop). */
function findTarget(name: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`);
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return node;
  }
  return null;
}

function sameBox(a: Box | null, b: Box | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

function scrollTargetIntoView(el: HTMLElement, instant = false) {
  const isMobile = window.innerWidth < MOBILE_BREAKPOINT;
  const isTall = el.getBoundingClientRect().height > window.innerHeight * 0.55;
  const reduceMotion = instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Keep clear of the sticky mobile header and of the bottom-sheet card on phones.
  const previousMargin = el.style.scrollMarginTop;
  el.style.scrollMarginTop = isMobile ? '88px' : '24px';
  el.scrollIntoView({
    block: isMobile || isTall ? 'start' : 'center',
    inline: 'nearest',
    behavior: reduceMotion ? 'auto' : 'smooth',
  });
  window.setTimeout(() => {
    el.style.scrollMarginTop = previousMargin;
  }, 1000);
}

export default function PageTour({ tour, open, onClose }: PageTourProps) {
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [isResolving, setIsResolving] = useState(true);
  const [targetBox, setTargetBox] = useState<Box | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [popoverHeight, setPopoverHeight] = useState(220);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const primaryButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const tourRef = useRef(tour);
  tourRef.current = tour;

  const steps = tour.steps;
  const step = steps[Math.min(index, steps.length - 1)];
  const isLast = index >= steps.length - 1;

  // Reset to the first step whenever the tour is (re)opened.
  useEffect(() => {
    if (open) {
      setIndex(0);
      returnFocusRef.current = document.activeElement as HTMLElement | null;
    }
  }, [open]);

  // Phone pages are short: a target near the end can't scroll up under the header, leaving no room for
  // the card beneath it. Add temporary scroll room at the bottom while the tour is open.
  useEffect(() => {
    if (!open || window.innerWidth >= MOBILE_BREAKPOINT) return;
    const body = document.body;
    const previous = body.style.paddingBottom;
    body.style.paddingBottom = '100vh';
    return () => {
      body.style.paddingBottom = previous;
    };
  }, [open]);

  // Resolve (and scroll to) the current step's target.
  useEffect(() => {
    if (!open) return;
    const current = tourRef.current.steps[index];
    if (!current) return;

    current.before?.();

    if (!current.target) {
      setTarget(null);
      setIsResolving(false);
      return;
    }

    setIsResolving(true);
    let cancelled = false;
    let timer: number | undefined;
    const startedAt = performance.now();
    const name = current.target;

    const look = () => {
      if (cancelled) return;
      const el = findTarget(name);
      if (el) {
        scrollTargetIntoView(el);
        setTarget(el);
        setIsResolving(false);
        return;
      }
      if (performance.now() - startedAt > TARGET_WAIT_MS) {
        setTarget(null);
        setIsResolving(false);
        return;
      }
      timer = window.setTimeout(look, 50);
    };
    // Give state changes from `before()` a frame to render.
    timer = window.setTimeout(look, current.before ? 60 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, index, tour.id]);

  // A step's `before()` can swap in lazy content: the target first holds a short fallback (which can clamp
  // the page's scroll position), then grows. Re-scroll while it settles so it doesn't end up off-screen.
  useEffect(() => {
    if (!open || !target) return;
    let lastHeight = target.getBoundingClientRect().height;
    const observer = new ResizeObserver(() => {
      const height = target.getBoundingClientRect().height;
      if (Math.abs(height - lastHeight) < 1) return;
      lastHeight = height;
      scrollTargetIntoView(target, true);
    });
    observer.observe(target);
    const stop = window.setTimeout(() => observer.disconnect(), TARGET_WAIT_MS);
    return () => {
      observer.disconnect();
      window.clearTimeout(stop);
    };
  }, [open, target]);

  // Follow the target while it scrolls, resizes or shifts.
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const tick = () => {
      setViewport((prev) =>
        prev.width === window.innerWidth && prev.height === window.innerHeight
          ? prev
          : { width: window.innerWidth, height: window.innerHeight }
      );
      let next: Box | null = null;
      if (target && target.isConnected) {
        const rect = target.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          next = { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
        }
      }
      setTargetBox((prev) => (sameBox(prev, next) ? prev : next));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [open, target]);

  // Track the card's height so it can be placed above/below the target.
  useEffect(() => {
    const node = popoverRef.current;
    if (!open || !node) return;
    const observer = new ResizeObserver(() => setPopoverHeight(node.offsetHeight));
    observer.observe(node);
    setPopoverHeight(node.offsetHeight);
    return () => observer.disconnect();
  }, [open, isResolving]);

  useEffect(() => {
    if (open && !isResolving) {
      primaryButtonRef.current?.focus({ preventScroll: true });
    }
  }, [open, isResolving, index]);

  const close = useCallback(
    (options?: { disableAll?: boolean }) => {
      markTourSeen(tourRef.current.id);
      if (options?.disableAll) disableAllTours();
      tourRef.current.onEnd?.();
      onClose();
      returnFocusRef.current?.focus?.({ preventScroll: true });
    },
    [onClose]
  );

  const goNext = useCallback(() => {
    if (index >= tourRef.current.steps.length - 1) {
      close();
    } else {
      setIndex((i) => i + 1);
    }
  }, [index, close]);

  const goBack = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, close, goNext, goBack]);

  if (!open || typeof document === 'undefined' || !step) return null;

  const vw = viewport.width || window.innerWidth;
  const vh = viewport.height || window.innerHeight;
  const isMobile = vw < MOBILE_BREAKPOINT;

  // Spotlight hole, padded and kept inside the viewport.
  const hole: Box | null = targetBox
    ? (() => {
        const top = Math.max(targetBox.top - HOLE_PADDING, 4);
        const left = Math.max(targetBox.left - HOLE_PADDING, 4);
        const bottom = Math.min(targetBox.top + targetBox.height + HOLE_PADDING, vh - 4);
        const right = Math.min(targetBox.left + targetBox.width + HOLE_PADDING, vw - 4);
        if (bottom <= top || right <= left) return null;
        return { top, left, width: right - left, height: bottom - top };
      })()
    : null;

  // Card placement: below, above, beside, or pinned to the bottom of the viewport.
  const cardWidth = Math.min(POPOVER_MAX_WIDTH, vw - MARGIN * 2);
  let cardStyle: CSSProperties;
  if (isMobile) {
    // Full-width sheet, pinned to whichever edge keeps the target visible. Targets near the end of
    // the page can't scroll up to the top, so they need the card above them instead.
    const h = popoverHeight;
    const roomBelow = hole ? vh - (hole.top + hole.height) - GAP - MOBILE_EDGE : Infinity;
    const roomAbove = hole ? hole.top - GAP - MOBILE_EDGE : 0;
    const pinTop = hole !== null && roomBelow < h && (roomAbove >= h || hole.top > vh / 2);
    cardStyle = pinTop
      ? { left: MOBILE_EDGE, right: MOBILE_EDGE, top: MOBILE_EDGE }
      : { left: MOBILE_EDGE, right: MOBILE_EDGE, bottom: MOBILE_EDGE };
  } else if (!hole) {
    cardStyle = { width: cardWidth, left: (vw - cardWidth) / 2, top: Math.max(MARGIN, (vh - popoverHeight) / 2) };
  } else {
    const h = popoverHeight;
    const centredLeft = clamp(hole.left + hole.width / 2 - cardWidth / 2, MARGIN, vw - cardWidth - MARGIN);
    const holeBottom = hole.top + hole.height;
    const holeRight = hole.left + hole.width;
    if (vh - holeBottom - GAP - MARGIN >= h) {
      cardStyle = { width: cardWidth, left: centredLeft, top: holeBottom + GAP };
    } else if (hole.top - GAP - MARGIN >= h) {
      cardStyle = { width: cardWidth, left: centredLeft, top: hole.top - GAP - h };
    } else if (vw - holeRight - GAP - MARGIN >= cardWidth) {
      cardStyle = { width: cardWidth, left: holeRight + GAP, top: clamp(hole.top, MARGIN, vh - h - MARGIN) };
    } else if (hole.left - GAP - MARGIN >= cardWidth) {
      cardStyle = { width: cardWidth, left: hole.left - GAP - cardWidth, top: clamp(hole.top, MARGIN, vh - h - MARGIN) };
    } else {
      cardStyle = { width: cardWidth, left: centredLeft, top: vh - h - MARGIN };
    }
  }

  const dimColor = 'rgb(15 23 42 / 0.55)';

  return createPortal(
    <div className="fixed inset-0 z-[90]" aria-live="polite">
      {/* Blocks clicks on the page while the tour is open */}
      <div className="absolute inset-0" aria-hidden="true" />

      {hole ? (
        <div
          aria-hidden="true"
          data-tour-spotlight=""
          className="pointer-events-none fixed rounded-2xl outline-2 outline-[#0071e3]/80 transition-[top,left,width,height] duration-300 ease-soft dark:outline-[#4da3ff]/80"
          style={{
            top: hole.top,
            left: hole.left,
            width: hole.width,
            height: hole.height,
            outlineStyle: 'solid',
            boxShadow: `0 0 0 9999px ${dimColor}`,
          }}
        />
      ) : (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0" style={{ backgroundColor: dimColor }} />
      )}

      <div
        ref={popoverRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="page-tour-title"
        aria-describedby="page-tour-body"
        className={`fixed rounded-3xl bg-[var(--surface-bg)] p-5 shadow-soft-lg transition-opacity duration-200 ${
          isResolving ? 'opacity-0' : 'opacity-100'
        }`}
        style={cardStyle}
      >
        <div key={index} className="animate-pop-in">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#0071e3] dark:text-[#4da3ff]">
            {steps.length > 1 ? `Step ${index + 1} of ${steps.length}` : 'Quick tip'}
          </p>
          <h2 id="page-tour-title" className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100">
            {step.title}
          </h2>
          <div
            id="page-tour-body"
            className="mt-1.5 space-y-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 [&_strong]:font-semibold [&_strong]:text-slate-800 dark:[&_strong]:text-slate-100 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_code]:rounded-md [&_code]:bg-slate-900/[0.05] [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[0.8em] [&_code]:[overflow-wrap:anywhere] dark:[&_code]:bg-white/[0.08]"
          >
            {step.body}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          {steps.length > 1 ? (
            <div className="flex items-center gap-1.5" aria-hidden="true">
              {steps.map((_, i) => (
                <span
                  key={i}
                  className={`h-1.5 rounded-full transition-all duration-300 ease-soft ${
                    i === index ? 'w-4 bg-[#0071e3] dark:bg-[#4da3ff]' : 'w-1.5 bg-slate-300 dark:bg-slate-600'
                  }`}
                />
              ))}
            </div>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {index > 0 && (
              <Button type="button" variant="ghost" size="sm" onClick={goBack}>
                Back
              </Button>
            )}
            <Button ref={primaryButtonRef} type="button" size="sm" onClick={goNext}>
              {isLast ? 'Got it' : 'Next'}
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-900/[0.06] pt-3 text-xs dark:border-white/[0.08]">
          {!isLast ? (
            <button
              type="button"
              onClick={() => close()}
              className="font-medium text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              Skip tour
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => close({ disableAll: true })}
            className="text-slate-400 transition hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-300"
          >
            Don&apos;t show tours on other pages
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
