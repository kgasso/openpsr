// SPDX-License-Identifier: GPL-3.0-or-later
/** What the V-Scanner tab does that needs no DOM: names, labels and keeping a folder's backup. */
import { FOLDER_NAME_LENGTH, type FolderHeader, ScannerImage, imageFromFolder } from "@openpsr/core/psr500";
import type { BackupSinks } from "../../../shell/lib/write";
import { pad2 } from "./format";

/** Why `name` cannot be a folder name, or null if it can. */
export function folderNameError(name: string): string | null {
  if (!name.trim()) return "Give the folder a name.";
  if (name.length > FOLDER_NAME_LENGTH) return `A folder name is up to ${FOLDER_NAME_LENGTH} characters.`;
  if (!/^[ -~]*$/.test(name)) return "Use plain ASCII letters, digits and punctuation.";
  return null;
}

/** The name offered for a new folder: line 4 of the image's welcome text, as the scanner offers it. */
export function defaultFolderName(image: Uint8Array, folder: number): string {
  const line = new ScannerImage(image).getGeneral().welcome[3] ?? "";
  return line.replace(/[^ -~]/g, "").trim().slice(0, FOLDER_NAME_LENGTH) || `FOLDER ${pad2(folder)}`;
}

const stamp = (when: Date) => when.toISOString().replace(/[:T]/g, "-").slice(0, 19);

/** What the copy of a folder read into the editor is called. */
export const folderLabel = (folder: number, name: string, when = new Date()) =>
  `folder ${pad2(folder)} ${name} ${stamp(when)}`.replace(/ +/g, " ");

export const folderFileName = (folder: number, name: string) =>
  `vscanner_${pad2(folder)}_${name.replace(/[^\w.-]+/g, "_") || "folder"}.bin`;

/** Where "Save all folders" puts files: a directory the user chose, or the browser's own copies. */
export interface FolderSink {
  save(fileName: string, image: Uint8Array, label: string): Promise<void>;
}

export type SavedFolder =
  | { status: "empty" }
  | { status: "saved"; name: string; fileName: string }
  | { status: "unreadable"; message: string };

/**
 * Keep one folder's content from "Save all folders". An empty folder is skipped; a folder that
 * was read but cannot be turned into an image is reported, not saved. A sink that throws (disk
 * full, permission taken away) is not caught here: that ends the whole run.
 */
export async function saveFolderTo(sink: FolderSink, folder: number, content: Uint8Array | null, when = new Date()): Promise<SavedFolder> {
  if (!content) return { status: "empty" };
  let parsed: { name: string; image: Uint8Array };
  try {
    parsed = imageFromFolder(content);
  } catch (e) {
    return { status: "unreadable", message: (e as Error).message };
  }
  const fileName = folderFileName(folder, parsed.name);
  await sink.save(fileName, parsed.image, folderLabel(folder, parsed.name, when));
  return { status: "saved", name: parsed.name, fileName };
}

/** The new folder inside the chosen one that holds a run's files, so that nothing is overwritten. */
export const saveAllDirectoryName = (when = new Date()) => `openpsr-folders-${stamp(when)}`;

/** The smallest part of the browser's directory handle that is used (not in TypeScript's DOM types). */
export interface DirectoryHandleLike {
  readonly name: string;
  getDirectoryHandle(name: string, options: { create: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(
    name: string,
    options: { create: boolean },
  ): Promise<{ createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }> }>;
}

/** A sink that writes files into a new directory inside `parent`; returns the new directory's name too. */
export async function directorySink(parent: DirectoryHandleLike, when = new Date()): Promise<{ sink: FolderSink; name: string }> {
  const name = saveAllDirectoryName(when);
  const dir = await parent.getDirectoryHandle(name, { create: true });
  return {
    name,
    sink: {
      async save(fileName, image) {
        const file = await dir.getFileHandle(fileName, { create: true });
        const out = await file.createWritable();
        try {
          await out.write(image);
        } finally {
          await out.close();
        }
      },
    },
  };
}

/** True when the folder still holds what the list on screen says it does. */
export const stillAsListed = (listed: FolderHeader | null, now: string | null) => (listed?.name ?? null) === now;

/**
 * The `onBackup` hook for writing or erasing a folder: keep it as an ordinary image in the
 * browser and hand the user a file. If it cannot be kept, this throws and nothing is changed.
 */
export async function keepFolderBackup(content: Uint8Array, folder: number, sinks: BackupSinks, when = new Date()): Promise<void> {
  const label = `folder ${pad2(folder)} backup ${stamp(when)}`;
  let image: Uint8Array;
  try {
    image = imageFromFolder(content).image;
    await sinks.save(label, image);
  } catch (e) {
    throw new Error(`could not keep a backup of folder ${pad2(folder)} (${(e as Error).message}); nothing was changed`);
  }
  sinks.log("Backup of the folder kept in this browser (Recent downloads).", "ok");
  try {
    sinks.download(image, `${label.replace(/\s+/g, "_")}.bin`);
    sinks.log("Backup file also downloaded.", "ok");
  } catch {
    sinks.log("Could not download the backup file; the browser copy is still kept.", "err");
  }
}
