// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the channels table's spreadsheet editing does with the text typed into a cell: what a cell holds
 * when editing starts, what the suggestions are, and how the text becomes a change to the record. No DOM
 * here, so it is unit-testable. The table itself is in `shell/ui/kit.tsx`.
 *
 * The cells read the same spellings as the channel CSV import (`looseSquelch`, `applyChannelRow`), so a
 * tone typed here, pasted from a spreadsheet or imported from a file means the same thing.
 */
import {
  CTCSS_TONES,
  DCS_CODES,
  type Conventional,
  DELAY_TENTHS,
  MODES,
  applyChannelRow,
  encodeConventional,
  looseSquelch,
} from "@openpsr/core/psr500";
import { formatDelay } from "./format";
import { parseMHz } from "../../../shell/lib/numbers";
import type { Suggestion } from "../../../shell/lib/suggest";

export { matching, type Suggestion } from "../../../shell/lib/suggest";

/** The ids of the table's columns that can be typed into. */
export type ChannelCell = "tag" | "f" | "m" | "sq" | "d";
export const CHANNEL_CELLS: readonly ChannelCell[] = ["tag", "f", "m", "sq", "d"];

export type CellResult = { ok: true; rec: Conventional } | { ok: false; error: string };

export const isChannelCell = (col: string): col is ChannelCell => (CHANNEL_CELLS as readonly string[]).includes(col);

/** The squelch as text that `looseSquelch` reads back to the same thing. */
export function squelchText(r: Conventional): string {
  const v = r.squelchValue;
  switch (r.squelchType) {
    case 0:
      return "none";
    case 1:
      return v === 0 ? "ctcss:srch" : v < CTCSS_TONES.length ? CTCSS_TONES[v]!.toFixed(1) : `ctcss:#${v}`;
    case 2:
      return v === 0 ? "dcs:srch" : v < DCS_CODES.length ? `D${DCS_CODES[v]}` : `dcs:#${v}`;
    case 3:
      return `NAC ${v.toString(16).toUpperCase().padStart(3, "0")}`;
    case 4:
      return "search";
    default:
      return "none";
  }
}

/** The text a cell holds when editing starts. */
export function cellText(col: ChannelCell, r: Conventional): string {
  switch (col) {
    case "tag":
      return r.tag;
    case "f":
      return (r.frequencyHz / 1e6).toFixed(5).replace(/0{1,2}$/, "");
    case "m":
      return MODES[r.mode] ?? "";
    case "sq":
      return squelchText(r);
    case "d":
      return r.delayEnabled ? String(r.delayTenths / 10) : "off";
  }
}

/** What Delete writes to a cell, or null where a cell cannot be cleared (a channel always has a frequency and a mode). */
export function clearedText(col: ChannelCell): string | null {
  return col === "tag" ? "" : col === "sq" ? "none" : col === "d" ? "off" : null;
}

/** The suggestions for a cell, or none where the text is free. */
export function suggestions(col: ChannelCell): readonly Suggestion[] {
  switch (col) {
    case "m":
      return MODES.map((m) => ({ value: m, label: m }));
    case "sq":
      return [
        { value: "none", label: "None" },
        { value: "search", label: "Search" },
        { value: "ctcss:srch", label: "CTCSS search" },
        { value: "dcs:srch", label: "DCS search" },
        ...CTCSS_TONES.flatMap((t) => (t === null ? [] : [{ value: t.toFixed(1), label: `CTCSS ${t.toFixed(1)} Hz` }])),
        ...DCS_CODES.flatMap((c) => (c === null ? [] : [{ value: `D${c}`, label: `DCS ${c}` }])),
      ];
    case "d":
      return [{ value: "off", label: "Off" }, ...DELAY_TENTHS.map((t) => ({ value: String(t / 10), label: formatDelay(t) }))];
    default:
      return [];
  }
}

/**
 * A NAC in typed text: one to three hex digits. `named` is true when the text says it is a NAC (NAC 293, 293 NAC,
 * $293, 0x293); bare digits are also a CTCSS tone or a DCS code, so they stay a possibility among the others.
 */
export function parseNacText(typed: string): { hex: string; named: boolean } | null {
  const t = typed.trim();
  const named =
    /^nac\s*(?:\$|0x)?([0-9a-f]{1,3})$/i.exec(t) ?? /^(?:\$|0x)?([0-9a-f]{1,3})\s*nac$/i.exec(t) ?? /^(?:\$|0x)([0-9a-f]{1,3})$/i.exec(t);
  if (named) return { hex: named[1]!, named: true };
  const bare = /^([0-9a-f]{1,3})$/i.exec(t);
  return bare ? { hex: bare[1]!, named: false } : null;
}

/**
 * The squelch cell's suggestions once something is typed: a NAC can be any of 4096 values, so it is not listed;
 * the one the text spells is offered instead, padded to three digits. Text that names a NAC offers only that;
 * bare digits that could also be a tone or a code come after the tones and codes they match.
 */
export function withNac(typed: string, found: readonly Suggestion[]): Suggestion[] {
  const n = parseNacText(typed);
  if (!n) return [...found];
  const hex = n.hex.toUpperCase().padStart(3, "0");
  const entry = { value: `NAC ${hex}`, label: `NAC ${hex} (P25)` };
  return n.named ? [entry] : [...found, entry];
}

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `rec` with the text applied to one cell, or why the text cannot be used. */
export function applyCell(rec: Conventional, col: ChannelCell, text: string): CellResult {
  try {
    let next: Conventional = { ...rec, scanLists: [...rec.scanLists] };
    switch (col) {
      case "tag": {
        const tag = text.trimEnd();
        if (tag.length > 16) return { ok: false, error: `A name holds 16 characters; this is ${tag.length}.` };
        next.tag = tag;
        break;
      }
      case "f": {
        const p = parseMHz(text);
        if (!p.ok) return { ok: false, error: p.error };
        next.frequencyHz = p.value;
        break;
      }
      case "m":
        if (text.trim() === "") return { ok: false, error: "Choose a mode: AM, FM, NFM or AUTO." };
        next = applyChannelRow(next, { mode: text });
        break;
      case "sq": {
        const warnings: string[] = [];
        const canon = looseSquelch(text, warnings);
        if (warnings.length) return { ok: false, error: `${warnings[0]![0]!.toUpperCase()}${warnings[0]!.slice(1)}.` };
        next = applyChannelRow(next, { squelch: canon });
        break;
      }
      case "d":
        next = applyChannelRow(next, { delay_s: text.trim() === "" ? "off" : text });
        break;
    }
    // The codec has the last word, so that what is accepted here is what the dialog would accept.
    encodeConventional(next, new Uint8Array(32));
    return { ok: true, rec: next };
  } catch (e) {
    return { ok: false, error: reason(e) };
  }
}

/** Why the text cannot go in the cell, or null when it can. */
export function checkCell(rec: Conventional, col: ChannelCell, text: string): string | null {
  const r = applyCell(rec, col, text);
  return r.ok ? null : r.error;
}
