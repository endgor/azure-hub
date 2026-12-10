import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Design } from './types';

type Storage = typeof import('./storage');

const design = (name: string): Design => ({ version: 1, name, nodes: [], edges: [] });

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

/** A fresh module instance, as after a page reload: the database is opened (and migrated) again. */
async function reload(): Promise<Storage> {
  vi.resetModules();
  return import('./storage');
}

/** Makes the next IndexedDB put abort its transaction, as a quota error would. */
function abortNextPut() {
  const original = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, ...args) {
    const request = original.apply(this, args as Parameters<typeof original>);
    this.transaction.abort();
    return request;
  });
  return spy;
}

let local: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  local = memoryStorage();
  vi.stubGlobal('window', { localStorage: local });
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('netsim storage when an IndexedDB write fails', () => {
  it('reports a failed named save and keeps the newer version after reload', async () => {
    let storage = await reload();
    abortNextPut();
    expect(await storage.upsertSaved({ id: 'd1', design: design('v1'), updatedAt: 1 })).toBe(false);
    expect(local.data.size).toBe(0);
    expect(await storage.listSaved()).toEqual([]);

    expect(await storage.upsertSaved({ id: 'd1', design: design('v2'), updatedAt: 2 })).toBe(true);

    storage = await reload();
    const list = await storage.listSaved();
    expect(list.map((item) => item.design.name)).toEqual(['v2']);
  });

  it('reports a failed draft save and keeps the newer draft after reload', async () => {
    let storage = await reload();
    abortNextPut();
    expect(await storage.saveDraft({ design: design('old'), updatedAt: 1 })).toBe(false);
    expect(local.data.size).toBe(0);

    expect(await storage.saveDraft({ design: design('new'), updatedAt: 2 })).toBe(true);

    storage = await reload();
    expect((await storage.loadDraft())?.design.name).toBe('new');
  });

  it('reports a failed delete instead of claiming success', async () => {
    const storage = await reload();
    await storage.upsertSaved({ id: 'd1', design: design('keep'), updatedAt: 1 });
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(function (this: IDBObjectStore) {
      this.transaction.abort();
      return {} as IDBRequest<undefined>;
    });
    expect(await storage.deleteSaved('d1')).toBe(false);
    expect((await storage.listSaved()).map((item) => item.id)).toEqual(['d1']);
  });
});

describe('netsim storage migration from localStorage', () => {
  it('moves legacy data into IndexedDB once', async () => {
    local.setItem('azurehub:netsim:draft', JSON.stringify({ design: design('legacy draft'), updatedAt: 1 }));
    local.setItem('azurehub:netsim:saved', JSON.stringify([{ id: 'd1', design: design('legacy'), updatedAt: 1 }]));

    const storage = await reload();
    expect((await storage.loadDraft())?.design.name).toBe('legacy draft');
    expect((await storage.listSaved()).map((item) => item.design.name)).toEqual(['legacy']);
    expect(local.data.size).toBe(0);
  });

  it('never replaces newer IndexedDB data with an older localStorage copy', async () => {
    let storage = await reload();
    await storage.upsertSaved({ id: 'd1', design: design('newer'), updatedAt: 2 });
    await storage.saveDraft({ design: design('newer draft'), updatedAt: 2 });

    local.setItem('azurehub:netsim:draft', JSON.stringify({ design: design('stale draft'), updatedAt: 1 }));
    local.setItem('azurehub:netsim:saved', JSON.stringify([{ id: 'd1', design: design('stale'), updatedAt: 1 }]));

    storage = await reload();
    expect((await storage.listSaved()).map((item) => item.design.name)).toEqual(['newer']);
    expect((await storage.loadDraft())?.design.name).toBe('newer draft');
    expect(local.data.size).toBe(0);
  });

  it('falls back to localStorage only when IndexedDB cannot be opened', async () => {
    vi.stubGlobal('indexedDB', undefined);
    let storage = await reload();
    expect(await storage.upsertSaved({ id: 'd1', design: design('local'), updatedAt: 1 })).toBe(true);
    expect(await storage.saveDraft({ design: design('local draft'), updatedAt: 1 })).toBe(true);

    storage = await reload();
    expect((await storage.listSaved()).map((item) => item.design.name)).toEqual(['local']);
    expect((await storage.loadDraft())?.design.name).toBe('local draft');
  });
});
