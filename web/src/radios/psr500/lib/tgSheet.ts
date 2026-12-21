// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the talkgroup table's spreadsheet editing does with the text typed into a cell: what a cell holds when
 * editing starts, what the suggestions are, and how the text becomes a change to the talkgroup. No DOM here, so it
 * is unit-testable. The table itself is in `shell/ui/kit.tsx`; the channels table's counterpart is `sheet.ts`,
 * whose scan list and alert cells these share.
 *
 * The cells read the same spellings as the talkgroup CSV import (`parseId`, `parseType`, `parseDelay`), so an ID
 * typed here, pasted from a spreadsheet or imported from a file means the same thing.
 */
import { TG_OBJECT_PRIVATE, TG_OBJECT_TALKGROUP, type Talkgroup, parseDelay, parseId, parseType } from "@openpsr/core/psr500";
import { alertText, listsTextFor, parseAlert, parseLists, suggestions, type Suggestion } from "./sheet";

export { matching, type Suggestion } from "./sheet";

/**
 * The ids of the talkgroup table's columns that can be edited in place. `id`, `tag`, `ty` and `d` are typed into;
 * `l` (scan lists), `fl` (flags) and `al` (alert) open a small editor, and also read and write plain text, so that
 * copy, paste and fill work on them like on any other cell.
 */
export type TgCell = "id" | "tag" | "ty" | "d" | "fl" | "l" | "al";
export const TG_CELLS: readonly TgCell[] = ["id", "tag", "ty", "d", "fl", "l", "al"];

export const isTgCell = (col: string): col is TgCell => (TG_CELLS as readonly string[]).includes(col);

export type TgResult = { ok: true; tg: Talkgroup } | { ok: false; error: string };

type TgFlagKey = "priority" | "lockout" | "audioBoost";

/** A talkgroup has three on/off settings: the words a cell shows for them, in order. */
export const TG_FLAG_WORDS: readonly { key: TgFlagKey; word: string; label: string }[] = [
  { key: "priority", word: "Pri", label: "Priority" },
  { key: "lockout", word: "L/O", label: "Lockout" },
  { key: "audioBoost", word: "Boost", label: "Audio boost" },
];

const TG_FLAG_ALIASES: Record<string, TgFlagKey> = {
  pri: "priority", priority: "priority",
  "l/o": "lockout", lo: "lockout", lockout: "lockout",
  boost: "audioBoost", audioboost: "audioBoost",
};

/** The flags that are on, as the words the cell uses. */
export function tgFlagList(tg: Pick<Talkgroup, TgFlagKey>): { word: string; kind: "accent" | "warn" | "" }[] {
  return TG_FLAG_WORDS.filter((f) => tg[f.key]).map((f) => ({ word: f.word, kind: f.key === "priority" ? "accent" : f.key === "lockout" ? "warn" : "" }));
}

export const tgFlagsText = (tg: Pick<Talkgroup, TgFlagKey>): string => tgFlagList(tg).map((f) => f.word).join(" ");

export type TgFlagsResult = { ok: true; flags: Record<TgFlagKey, boolean> } | { ok: false; error: string };

/**
 * Reads typed flags: `Pri Boost`. Plain text sets them, so anything not named is off. A sign on any entry makes it
 * a change to what the talkgroup has now: `+pri`, `-boost`.
 */
export function parseTgFlags(text: string, base: Pick<Talkgroup, TgFlagKey>): TgFlagsResult {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const change = parts.some((x) => /^[+-]/.test(x));
  const flags: Record<TgFlagKey, boolean> = change
    ? { priority: base.priority, lockout: base.lockout, audioBoost: base.audioBoost }
    : { priority: false, lockout: false, audioBoost: false };
  for (const part of parts) {
    const m = /^([+-])?(.+)$/.exec(part)!;
    const key = TG_FLAG_ALIASES[m[2]!.toLowerCase()] ?? TG_FLAG_ALIASES[m[2]!.toLowerCase().replace(/[-_]/g, "")];
    if (!key) return { ok: false, error: `"${part}" is not a flag. Use Pri, L/O or Boost.` };
    flags[key] = m[1] !== "-";
  }
  return { ok: true, flags };
}

