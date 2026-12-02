import { DESIGN_VERSION, type Design } from './types';

/**
 * Browser persistence. Designs live in IndexedDB, which holds hundreds of MB and
 * stores objects without serialising them; localStorage (about 5 MB, strings only)
 * ran out with large imported tenants. localStorage stays as the fallback when
 * IndexedDB is unavailable, and anything saved there by earlier versions is moved
 * over once. Every access is wrapped: storage can be unavailable (private mode,
 * blocked site data) and the simulator must still work.
 *
 * - The draft is the design currently on the canvas, autosaved continuously.
 * - Saved designs are explicit snapshots the user named and kept.
 */

const DRAFT_KEY = 'azurehub:netsim:draft';
const SAVED_KEY = 'azurehub:netsim:saved';
const DB_NAME = 'azurehub-netsim';
const DB_VERSION = 1;
const KV = 'kv';
const DESIGNS = 'designs';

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

export function isDesign(value: unknown): value is Design {
  const v = value as Design;
  return Boolean(v) && v.version === DESIGN_VERSION && Array.isArray(v.nodes) && Array.isArray(v.edges) && typeof v.name === 'string';
}

/* ---------------- localStorage (fallback) ---------------- */

function readLocal<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeLocal(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // nothing to do
  }
}

/* ---------------- IndexedDB ---------------- */

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const committed = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

let database: Promise<IDBDatabase | null> | null = null;

/** Opens the database once, moving localStorage data over on first use. Resolves null when IndexedDB is unusable. */
function db(): Promise<IDBDatabase | null> {
  if (!database) {
    database = new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') return resolve(null);
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const created = request.result;
          if (!created.objectStoreNames.contains(KV)) created.createObjectStore(KV);
          if (!created.objectStoreNames.contains(DESIGNS)) created.createObjectStore(DESIGNS, { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    }).then(async (opened) => {
      if (opened) await migrate(opened).catch(() => undefined);
      return opened;
    });
  }
  return database;
}

async function migrate(idb: IDBDatabase) {
  const draft = readLocal<Draft>(DRAFT_KEY);
  const saved = readLocal<SavedDesign[]>(SAVED_KEY);
  if (!draft && !saved) return;
  const tx = idb.transaction([KV, DESIGNS], 'readwrite');
  if (draft && isDesign(draft.design)) tx.objectStore(KV).put(draft, 'draft');
  for (const item of Array.isArray(saved) ? saved : []) if (isDesign(item.design)) tx.objectStore(DESIGNS).put(item);
  await committed(tx);
  removeLocal(DRAFT_KEY);
  removeLocal(SAVED_KEY);
}

/* ---------------- API ---------------- */

export async function loadDraft(): Promise<Draft | null> {
  const idb = await db();
  if (idb) {
    try {
      const draft = (await done(idb.transaction(KV).objectStore(KV).get('draft'))) as Draft | undefined;
      return draft && isDesign(draft.design) ? draft : null;
    } catch {
      // fall through
    }
  }
  const draft = readLocal<Draft>(DRAFT_KEY);
  return draft && isDesign(draft.design) ? draft : null;
}

export async function saveDraft(draft: Draft): Promise<boolean> {
  const idb = await db();
  if (idb) {
    try {
      const tx = idb.transaction(KV, 'readwrite');
      tx.objectStore(KV).put(draft, 'draft');
      await committed(tx);
      return true;
    } catch {
      // fall through
    }
  }
  return writeLocal(DRAFT_KEY, draft);
}

export async function listSaved(): Promise<SavedDesign[]> {
  const idb = await db();
  let list: SavedDesign[] | null = null;
  if (idb) {
    try {
      list = (await done(idb.transaction(DESIGNS).objectStore(DESIGNS).getAll())) as SavedDesign[];
    } catch {
      list = null;
    }
  }
  list ??= readLocal<SavedDesign[]>(SAVED_KEY) ?? [];
  return Array.isArray(list) ? list.filter((item) => isDesign(item.design)).sort((a, b) => b.updatedAt - a.updatedAt) : [];
}

export async function upsertSaved(item: SavedDesign): Promise<boolean> {
  const idb = await db();
  if (idb) {
    try {
      const tx = idb.transaction(DESIGNS, 'readwrite');
      tx.objectStore(DESIGNS).put(item);
      await committed(tx);
      return true;
    } catch {
      // fall through
    }
  }
  const list = (readLocal<SavedDesign[]>(SAVED_KEY) ?? []).filter((existing) => existing.id !== item.id);
  return writeLocal(SAVED_KEY, [item, ...list]);
}

export async function deleteSaved(id: string): Promise<boolean> {
  const idb = await db();
  if (idb) {
    try {
      const tx = idb.transaction(DESIGNS, 'readwrite');
      tx.objectStore(DESIGNS).delete(id);
      await committed(tx);
      return true;
    } catch {
      // fall through
    }
  }
  return writeLocal(SAVED_KEY, (readLocal<SavedDesign[]>(SAVED_KEY) ?? []).filter((item) => item.id !== id));
}
