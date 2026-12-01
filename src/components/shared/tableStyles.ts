/**
 * Shared table style constants so every data table across the site reads the same:
 * a soft raised surface, muted uppercase headers, and rounded row highlights on hover.
 *
 * Use the compact variants for dense tables with many columns.
 */

/** Scroll container that carries the table's surface */
export const tableShell = 'overflow-x-auto surface p-2';

/** The <table> itself */
export const tableClass = 'min-w-full text-sm';

/** Header <tr> */
export const tableHeadRow =
  'text-left text-[11px] uppercase tracking-wider text-slate-400 dark:text-slate-500';

/** Header <th> */
export const tableHeadCell = 'px-4 py-3 font-semibold';
export const tableHeadCellCompact = 'px-3 py-2.5 font-semibold';

/** Header <th> that sorts on click */
export const tableHeadCellSortable = `${tableHeadCell} cursor-pointer select-none transition hover:text-slate-700 dark:hover:text-slate-200`;

/** <tbody> */
export const tableBody = '';

/** Body <tr> */
export const tableRow =
  'transition-colors duration-200 hover:bg-slate-900/[0.035] dark:hover:bg-white/[0.04] [&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl';

const roundedRowEnds = '[&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl';

/** Body <tr> with alternating row bands, for long numeric tables */
export const tableRowStriped = `transition-colors duration-200 even:bg-slate-900/[0.035] hover:bg-slate-900/[0.07] dark:even:bg-white/[0.035] dark:hover:bg-white/[0.07] ${roundedRowEnds}`;

/** Selected body <tr> */
export const tableRowSelected = `bg-[#0071e3]/[0.09] dark:bg-[#0A84FF]/[0.16] ${roundedRowEnds}`;

/** Body <td> */
export const tableCell = 'px-4 py-3';
export const tableCellCompact = 'px-3 py-2';

/** Neutral value chip (subresources, tokens, feature flags) */
export const cellChip =
  'inline-block whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-700 dark:bg-white/[0.06] dark:text-slate-300';

/** Chip for the row's key technical value (DNS zone, IP range) */
export const cellChipAccent =
  'inline-block whitespace-nowrap rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-700 dark:bg-teal-500/10 dark:text-teal-300';

/** Primary label in a row */
export const cellPrimary = 'text-sm font-medium text-slate-900 dark:text-slate-100';

/** Secondary text in a row */
export const cellMuted = 'text-sm text-slate-600 dark:text-slate-300';

/** Monospaced sub-label under a primary label (ARM types, identifiers) */
export const cellMono = 'font-mono text-[11px] text-slate-400 dark:text-slate-500';
