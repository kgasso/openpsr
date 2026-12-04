// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Local-only image store (IndexedDB). Every download is kept here so there is
 * always a recent copy of what was on the scanner, even if the user never
 * saves a file. Nothing leaves the browser.
 */
const DB = "openpsr";
const STORE = "images";
const SESSION = "session";
const KEEP = 20;

export interface StoredImage {
  id: number;
  savedAt: number;
  label: string;
  bytes: ArrayBuffer;
  /** radio type it was read from; absent on the oldest copies (all PSR-500 family) */
  radio?: string;
}

export interface ImageSource {
  radio: string;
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
  const all = await listImages();
  if (all.length > KEEP) {
    const tx2 = db.transaction(STORE, "readwrite");
    all.slice(KEEP).forEach((r) => tx2.objectStore(STORE).delete(r.id));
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
  return rows.sort((a, b) => b.savedAt - a.savedAt);
}

export async function deleteImage(id: number): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).delete(id);
  await done(tx);
  db.close();
}

/** The working copy, kept so a reload or crash does not lose edits. One slot. */
export interface StoredSession {
  label: string;
  savedAt: number;
  dirty: boolean;
  bytes: ArrayBuffer;
}

export async function saveSession(s: Omit<StoredSession, "savedAt">): Promise<void> {
  const db = await open();
  const tx = db.transaction(SESSION, "readwrite");
  tx.objectStore(SESSION).put({ ...s, savedAt: Date.now() }, "current");
  await done(tx);
  db.close();
}

export async function loadSession(): Promise<StoredSession | null> {
  const db = await open();
  const req = db.transaction(SESSION).objectStore(SESSION).get("current");
  const row = await new Promise<StoredSession | undefined>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as StoredSession | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return row ?? null;
}

export async function clearSession(): Promise<void> {
  const db = await open();
  const tx = db.transaction(SESSION, "readwrite");
  tx.objectStore(SESSION).delete("current");
  await done(tx);
  db.close();
}
