import { useEffect, useState, type FocusEvent, type MouseEvent } from 'react';
import Link from 'next/link';
import { ICONS, type IconKey } from './icons';
import { LogoMark } from './LogoMark';

export interface NavItem {
  label: string;

  href: string;
  icon: IconKey;
  comingSoon?: boolean;
  disabled?: boolean;
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

interface SidebarProps {
  isMobileMenuOpen: boolean;
  onMobileMenuClose: () => void;
  matchRoute: (href: string) => boolean;
  navSections: NavSection[];
}

const COLLAPSED_STORAGE_KEY = 'sidebar-collapsed';
let persistedCollapsed = false;

interface TooltipState {
  label: string;
  top: number;
  left: number;
}

export function Sidebar({
  isMobileMenuOpen,
  onMobileMenuClose,
  matchRoute,
  navSections
}: SidebarProps) {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => persistedCollapsed);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(COLLAPSED_STORAGE_KEY) === 'true') {
        persistedCollapsed = true;
        setIsSidebarCollapsed(true);
      }
    } catch {
      // localStorage unavailable
    }
  }, []);

  const toggleCollapsed = () => {
    const next = !isSidebarCollapsed;
    persistedCollapsed = next;
    setIsSidebarCollapsed(next);
    setTooltip(null);
    try {
      localStorage.setItem(COLLAPSED_STORAGE_KEY, String(next));
    } catch {
      // localStorage unavailable
    }
  };

  const showTooltip = (label: string) => (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    if (!isSidebarCollapsed || !window.matchMedia('(min-width: 768px)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setTooltip({ label, top: rect.top + rect.height / 2, left: rect.right + 8 });
  };
  const hideTooltip = () => setTooltip(null);

  return (
    <>
      {/* Mobile menu backdrop */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-md md:hidden"
          onClick={onMobileMenuClose}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`flex-col bg-[var(--surface-bg)] shadow-soft-lg transition-[width] duration-300 ease-soft md:m-3 md:mr-0 md:rounded-[1.75rem] md:shadow-soft ${
          isMobileMenuOpen
            ? 'fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] rounded-r-[1.75rem] md:relative md:inset-auto md:max-w-none'
            : 'relative hidden md:flex'
        } ${isSidebarCollapsed ? 'md:w-[5.25rem]' : 'md:w-72'}`}
      >
        <div className="relative flex items-center justify-center px-4 pb-4 pt-6">
          <Link href="/" className="flex min-w-0 items-center justify-center gap-2.5" aria-label="Azure Hub home">
            <LogoMark className="h-[22px] w-auto shrink-0 text-sky-600 dark:text-sky-500" />
            <span
              className={`truncate text-xl font-semibold tracking-tight text-slate-900 dark:text-white ${
                isSidebarCollapsed ? 'md:hidden' : ''
              }`}
            >
              <span className="text-sky-600">Azure</span> Hub
            </span>
          </Link>
          {/* Mobile close button */}
          <button
            type="button"
            className="press absolute right-4 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full surface-well text-slate-500 hover:text-slate-700 md:hidden dark:text-slate-200 dark:hover:text-slate-100"
            onClick={onMobileMenuClose}
            aria-label="Close navigation menu"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="h-5 w-5 text-current"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-6" onScroll={hideTooltip}>
          {navSections.flatMap((section) => section.items).map((item) => {
            const active = matchRoute(item.href);
            const disabled = item.disabled;
            const baseClasses =
              'group flex items-center gap-3 rounded-2xl px-2 py-1.5 text-base font-semibold press md:text-sm';
            const stateClasses = disabled
              ? 'cursor-not-allowed text-slate-300 dark:text-slate-700'
              : active
              ? 'bg-[#0071e3]/[0.08] text-[#0060c8] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]'
              : 'text-slate-600 hover:bg-slate-900/[0.04] hover:text-slate-800 dark:text-slate-300 dark:hover:bg-white/[0.05] dark:hover:text-slate-100';

            return (
              <Link
                key={item.label}
                href={disabled ? '#' : item.href}
                className={`${baseClasses} ${stateClasses}`}
                aria-disabled={disabled}
                aria-label={isSidebarCollapsed ? item.label : undefined}
                tabIndex={disabled ? -1 : undefined}
                onMouseEnter={showTooltip(item.label)}
                onMouseLeave={hideTooltip}
                onFocus={showTooltip(item.label)}
                onBlur={hideTooltip}
                onClick={(event) => {
                  hideTooltip();
                  if (disabled) {
                    return event.preventDefault();
                  }
                  onMobileMenuClose();
                }}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-all duration-300 ease-soft ${
                    active
                      ? 'bg-[var(--surface-bg)] text-[#0071e3] shadow-soft-sm dark:bg-[#2a2a2d] dark:text-[#4da3ff]'
                      : 'group-hover:scale-105'
                  }`}
                >
                  {ICONS[item.icon](false)}
                </span>
                <span className={`whitespace-nowrap ${isSidebarCollapsed ? 'md:hidden' : 'block'}`}>{item.label}</span>
                {item.comingSoon && !isSidebarCollapsed && (
                  <span className="ml-auto whitespace-nowrap text-xs font-semibold uppercase text-slate-400 dark:text-slate-500">
                    Soon
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Desktop collapse/expand button */}
        <div className="hidden px-3 pb-4 pt-2 md:block">
          <button
            type="button"
            className={`group flex w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-sm font-semibold text-slate-500 press surface-well hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 ${
              isSidebarCollapsed ? 'justify-center' : ''
            }`}
            onClick={toggleCollapsed}
            onMouseEnter={showTooltip('Expand navigation')}
            onMouseLeave={hideTooltip}
            onFocus={showTooltip('Expand navigation')}
            onBlur={hideTooltip}
            aria-pressed={isSidebarCollapsed}
            aria-label={isSidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="h-5 w-5 text-current"
              >
                {isSidebarCollapsed ? (
                  <path
                    fill="currentColor"
                    d="M9.3 7.3a1 1 0 011.4 0L15 11.6a1 1 0 01.03 1.35l-.03.03-4.3 4.3a1 1 0 01-1.5-1.32l.1-.11L12.58 12l-3.28-3.29a1 1 0 010-1.41z"
                  />
                ) : (
                  <path
                    fill="currentColor"
                    d="M14.7 7.3a1 1 0 010 1.4L11.41 12l3.3 3.29a1 1 0 01-1.32 1.5l-.11-.1-4.3-4.3a1 1 0 01-.03-1.35l.03-.03 4.3-4.3a1 1 0 011.41 0z"
                  />
                )}
              </svg>
            </span>
            <span className={`whitespace-nowrap ${isSidebarCollapsed ? 'md:hidden' : 'block'}`}>
              Collapse
            </span>
          </button>
        </div>
      </aside>

      {tooltip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[60] -translate-y-1/2 animate-pop-in whitespace-nowrap rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-soft-lg dark:bg-[#3A3A3C] dark:text-slate-100"
          style={{ top: tooltip.top, left: tooltip.left }}
        >
          {tooltip.label}
        </div>
      )}
    </>
  );
}
