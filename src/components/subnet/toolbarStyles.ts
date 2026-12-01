/** Round icon button used inside the subnet calculator toolbar pill. */
export function toolbarButtonClass(isActive = false): string {
  return `press flex h-9 w-9 items-center justify-center rounded-full disabled:opacity-50 ${
    isActive
      ? 'bg-[#0071e3]/[0.1] text-[#0060c8] dark:bg-[#0A84FF]/[0.18] dark:text-[#64b0ff]'
      : 'text-slate-500 hover:bg-slate-900/[0.05] hover:text-[#0060c8] dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-[#64b0ff]'
  }`;
}

/** Floating panel that opens below a toolbar button. */
export const toolbarPanelClass =
  'absolute left-1/2 top-[calc(100%+0.6rem)] z-30 flex -translate-x-1/2 animate-pop-in items-center gap-3 rounded-2xl bg-[var(--surface-bg)] px-4 py-2.5 shadow-soft-lg';
