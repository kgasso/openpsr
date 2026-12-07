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
