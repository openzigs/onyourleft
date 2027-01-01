// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether this device's storage holds something under `key` for *Erase
 * everything* to remove (#5194). A list or a map left empty, as a forgotten
 * sensor leaves it, is nothing. Never throws: storage that refuses holds
 * nothing that an erase could remove.
 */
export function holdsStored(storage: Pick<Storage, 'getItem'> | undefined, key: string): boolean {
  try {
    const text = storage?.getItem(key) ?? null;
    return text !== null && text !== '[]' && text !== '{}';
  } catch {
    return false;
  }
}
