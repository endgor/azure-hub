/**
 * Persistence for the page tours.
 *
 * Each page tour is shown once, on the first visit to that page. Finishing or
 * skipping it marks it as seen; "Turn off tours" suppresses every page tour.
 * Tours can always be replayed from the compass button in the top bar.
 */

const STORAGE_KEY = 'azurehub-tours';

interface TourStorageState {
  seen: string[];
  disabled: boolean;
}

function read(): TourStorageState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { seen: [], disabled: false };
    const parsed = JSON.parse(raw) as Partial<TourStorageState>;
    return {
      seen: Array.isArray(parsed.seen) ? parsed.seen.filter((id) => typeof id === 'string') : [],
      disabled: parsed.disabled === true,
    };
  } catch {
    return { seen: [], disabled: false };
  }
}

function write(state: TourStorageState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage unavailable (private mode, blocked storage): tours just show again next time
  }
}

/** True when the tour should auto-start on this visit. */
export function shouldAutoStartTour(tourId: string): boolean {
  if (typeof window === 'undefined') return false;
  // Storage that can't be read would re-show the tour on every visit; stay quiet instead.
  try {
    localStorage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
  const state = read();
  return !state.disabled && !state.seen.includes(tourId);
}

export function markTourSeen(tourId: string) {
  const state = read();
  if (!state.seen.includes(tourId)) {
    write({ ...state, seen: [...state.seen, tourId] });
  }
}

export function disableAllTours() {
  write({ ...read(), disabled: true });
}
