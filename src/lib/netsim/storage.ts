import { DESIGN_VERSION, type Design } from './types';

/**
 * Browser persistence. Every access is wrapped: storage can be unavailable
 * (private mode, blocked site data) and the simulator must still work.
 *
 * - The draft is the design currently on the canvas, autosaved continuously.
 * - Saved designs are explicit snapshots the user named and kept.
 */

const DRAFT_KEY = 'azurehub:netsim:draft';
const SAVED_KEY = 'azurehub:netsim:saved';

export interface Draft {
  design: Design;
  /** Saved design this draft was opened from / last saved to. */
  savedId?: string;
  updatedAt: number;
}

export interface SavedDesign {
  id: string;
  design: Design;
  updatedAt: number;
}

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function isDesign(value: unknown): value is Design {
  const v = value as Design;
  return Boolean(v) && v.version === DESIGN_VERSION && Array.isArray(v.nodes) && Array.isArray(v.edges) && typeof v.name === 'string';
}

export function loadDraft(): Draft | null {
  const draft = read<Draft>(DRAFT_KEY);
  return draft && isDesign(draft.design) ? draft : null;
}

export function saveDraft(draft: Draft): boolean {
  return write(DRAFT_KEY, draft);
}

export function listSaved(): SavedDesign[] {
  const list = read<SavedDesign[]>(SAVED_KEY);
  return Array.isArray(list) ? list.filter((item) => isDesign(item.design)).sort((a, b) => b.updatedAt - a.updatedAt) : [];
}

export function upsertSaved(item: SavedDesign): boolean {
  const list = listSaved().filter((existing) => existing.id !== item.id);
  return write(SAVED_KEY, [item, ...list]);
}

export function deleteSaved(id: string): boolean {
  return write(SAVED_KEY, listSaved().filter((item) => item.id !== id));
}
