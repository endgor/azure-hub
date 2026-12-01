import { ButtonHTMLAttributes, ReactNode } from 'react';

interface FilterChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  active: boolean;
  children: ReactNode;
}

// Accent fill, not an inverted slate pill: globals.css remaps .dark .bg-slate-900 unlayered, beating dark:bg-white.
export default function FilterChip({ active, className = '', children, ...buttonProps }: FilterChipProps) {
  const stateStyles = active
    ? 'bg-[#0071e3] text-white shadow-soft-accent dark:bg-[#0A84FF]'
    : 'bg-[var(--surface-bg)] text-slate-600 shadow-soft-sm hover:-translate-y-px hover:shadow-soft dark:text-slate-300';

  return (
    <button
      type="button"
      aria-pressed={active}
      className={`press rounded-full px-3.5 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/25 ${stateStyles} ${className}`}
      {...buttonProps}
    >
      {children}
    </button>
  );
}
