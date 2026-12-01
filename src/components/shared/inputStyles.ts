/**
 * Shared input style constants for consistent text field styling across the app.
 *
 * Use these for any <input> or <textarea> that isn't wrapped in a dedicated
 * component like SearchInput. They render as soft recessed wells.
 */

/** Base classes shared by all input types */
const base =
  'w-full rounded-2xl surface-well text-sm text-slate-900 transition duration-200 ease-soft placeholder:text-slate-400 focus:bg-[var(--surface-bg)] focus-soft disabled:cursor-not-allowed disabled:opacity-60 dark:text-slate-100 dark:placeholder:text-slate-500';

/** Standard text input */
export const inputClass = `${base} px-4 py-2.5`;

/** Textarea */
export const textareaClass = `${base} px-4 py-2.5`;

/** Input with a right-side element (icon, button) — extra right padding */
export const inputWithIconClass = `${base} px-4 py-2.5 pr-12`;
