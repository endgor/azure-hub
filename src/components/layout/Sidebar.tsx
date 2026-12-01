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
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm md:hidden"
          onClick={onMobileMenuClose}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`flex-col border-r border-slate-200 bg-[#F3F4F6]/95 backdrop-blur transition-all duration-200 ease-out dark:border-[#363638] dark:bg-[#1B1B1C]/95 ${
          isMobileMenuOpen
            ? 'fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] md:relative md:max-w-none'
            : 'relative hidden md:flex'
        } ${isSidebarCollapsed ? 'md:w-20' : 'md:w-72'}`}
      >
        <div className="relative flex items-center justify-center px-4 py-5">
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
            className="absolute right-4 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:border-slate-300 hover:text-slate-700 md:hidden dark:border-[#363638] dark:bg-[#2C2C2E] dark:text-slate-200 dark:hover:border-[#363638] dark:hover:text-slate-100"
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

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-6" onScroll={hideTooltip}>
          {navSections.flatMap((section) => section.items).map((item) => {
            const active = matchRoute(item.href);
            const disabled = item.disabled;
            const baseClasses =
              'group flex items-center gap-2 rounded-lg px-3 py-2 text-base font-medium transition-colors md:py-1.5 md:text-sm';
            const stateClasses = disabled
              ? 'cursor-not-allowed text-slate-300 dark:text-slate-700'
              : active
              ? 'bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-200';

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
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors"
                >
                  {ICONS[item.icon](active)}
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
        <div className="hidden border-t border-slate-200 px-3 py-3 md:block dark:border-[#363638]">
          <button
            type="button"
            className={`group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${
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
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md">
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
          className="pointer-events-none fixed z-[60] -translate-y-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg dark:bg-[#3A3A3C] dark:text-slate-100"
          style={{ top: tooltip.top, left: tooltip.left }}
        >
          {tooltip.label}
        </div>
      )}
    </>
  );
}
