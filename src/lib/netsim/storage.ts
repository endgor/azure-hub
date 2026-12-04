import { DESIGN_VERSION, type Design } from './types';

/**
 * Browser persistence. Designs live in IndexedDB, which holds hundreds of MB and
 * stores objects without serialising them; localStorage (about 5 MB, strings only)
 * ran out with large imported tenants. localStorage is used only when IndexedDB
 * cannot be opened at all, and anything saved there by earlier versions is moved
 * over once. The backend is chosen when the database opens and never mixed: once
 * IndexedDB is open, a failed write reports failure instead of writing to
 * localStorage, because reads would not see that copy and the next migration would
 * put it back over newer data. Every access is wrapped: storage can be unavailable
 * (private mode, blocked site data) and the simulator must still work.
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

/** Writes `value` unless the store already holds a copy at least as new. */
function putIfNewer(store: IDBObjectStore, value: { updatedAt: number }, key?: IDBValidKey) {
  const existing = store.get(key ?? (value as SavedDesign).id);
  existing.onsuccess = () => {
    const current = existing.result as { updatedAt?: number } | undefined;
    if (!current || !(Number(current.updatedAt) >= Number(value.updatedAt))) store.put(value, key);
  };
}

async function migrate(idb: IDBDatabase) {
  const draft = readLocal<Draft>(DRAFT_KEY);
  const saved = readLocal<SavedDesign[]>(SAVED_KEY);
  if (!draft && !saved) return;
  const tx = idb.transaction([KV, DESIGNS], 'readwrite');
  if (draft && isDesign(draft.design)) putIfNewer(tx.objectStore(KV), draft, 'draft');
  for (const item of Array.isArray(saved) ? saved : []) if (item && typeof item.id === 'string' && isDesign(item.design)) putIfNewer(tx.objectStore(DESIGNS), item);
  await committed(tx);
  removeLocal(DRAFT_KEY);
  removeLocal(SAVED_KEY);
}

/* ---------------- API ---------------- */

async function write(idb: IDBDatabase, store: string, apply: (store: IDBObjectStore) => void): Promise<boolean> {
  try {
    const tx = idb.transaction(store, 'readwrite');
    apply(tx.objectStore(store));
    await committed(tx);
    return true;
  } catch {
    return false;
  }
}

export async function loadDraft(): Promise<Draft | null> {
  const idb = await db();
  let draft: Draft | null | undefined;
  if (idb) {
    try {
      draft = (await done(idb.transaction(KV).objectStore(KV).get('draft'))) as Draft | undefined;
    } catch {
      draft = null;
    }
  } else {
    draft = readLocal<Draft>(DRAFT_KEY);
  }
  return draft && isDesign(draft.design) ? draft : null;
}

export async function saveDraft(draft: Draft): Promise<boolean> {
  const idb = await db();
  if (idb) return write(idb, KV, (store) => store.put(draft, 'draft'));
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
  } else {
    list = readLocal<SavedDesign[]>(SAVED_KEY);
  }
  return Array.isArray(list) ? list.filter((item) => item && isDesign(item.design)).sort((a, b) => b.updatedAt - a.updatedAt) : [];
}

export async function upsertSaved(item: SavedDesign): Promise<boolean> {
  const idb = await db();
  if (idb) return write(idb, DESIGNS, (store) => store.put(item));
  const list = (readLocal<SavedDesign[]>(SAVED_KEY) ?? []).filter((existing) => existing.id !== item.id);
  return writeLocal(SAVED_KEY, [item, ...list]);
}

export async function deleteSaved(id: string): Promise<boolean> {
  const idb = await db();
  if (idb) return write(idb, DESIGNS, (store) => store.delete(id));
  return writeLocal(SAVED_KEY, (readLocal<SavedDesign[]>(SAVED_KEY) ?? []).filter((item) => item.id !== id));
}
