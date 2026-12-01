import { useEffect, useState } from 'react';
import { SunIcon, MoonIcon } from './icons';

interface ThemeToggleProps {
  isDarkMode: boolean;
  onToggle: () => void;
}

export function ThemeToggle({ isDarkMode, onToggle }: ThemeToggleProps) {
  const [mounted, setMounted] = useState(false);

  // Only render theme-specific content after mounting to avoid hydration mismatch
  useEffect(() => {
    // one-time SSR hydration gate
    setMounted(true);
  }, []);

  // During SSR and initial render, use a neutral state to avoid hydration mismatch
  if (!mounted) {
    return (
      <button
        type="button"
        className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
        aria-label="Toggle theme"
      >
        <SunIcon />
      </button>
    );
  }

  return (
    <button
      type="button"
      className="press flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
      onClick={onToggle}
      aria-pressed={isDarkMode}
      aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
    >
      {isDarkMode ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}
