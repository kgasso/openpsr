// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Local-only image store (IndexedDB). Every download is kept here so there is
 * always a recent copy of what was on the scanner, even if the user never
 * saves a file. Nothing leaves the browser.
 */
import { leftBehind } from "./lib/session";

const DB = "openpsr";
const STORE = "images";
const SESSION = "session";

/**
 * What a copy is: a read, the backup taken before a write, or one of "Save all folders". Each kind has its own
 * limit, so a lot of one never pushes out another. A "Save all folders" run is up to 21 copies, so three fit.
 */
export type CopyKind = "read" | "backup" | "folder";
export const KEEP: Readonly<Record<CopyKind, number>> = { read: 20, backup: 20, folder: 63 };

export interface StoredImage {
  id: number;
  savedAt: number;
  label: string;
  bytes: ArrayBuffer;
  /** radio type it was read from; absent on the oldest copies (all PSR-500 family) */
  radio?: string;
  /** absent on copies kept before 0.6.1 */
  kind?: CopyKind;
}

export interface ImageSource {
  radio: string;
  kind: CopyKind;
}

/** A copy's kind; for one kept before 0.6.1, worked out from its label. */
export const copyKind = (r: Pick<StoredImage, "kind" | "label">): CopyKind =>
  r.kind ?? (/^scanner backup before write |^folder \d\d backup \d{4}-/.test(r.label) ? "backup" : /^folder \d\d /.test(r.label) ? "folder" : "read");

/** The copies past their kind's limit, from a list with the newest first. */
export function pastLimit<T extends Pick<StoredImage, "kind" | "label">>(newestFirst: readonly T[]): T[] {
  const count: Record<CopyKind, number> = { read: 0, backup: 0, folder: 0 };
  return newestFirst.filter((r) => ++count[copyKind(r)] > KEEP[copyKind(r)]);
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains(SESSION)) db.createObjectStore(SESSION);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveImage(label: string, bytes: Uint8Array, source: ImageSource): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, "readwrite");
  const copy = bytes.slice().buffer;
  tx.objectStore(STORE).add({ savedAt: Date.now(), label, bytes: copy, ...source });
  await done(tx);
  const old = pastLimit(await listImages());
  if (old.length) {
    const tx2 = db.transaction(STORE, "readwrite");
    old.forEach((r) => tx2.objectStore(STORE).delete(r.id));
    await done(tx2);
  }
  db.close();
}

/** Newest first. */
export async function listImages(): Promise<StoredImage[]> {
  const db = await open();
  const req = db.transaction(STORE).objectStore(STORE).getAll();
  const rows = await new Promise<StoredImage[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as StoredImage[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.sort((a, b) => b.savedAt - a.savedAt || b.id - a.id);
}

export async function deleteImage(id: number): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).delete(id);
  await done(tx);
  db.close();
}

/** A working copy, kept so a reload or crash does not lose edits. Each open tab has its own. */
export interface StoredSession {
  /** the tab that kept it ("current" for a copy kept before 0.6.1, when there was one for all tabs) */
  id: string;
  label: string;
  savedAt: number;
  dirty: boolean;
  bytes: ArrayBuffer;
}

/** This page's slot. A new one each time the page opens, so what an earlier page kept stays until it is dealt with. */
const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const TAB_LOCK = "openpsr-tab-";

let claimed: Promise<void> | null = null;

/** Holds a Web Lock for as long as the page is open (the browser lets go of it), which tells other tabs that this slot is in use. */
export function claimTab(): Promise<void> {
  claimed ??= new Promise((resolve) => {
    if (!navigator.locks) return resolve();
    navigator.locks
      .request(TAB_LOCK + TAB_ID, () => {
        resolve();
        return new Promise<void>(() => {});
      })
      .catch(() => resolve());
  });
  return claimed;
}

async function openTabs(): Promise<Set<string>> {
  const held = (await navigator.locks?.query())?.held ?? [];
  return new Set([TAB_ID, ...held.flatMap((l) => (l.name?.startsWith(TAB_LOCK) ? [l.name.slice(TAB_LOCK.length)] : []))]);
}

export async function saveSession(s: Omit<StoredSession, "savedAt" | "id">): Promise<void> {
  await claimTab(); // before the copy exists, so that no other tab takes it for a leftover
  const db = await open();
  const tx = db.transaction(SESSION, "readwrite");
  tx.objectStore(SESSION).put({ ...s, savedAt: Date.now() }, TAB_ID);
  await done(tx);
  db.close();
}

/** The working copies left by tabs that are closed, newest first; drops those past the limit. */
export async function leftSessions(): Promise<StoredSession[]> {
  const db = await open();
  const all: StoredSession[] = [];
  const tx = db.transaction(SESSION);
  const req = tx.objectStore(SESSION).openCursor();
  req.onsuccess = () => {
    const at = req.result;
    if (!at) return;
    all.push({ ...(at.value as Omit<StoredSession, "id">), id: String(at.key) });
    at.continue();
  };
  await done(tx);
  // Asked after reading: a tab holds its lock before it keeps a copy, so one without a lock now is closed.
  const { offer, drop } = leftBehind(all, await openTabs());
  if (drop.length) {
    const tx2 = db.transaction(SESSION, "readwrite");
    drop.forEach((s) => tx2.objectStore(SESSION).delete(s.id));
    await done(tx2);
  }
  db.close();
  return offer;
}

export async function clearSession(id: string): Promise<void> {
  const db = await open();
  const tx = db.transaction(SESSION, "readwrite");
  tx.objectStore(SESSION).delete(id);
  await done(tx);
  db.close();
}
