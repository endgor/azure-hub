import { ButtonHTMLAttributes, ReactNode, forwardRef } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'subtle';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * Visual style variant
   * @default 'primary'
   */
  variant?: ButtonVariant;

  /**
   * Size of the button
   * @default 'md'
   */
  size?: ButtonSize;

  /**
   * Optional icon to display before the text
   */
  icon?: ReactNode;

  /**
   * Whether the button is in a loading state
   */
  isLoading?: boolean;

  /**
   * Whether the button should take full width
   */
  fullWidth?: boolean;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    'bg-[#0071e3] text-white shadow-soft-accent hover:-translate-y-px hover:bg-[#0077ed] focus-visible:ring-[#0071e3]/30 dark:bg-[#0A84FF] dark:hover:bg-[#2b95ff]',
  secondary:
    'bg-[#0071e3]/[0.09] text-[#0060c8] hover:-translate-y-px hover:bg-[#0071e3]/[0.15] focus-visible:ring-[#0071e3]/25 dark:bg-[#0A84FF]/[0.16] dark:text-[#64b0ff] dark:hover:bg-[#0A84FF]/[0.24]',
  danger:
    'bg-rose-600 text-white shadow-[0_6px_16px_-6px_rgb(225_29_72/0.55),inset_0_1px_0_rgb(255_255_255/0.2)] hover:-translate-y-px hover:bg-rose-500 focus-visible:ring-rose-500/30 dark:bg-rose-600',
  ghost:
    'text-slate-700 hover:bg-slate-900/[0.05] focus-visible:ring-slate-500/30 dark:text-slate-200 dark:hover:bg-white/[0.06]',
  subtle:
    'bg-[#0071e3]/[0.09] text-[#0060c8] hover:bg-[#0071e3]/[0.15] focus-visible:ring-[#0071e3]/25 disabled:bg-transparent disabled:text-slate-400 disabled:opacity-60 dark:bg-[#0A84FF]/[0.16] dark:text-[#64b0ff] dark:hover:bg-[#0A84FF]/[0.24] dark:disabled:bg-transparent dark:disabled:text-slate-500',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'px-3.5 py-1.5 text-xs',
  md: 'px-6 py-2.5 text-sm',
  lg: 'px-8 py-3.5 text-base',
};

/**
 * Button Component
 *
 * A reusable button component with consistent styling and multiple variants.
 *
 * @example
 * ```tsx
 * // Primary button
 * <Button onClick={handleClick}>
 *   Save Changes
 * </Button>
 *
 * // Secondary button
 * <Button variant="secondary" onClick={handleCancel}>
 *   Cancel
 * </Button>
 *
 * // Loading state
 * <Button isLoading disabled>
 *   Saving...
 * </Button>
 *
 * // With icon
 * <Button icon={<PlusIcon />}>
 *   Add Item
 * </Button>
 * ```
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      icon,
      isLoading = false,
      fullWidth = false,
      className = '',
      children,
      disabled,
      ...buttonProps
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={`${fullWidth ? 'flex' : 'inline-flex'} group/btn items-center gap-2 rounded-full font-semibold press focus:outline-none focus-visible:ring-4 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 ${
          // Only apply justify-center if no justify class is provided in className
          className.includes('justify-') ? '' : 'justify-center'
        } ${variantStyles[variant]} ${sizeStyles[size]} ${
          fullWidth ? 'w-full' : ''
        } ${className}`}
        {...buttonProps}
      >
        {isLoading && (
          <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        )}
        {!isLoading && icon && <span className="shrink-0">{icon}</span>}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';

export function ResetIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4 transition-transform duration-500 ease-soft group-enabled/btn:group-hover/btn:-rotate-180"
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </svg>
  );
}

export default Button;
