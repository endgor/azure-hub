import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useClickOutside } from '@/hooks/useClickOutside';
import { dropdownTriggerClass } from '@/components/shared/Select';
import { useEdgeAwareAlign } from '@/hooks/useEdgeAwareAlign';

interface FilterPopoverProps {
  label: string;
  /** Number of active selections, rendered as a badge on the trigger */
  activeCount?: number;
  /** Replaces the label when set, e.g. "8–16 vCPU" */
  summary?: string;
  onClear?: () => void;
  /** Width utility for the panel */
  panelWidthClass?: string;
  /** Aligns the panel to the right edge of the trigger */
  align?: 'left' | 'right';
  children: ReactNode;
}

export default function FilterPopover({
  label,
  activeCount = 0,
  summary,
  onClear,
  panelWidthClass = 'w-72',
  align = 'left',
  children
}: FilterPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelAlign = useEdgeAwareAlign(isOpen, panelRef, align);

  const close = useCallback(() => setIsOpen(false), []);
  useClickOutside(containerRef as React.RefObject<HTMLElement>, close, isOpen);

  const isActive = activeCount > 0 || Boolean(summary);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') close();
        }}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={dropdownTriggerClass({ isOpen, isActive, compact: true })}
      >
        <span>{summary ?? label}</span>
        {activeCount > 0 && !summary && (
          <span className="rounded-full bg-[#0071e3] px-1.5 text-[10px] font-semibold text-white dark:bg-[#0A84FF]">
            {activeCount}
          </span>
        )}
        <svg
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform dark:text-slate-500 ${isOpen ? 'rotate-180' : ''}`}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path d="M6 8l4 4 4-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={label}
          className={`absolute z-30 mt-2 ${panelWidthClass} animate-pop-in rounded-3xl bg-[var(--surface-bg)] p-4 shadow-soft-lg ${
            panelAlign === 'right' ? 'right-0 origin-top-right' : 'left-0 origin-top-left'
          }`}
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
            {onClear && isActive && (
              <button
                type="button"
                onClick={onClear}
                className="text-xs font-medium text-sky-600 underline decoration-dotted underline-offset-2 transition hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300"
              >
                Clear
              </button>
            )}
          </div>
          {children}
        </div>
      )}
    </div>
  );
}
