import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CATALOG } from '@/lib/netsim/catalog';
import type { ResourceKind } from '@/lib/netsim/types';

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}

export function InternetGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </svg>
  );
}

export function KindIcon({ kind, className = 'h-6 w-6' }: { kind: ResourceKind; className?: string }) {
  if (kind === 'internet') return <InternetGlyph className={cx(className, 'text-sky-500')} />;
  return <img src={CATALOG[kind].icon} alt="" className={className} draggable={false} />;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-semibold text-slate-500">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] leading-snug text-slate-400">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-800 shadow-[0_1px_0_rgba(15,23,42,0.03)] outline-none transition placeholder:text-slate-300 focus:border-sky-400 focus:ring-4 focus:ring-sky-100';

export const compactInputClass =
  'w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] text-slate-800 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100';

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-xl px-1 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span
        className={cx(
          'relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full transition',
          checked ? 'bg-sky-500' : 'bg-slate-200'
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all',
            checked ? 'left-[18px]' : 'left-0.5'
          )}
        />
      </span>
      <span>
        <span className="block text-[13px] font-medium text-slate-700">{label}</span>
        {description && <span className="block text-[12px] leading-snug text-slate-400">{description}</span>}
      </span>
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-xl bg-slate-100 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={cx(
            'rounded-lg px-3 py-1 text-[12px] font-semibold transition',
            value === option.value ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function IconButton({
  label,
  onClick,
  children,
  disabled,
  active,
  className,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  disabled?: boolean;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent',
        active && 'bg-slate-100 text-slate-800',
        className
      )}
    >
      {children}
    </button>
  );
}

export function Button({
  children,
  onClick,
  variant = 'secondary',
  disabled,
  className,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const styles = {
    primary: 'bg-slate-900 text-white hover:bg-slate-800 shadow-sm',
    secondary: 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 hover:border-slate-300',
    ghost: 'text-slate-600 hover:bg-slate-100',
    danger: 'text-rose-600 hover:bg-rose-50',
  }[variant];
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40',
        styles,
        className
      )}
    >
      {children}
    </button>
  );
}

export function SoonBadge() {
  return <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Soon</span>;
}

/** Popover menu anchored to a trigger. Closes on outside click and Escape. */
export function Menu({
  trigger,
  children,
  align = 'left',
  width = 'w-64',
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as globalThis.Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      {trigger({ open, toggle: () => setOpen((v) => !v) })}
      {open && (
        <div
          className={cx(
            'absolute top-full z-50 mt-2 rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-[0_12px_40px_-12px_rgba(15,23,42,0.25)] backdrop-blur',
            width,
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  disabled,
  hint,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  hint?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-transparent"
    >
      <span className="flex items-center gap-2.5">{children}</span>
      {hint}
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 'max-w-lg',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/20 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx('w-full rounded-3xl border border-slate-200/70 bg-white shadow-[0_24px_80px_-20px_rgba(15,23,42,0.35)]', width)}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <h2 className="text-[17px] font-bold text-slate-900">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </div>
        <div className="max-h-[65vh] overflow-y-auto px-6 pb-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

/* Small inline icons (stroke style, consistent weight). */
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const CloseIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M6 6l12 12M18 6L6 18" /></svg>
);
export const ArrowLeftIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M15 6l-6 6 6 6" /></svg>
);
export const SearchIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></svg>
);
export const UndoIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 010 10h-3" /></svg>
);
export const RedoIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M15 14l5-5-5-5" /><path d="M20 9H9a5 5 0 000 10h3" /></svg>
);
export const PlusIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M12 5v14M5 12h14" /></svg>
);
export const TrashIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2" /></svg>
);
export const ChevronIcon = ({ open }: { open?: boolean }) => (
  <svg viewBox="0 0 24 24" className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} {...stroke}><path d="M6 9l6 6 6-6" /></svg>
);
export const PanelIcon = ({ side }: { side: 'left' | 'right' }) => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
    <path d={side === 'left' ? 'M9.5 4.5v15' : 'M14.5 4.5v15'} />
  </svg>
);
export const ExpandIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
);
export const ShareIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" /></svg>
);
export const CloudIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M7 18.5h10.5a4 4 0 00.6-7.95A6 6 0 006.4 9.6 4.5 4.5 0 007 18.5z" /></svg>
);
export const CopyIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M15 9V6.5A2.5 2.5 0 0012.5 4h-6A2.5 2.5 0 004 6.5v6A2.5 2.5 0 006.5 15H9" /></svg>
);
export const PlayIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M7 5l12 7-12 7z" /></svg>
);
export const SwapIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M7 4v16M4 7l3-3 3 3M17 20V4M14 17l3 3 3-3" /></svg>
);
export const DotsIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
);
export const BookIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M5 4.5h10a3 3 0 013 3v12H8a3 3 0 01-3-3z" /><path d="M5 16.5a3 3 0 013-3h10" /></svg>
);
export const FileIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M7 3.5h7l4 4v13H7z" /><path d="M14 3.5v4h4" /></svg>
);
export const SaveIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></svg>
);
export const CodeIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg>
);
export const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
);
export const UploadIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" {...stroke}><path d="M12 20V9M7 14l5-5 5 5M5 4h14" /></svg>
);