/** The text a cell holds when editing starts. */
export function tgCellText(col: TgCell, tg: Talkgroup): string {
  switch (col) {
    case "id":
      return tg.wildcard ? "Wildcard" : String(tg.talkgroupId);
    case "tag":
      return tg.tag;
    case "ty":
      return tg.objectType === TG_OBJECT_PRIVATE ? "Private" : tg.objectType === TG_OBJECT_TALKGROUP ? "Talkgroup" : `#${tg.objectType}`;
    case "d":
      return tg.delayEnabled ? String(tg.delayTenths / 10) : "off";
    case "fl":
      return tgFlagsText(tg);
    case "l":
      return listsTextFor(tg.scanLists, tg.favorites, tg.skywarn);
    case "al":
      return alertText(tg);
  }
}

/** What Delete writes to a cell, or null where a cell cannot be cleared (a talkgroup always has an ID and a type). */
export function tgClearedText(col: TgCell): string | null {
  return col === "tag" || col === "l" || col === "fl" || col === "al" ? "" : col === "d" ? "off" : null;
}

/** The suggestions for a cell, or none where the text is free. */
export function tgSuggestions(col: TgCell): readonly Suggestion[] {
  switch (col) {
    case "ty":
      return [
        { value: "Talkgroup", label: "Talkgroup" },
        { value: "Private", label: "Private" },
      ];
    case "d":
      return suggestions("d");
    default:
      return [];
  }
}

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * `tg` with the text applied to one cell, or why the text cannot be used. `systemType` is the type of the system
 * the talkgroup belongs to, which decides how an ID such as `12-345` (EDACS) or `1-02-003` (LTR) is read.
 * Whether the codec accepts the result is for the caller to check against the image (`encodeTalkgroup`).
 */
export function applyTgCell(tg: Talkgroup, col: TgCell, text: string, systemType: number): TgResult {
  try {
    const next: Talkgroup = { ...tg, scanLists: [...tg.scanLists] };
    switch (col) {
      case "id": {
        const p = parseId(text, { systemType });
        if (!p.ok) return { ok: false, error: `${p.error[0]!.toUpperCase()}${p.error.slice(1)}.` };
        if (p.value.wildcard) next.wildcard = true;
        else {
          next.wildcard = false;
          next.talkgroupId = p.value.id;
        }
        break;
      }
      case "tag": {
        const tag = text.trimEnd();
        if (tag.length > 16) return { ok: false, error: `A name holds 16 characters; this is ${tag.length}.` };
        next.tag = tag;
        break;
      }
      case "ty": {
        const p = parseType(text);
        if (!p.ok) return { ok: false, error: "Choose a type: Talkgroup or Private." };
        next.objectType = p.value;
        break;
      }
      case "d": {
        if (/^(|off|none|-)$/i.test(text.trim())) next.delayEnabled = false;
        else {
          const p = parseDelay(text);
          if (!p.ok) return { ok: false, error: `${p.error[0]!.toUpperCase()}${p.error.slice(1)}.` };
          next.delayEnabled = true;
          next.delayTenths = p.value;
        }
        break;
      }
      case "fl": {
        const p = parseTgFlags(text, tg);
        if (!p.ok) return p;
        Object.assign(next, p.flags);
        break;
      }
      case "l": {
        const p = parseLists(text, tg);
        if (!p.ok) return p;
        next.scanLists = p.lists;
        next.favorites = p.favorites;
        next.skywarn = p.skywarn;
        break;
      }
      case "al": {
        const p = parseAlert(text);
        if (!p.ok) return p;
        next.alarm = p.alarm;
        next.ledColor = p.ledColor;
        next.ledLatch = p.ledLatch;
        next.ledFlash = p.ledFlash;
        next.backlight = p.backlight;
        break;
      }
    }
    return { ok: true, tg: next };
  } catch (e) {
    return { ok: false, error: reason(e) };
  }
}

/** Why the text cannot go in the cell, or null when it can. */
export function checkTgCell(tg: Talkgroup, col: TgCell, text: string, systemType: number): string | null {
  const r = applyTgCell(tg, col, text, systemType);
  return r.ok ? null : r.error;
}
