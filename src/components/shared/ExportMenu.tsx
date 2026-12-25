import { useState, useRef } from 'react';
import { useClickOutside } from '@/hooks/useClickOutside';
import Button from '@/components/shared/Button';
import { Download } from 'lucide-react';

export interface ExportOption {
  label: string;
  format: string;
  extension: string;
  onClick: () => void | Promise<void>;
}

interface ExportMenuProps {
  options: ExportOption[];
  itemCount: number;
  disabled?: boolean;
  isExporting?: boolean;
  /**
   * Shown beside a disabled button to explain how to enable it, e.g. on tables
   * where export acts on selected rows. Supplying it also keeps the button
   * rendered while disabled; without it the menu hides when there is nothing
   * to export.
   */
  disabledHint?: string;
  /** Render as a bare 8x8 icon button to match sibling toolbar icons. */
  iconOnly?: boolean;
}

const MENU_WIDTH = 192; // w-48
const VIEWPORT_MARGIN = 8;

const DownloadIcon = () => <Download aria-hidden="true" strokeWidth={2} className="h-4 w-4" />;

export default function ExportMenu({
  options,
  itemCount,
  disabled = false,
  isExporting = false,
  disabledHint,
  iconOnly = false
}: ExportMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  // Offset from the button's left edge, or null to right-align with the button.
  const [menuLeft, setMenuLeft] = useState<number | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useClickOutside(dropdownRef as React.RefObject<HTMLElement>, () => setIsOpen(false), isOpen);

  const toggleMenu = () => {
    const rect = dropdownRef.current?.getBoundingClientRect();
    if (!isOpen && rect) {
      // On narrow screens the button can wrap to the left of its row, where a
      // right-aligned menu would open past the left edge of the viewport.
      const overflowsLeft = rect.right - MENU_WIDTH < VIEWPORT_MARGIN;
      const maxLeft = document.documentElement.clientWidth - MENU_WIDTH - VIEWPORT_MARGIN;
      setMenuLeft(overflowsLeft ? Math.min(rect.left, maxLeft) - rect.left : null);
    }
    setIsOpen(!isOpen);
  };

  const handleOptionClick = async (option: ExportOption) => {
    setIsOpen(false);
    await option.onClick();
  };

  const isDisabled = disabled || itemCount === 0;

  // Without a hint there is nothing useful to show, so stay hidden as before.
  if (isDisabled && !disabledHint) {
    return null;
  }

  return (
    <div className="flex items-center gap-2">
      {isDisabled && disabledHint && (
        <span className="hidden text-xs text-slate-500 sm:inline dark:text-slate-400">
          {disabledHint}
        </span>
      )}

      <div className="relative" ref={dropdownRef}>
        {iconOnly ? (
          <button
            type="button"
            onClick={toggleMenu}
            disabled={isDisabled || isExporting}
            aria-expanded={isOpen}
            aria-haspopup="true"
            aria-label="Export"
            title={isDisabled ? disabledHint : 'Export'}
            className={`press flex h-9 w-9 items-center justify-center rounded-full disabled:opacity-50 ${
              isOpen
                ? 'bg-[#0071e3]/[0.1] text-[#0060c8] dark:bg-[#0A84FF]/[0.18] dark:text-[#64b0ff]'
                : 'text-slate-500 hover:bg-slate-900/[0.05] hover:text-[#0060c8] dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-[#64b0ff]'
            }`}
          >
            {isExporting ? (
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : (
              <DownloadIcon />
            )}
          </button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={<DownloadIcon />}
            isLoading={isExporting}
            disabled={isDisabled}
            onClick={toggleMenu}
            aria-expanded={isOpen}
            aria-haspopup="true"
            title={isDisabled ? disabledHint : undefined}
          >
            Export
          </Button>
        )}

        {isOpen && (
          <div
            style={menuLeft === null ? undefined : { left: menuLeft }}
            className={`absolute z-20 mt-2 w-48 ${menuLeft === null ? 'right-0 origin-top-right' : 'origin-top-left'} animate-pop-in rounded-3xl bg-[var(--surface-bg)] p-1.5 shadow-soft-lg`}
          >
            {options.map((option) => (
              <button
                key={option.format}
                onClick={() => handleOptionClick(option)}
                className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-xs text-slate-700 transition hover:bg-slate-900/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.06]"
                role="menuitem"
              >
                <span className="w-8 shrink-0 text-right text-slate-400">{option.extension.replace('.', '').toUpperCase()}</span>
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
