// SPDX-License-Identifier: GPL-3.0-or-later
/** Pieces of the write-to-radio flow that need no DOM, so they can be tested. */
import { radio } from "./radio";

/**
 * Reasons this image must not be written at all, as `safeUpload` will judge it. Warnings and notes on
 * the Problems tab do not block.
 */
export const writeBlockers = (bytes: Uint8Array): string[] => radio.writeBlockers(bytes);

export const backupLabel = (when: Date): string => `scanner backup before write ${when.toISOString().replace(/[:T]/g, "-").slice(0, 19)}`;

export interface BackupSinks {
  /** Keep the copy somewhere durable (the browser's own store). Must throw if it cannot. */
  save: (label: string, bytes: Uint8Array) => Promise<void>;
  /** Hand the user a file as well. Best effort: a blocked download does not stop the write. */
  download: (bytes: Uint8Array, filename: string) => void;
  log: (text: string, kind?: "" | "ok" | "err") => void;
}

/**
 * The `onBackup` hook for safeUpload. If this throws, safeUpload writes nothing, so a failure to
 * keep the backup in browser storage aborts the write.
 */
export async function persistBackup(bytes: Uint8Array, sinks: BackupSinks, when = new Date()): Promise<void> {
  const label = backupLabel(when);
  try {
    await sinks.save(label, bytes);
  } catch (e) {
    throw new Error(`could not keep a backup copy in this browser (${(e as Error).message}); nothing was written`);
  }
  sinks.log("Backup of the scanner's current memory kept in this browser (Recent downloads).", "ok");
  try {
    sinks.download(bytes, `${label.replace(/\s+/g, "_")}.bin`);
    sinks.log("Backup file also downloaded.", "ok");
  } catch {
    sinks.log("Could not download the backup file; the browser copy is still kept.", "err");
  }
}

/** Offer `bytes` to the user as a file download. */
export function downloadFile(bytes: Uint8Array, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
