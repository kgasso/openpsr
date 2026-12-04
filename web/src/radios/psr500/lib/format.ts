// SPDX-License-Identifier: GPL-3.0-or-later
/** Display and parsing helpers. Values are shown in everyday units; raw values go in tooltips. */

import { STEP_HZ, formatMHz, parseIntIn, parseMHz } from "../../../shell/lib/numbers";

export { STEP_HZ, formatMHz, parseIntIn, parseMHz };
export type { Parsed } from "../../../shell/lib/numbers";

export const hex = (n: number, width = 2): string => n.toString(16).toUpperCase().padStart(width, "0");
export const pad2 = (n: number): string => String(n).padStart(2, "0");

export { DELAY_TENTHS } from "@openpsr/core/psr500";
export const formatDelay = (tenths: number): string => `${(tenths / 10).toFixed(1)} s`;

/** EDACS talkgroup IDs are Agency (4 bits), Fleet (4 bits), Subfleet (3 bits). */
export const edacsAfs = (id: number): string => `${pad2((id >> 7) & 0xf)}-${pad2((id >> 3) & 0xf)}${id & 7}`;
/** LTR IDs, shown `A-HH-UUU`: Area (bits 13-15), Home repeater (bits 8-12), user ID (low 8 bits). */
export const ltrParts = (id: number): string => `${(id >> 13) & 7}-${pad2((id >> 8) & 0x1f)}-${String(id & 0xff).padStart(3, "0")}`;

/** How a talkgroup ID is shown for each system family. */
export function talkgroupIdText(type: number, id: number, wildcard = false): string {
  if (wildcard) return "Wildcard";
  if (type === 4 || type === 5) return `${id}  (${edacsAfs(id)})`;
  if (type === 6) return `${id}  (${ltrParts(id)})`;
  return String(id);
}

/** Common WX channel frequencies shown beside the attenuation checkboxes. */
export const WX_FREQS = ["162.400", "162.425", "162.450", "162.475", "162.500", "162.525", "162.550"];
