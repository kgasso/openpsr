// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The talkgroup clipboard. Cut and Copy keep the stored 32-byte records, so a paste keeps every byte (hit count
 * and unmapped bits included) and still works after the originals are deleted or another image is opened. The same
 * talkgroups go to the system clipboard as tab-separated text for spreadsheets; text from elsewhere comes back in
 * through the import dialog.
 */
import { talkgroupCsvRows } from "@openpsr/core/psr500";
import type { Talkgroup } from "@openpsr/core/psr500";
import { formatDelimited } from "@openpsr/core";

export interface TalkgroupClip {
  records: Uint8Array[];
  names: string[];
}

let clip: TalkgroupClip | null = null;

export const getClip = (): TalkgroupClip | null => clip;

export function setClip(records: readonly Uint8Array[], tgs: readonly Talkgroup[]): TalkgroupClip {
  clip = { records: records.map((r) => Uint8Array.from(r)), names: tgs.map((t) => t.tag.trimEnd()) };
  return clip;
}

export const clipText = (tgs: readonly Talkgroup[]): string => formatDelimited(talkgroupCsvRows(tgs), "\t");
