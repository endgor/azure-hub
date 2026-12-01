import { InputHTMLAttributes, ReactNode, forwardRef } from 'react';
import LoadingSpinner from '@/components/shared/LoadingSpinner';

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /**
   * Optional icon to display on the right side of the input
   * Pass `null` to hide the icon completely
   */
  icon?: ReactNode | null;

  /**
   * Whether to show a loading spinner instead of the icon
   */
  isLoading?: boolean;

  /**
   * Size variant of the input
   * @default 'md'
   */
  size?: 'sm' | 'md' | 'lg';

  /**
   * Width constraint
   * @default 'sm' - Tailwind max-w-sm (384px)
   */
  maxWidth?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';

  /**
   * Optional container class name
   */
  containerClassName?: string;

  /**
   * Optional callback when the search icon is clicked
   * When provided, the icon becomes clickable with hover effects
   */
  onIconClick?: () => void;
}

const sizeClasses = {
  sm: 'px-4 py-2 text-xs',
  md: 'px-5 py-3 text-sm',
  lg: 'px-6 py-4 text-base',
};

const maxWidthClasses = {
  xs: 'max-w-xs',
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  full: 'max-w-full',
};

/**
 * SearchInput - Reusable search input component with consistent styling
 *
 * A standardized search input that maintains consistent design across the application.
 * Supports loading states, custom icons, and different sizes.
 *
 * @example
 * ```tsx
 * <SearchInput
 *   placeholder="Search..."
 *   value={query}
 *   onChange={(e) => setQuery(e.target.value)}
 *   isLoading={isSearching}
 * />
 * ```
 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      icon,
      isLoading = false,
      size = 'md',
      maxWidth = 'sm',
      containerClassName = '',
      className = '',
      onIconClick,
      type = 'search',
      ...inputProps
    },
    ref
  ) => {
    const defaultIcon = (
      <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M21 21l-4.8-4.8m0 0A6 6 0 1010 16a6 6 0 006.2-4.6z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );

    const loadingSpinner = <LoadingSpinner size="xs" />;

    // Show icon by default unless explicitly set to null
    const shouldShowIcon = icon !== null;

    return (
      <div className={`relative w-full ${maxWidthClasses[maxWidth]} ${containerClassName}`}>
        <input
          ref={ref}
          className={`w-full rounded-full border border-slate-900/[0.1] bg-[var(--surface-bg)] shadow-soft ${sizeClasses[size]} ${
            shouldShowIcon ? 'pr-14' : ''
          } text-slate-900 transition duration-300 ease-soft placeholder:text-slate-400 hover:border-slate-900/[0.16] hover:shadow-soft-lg focus:border-[#0071e3]/50 focus:outline-none focus:shadow-[var(--soft-shadow-lg),var(--soft-focus)] dark:border-white/[0.1] dark:hover:border-white/[0.16] dark:focus:border-[#0A84FF]/60 disabled:cursor-not-allowed disabled:opacity-60 dark:text-slate-100 dark:placeholder:text-slate-500 ${className}`}
          type={type}
          {...inputProps}
        />
        {shouldShowIcon && (
          <div
            className={`absolute inset-y-1.5 right-1.5 flex aspect-square items-center justify-center rounded-full ${
              onIconClick && !isLoading
                ? 'press cursor-pointer bg-[#0071e3] text-white shadow-soft-accent hover:bg-[#0077ed] dark:bg-[#0A84FF]'
                : 'pointer-events-none text-slate-400 dark:text-slate-500'
            }`}
            onClick={onIconClick && !isLoading ? onIconClick : undefined}
            role={onIconClick && !isLoading ? 'button' : undefined}
            aria-label={onIconClick && !isLoading ? 'Search' : undefined}
            tabIndex={onIconClick && !isLoading ? 0 : undefined}
            onKeyDown={
              onIconClick && !isLoading
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onIconClick();
                    }
                  }
                : undefined
            }
          >
            {isLoading ? loadingSpinner : icon !== undefined ? icon : defaultIcon}
          </div>
        )}
      </div>
    );
  }
);

SearchInput.displayName = 'SearchInput';

export default SearchInput;
