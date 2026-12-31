// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * An IndexedDB database as text, and back: its version, its stores and indexes,
 * and every row, read with the browser's own interface and no store code.
 */

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** A value JSON has no word for, under the name of its kind. */
type Tagged = '$undefined' | '$number' | '$bytes' | '$blob' | '$key';

export interface SavedStore {
  readonly name: string;
  readonly keyPath: string | string[] | null;
  readonly autoIncrement: boolean;
  readonly indexes: readonly {
    readonly name: string;
    readonly keyPath: string | string[];
    readonly unique: boolean;
    readonly multiEntry: boolean;
  }[];
  readonly rows: readonly Json[];
}

export interface SavedDatabase {
  readonly name: string;
  readonly version: number;
  readonly stores: readonly SavedStore[];
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
const tagged = (tag: Tagged, value: Json): Json => ({ [tag]: value });

/**
 * A value as JSON. ⚠️ A key's own bytes are never written: a `CryptoKey` becomes
 * what it is for, and {@link fromJson} makes a new one. So a restored device
 * key does not match the public key beside it.
 */
export async function toJson(value: unknown): Promise<Json> {
  if (value === undefined) return tagged('$undefined', true);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) && !Object.is(value, -0)
      ? value
      : tagged('$number', nameOf(value));
  }
  if (Array.isArray(value)) return Promise.all(value.map(toJson));
  if (value instanceof Uint8Array) return tagged('$bytes', base64(value));
  if (value instanceof Blob) {
    return tagged('$blob', {
      type: value.type,
      bytes: base64(new Uint8Array(await value.arrayBuffer())),
    });
  }
  if (value instanceof CryptoKey) {
    const { name, hash } = value.algorithm as { name: string; hash?: { name: string } };
    return tagged('$key', {
      algorithm: hash === undefined ? { name } : { name, hash: hash.name },
      type: value.type,
      extractable: value.extractable,
      usages: [...value.usages],
    });
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`no way to write a ${Object.prototype.toString.call(value)}`);
  }
  const entries: [string, Json][] = [];
  for (const [key, each] of Object.entries(value)) entries.push([key, await toJson(each)]);
  return Object.fromEntries(entries);
}

const nameOf = (value: number): string => (Object.is(value, -0) ? '-0' : String(value));

/** What {@link toJson} wrote. */
export async function fromJson(json: Json): Promise<unknown> {
  if (json === null || typeof json !== 'object') return json;
  if (Array.isArray(json)) return Promise.all((json as readonly Json[]).map(fromJson));
  const row = json as Readonly<Record<string, Json>>;
  if ('$undefined' in row) return undefined;
  if ('$number' in row) return Number(row['$number']);
  if ('$bytes' in row) return new Uint8Array(Buffer.from(row['$bytes'] as string, 'base64'));
  if ('$blob' in row) {
    const { type, bytes } = row['$blob'] as { type: string; bytes: string };
    return new Blob([Buffer.from(bytes, 'base64')], { type });
  }
  if ('$key' in row) {
    const { algorithm, type, extractable, usages } = row['$key'] as {
      algorithm: { name: string };
      type: string;
      extractable: boolean;
      usages: KeyUsage[];
    };
    // A pair needs its public half's use too, or making it is refused.
    const made = await crypto.subtle.generateKey(
      algorithm,
      extractable,
      type === 'private' ? [...usages, 'verify'] : usages,
    );
    return 'privateKey' in made ? made.privateKey : made;
  }
  const entries: [string, unknown][] = [];
  for (const [key, each] of Object.entries(row)) entries.push([key, await fromJson(each)]);
  return Object.fromEntries(entries);
}

async function answer<Result>(request: IDBRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('the database refused'));
    };
  });
}

/** Reads the whole database `name`. */
export async function saveDatabase(name: string): Promise<SavedDatabase> {
  const database = await answer(indexedDB.open(name));
  try {
    const stores: SavedStore[] = [];
    for (const each of [...database.objectStoreNames]) {
      const store = database.transaction(each, 'readonly').objectStore(each);
      const indexes = [...store.indexNames].map((index) => {
        const { keyPath, unique, multiEntry } = store.index(index);
        return { name: index, keyPath, unique, multiEntry };
      });
      const { keyPath, autoIncrement } = store;
      if (keyPath === null) throw new Error(`${each} keeps its keys outside its rows`);
      const rows = await answer(store.getAll());
      stores.push({
        name: each,
        keyPath,
        autoIncrement,
        indexes,
        rows: await Promise.all(rows.map(toJson)),
      });
    }
    return { name, version: database.version, stores };
  } finally {
    database.close();
  }
}

/** Makes the database `saved` describes, which must not exist. */
export async function restoreDatabase(saved: SavedDatabase): Promise<void> {
  // Before a transaction opens: making a key or a blob would let it close.
  const rows = new Map<string, unknown[]>();
  for (const store of saved.stores) {
    rows.set(store.name, await Promise.all(store.rows.map(fromJson)));
  }
  const opening = indexedDB.open(saved.name, saved.version);
  let made = false;
  opening.onupgradeneeded = (event) => {
    made = event.oldVersion === 0;
    if (!made) return;
    for (const { name, keyPath, autoIncrement, indexes } of saved.stores) {
      const store = opening.result.createObjectStore(name, { keyPath, autoIncrement });
      for (const index of indexes) {
        store.createIndex(index.name, index.keyPath, {
          unique: index.unique,
          multiEntry: index.multiEntry,
        });
      }
      for (const row of rows.get(name) ?? []) store.add(row);
    }
  };
  const database = await answer(opening);
  database.close();
  if (!made) throw new Error(`the database ${saved.name} was there already`);
}
