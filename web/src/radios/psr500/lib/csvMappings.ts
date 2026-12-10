// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Column mappings the user set by hand, remembered in this browser per kind of import and header row,
 * so that the next file from the same source maps itself. DOM-free apart from the storage passed in.
 */
import { type ImportKind, norm } from "@openpsr/core/psr500";

export interface SavedMapping {
  header: boolean;
  mapping: (string | null)[];
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The storage key for a file: its kind and its first row, normalized. */
export const mappingKey = (kind: ImportKind, firstRow: readonly string[]): string => `openpsr-csv-mapping:${kind}:${firstRow.map(norm).join("|")}`;

/** The mapping saved for a file like this one, if it still fits the row. */
export function savedMapping(store: KeyValueStore | null, kind: ImportKind, firstRow: readonly string[]): SavedMapping | null {
  try {
    const raw = store?.getItem(mappingKey(kind, firstRow));
    if (!raw) return null;
    const v = JSON.parse(raw) as SavedMapping;
    if (typeof v.header !== "boolean" || !Array.isArray(v.mapping) || v.mapping.length !== firstRow.length) return null;
    return { header: v.header, mapping: v.mapping.map((k) => (typeof k === "string" ? k : null)) };
  } catch {
    return null;
  }
}

export function saveMapping(store: KeyValueStore | null, kind: ImportKind, firstRow: readonly string[], saved: SavedMapping): void {
  try {
    store?.setItem(mappingKey(kind, firstRow), JSON.stringify(saved));
  } catch {
    // storage full or blocked: the mapping is simply not remembered
  }
}

/** The browser's storage, or null where it cannot be used. */
export function browserStore(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
