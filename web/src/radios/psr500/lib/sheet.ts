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
  ALARMS,
  BACKLIGHT,
  CTCSS_TONES,
  DCS_CODES,
  type Conventional,
  DELAY_TENTHS,
  LED_COLORS,
  MODES,
  applyChannelRow,
  encodeConventional,
  looseSquelch,
} from "@openpsr/core/psr500";
import { formatDelay } from "./format";
import { parseMHz } from "../../../shell/lib/numbers";
import type { Suggestion } from "../../../shell/lib/suggest";

export { matching, type Suggestion } from "../../../shell/lib/suggest";

/**
 * The ids of the table's columns that can be edited in place. The first five are typed into; `l` (scan lists), `fl`
 * (flags) and `al` (alert: alarm, LED and backlight) open a small editor, and also read and write plain text, so
 * that copy, paste and fill work on them like on any other cell.
 */
export type ChannelCell = "tag" | "f" | "m" | "sq" | "d" | "l" | "fl" | "al";
export const CHANNEL_CELLS: readonly ChannelCell[] = ["tag", "f", "m", "sq", "d", "l", "fl", "al"];

export type CellResult = { ok: true; rec: Conventional } | { ok: false; error: string };

/** The scan list fields and the alert fields, which a channel and a talkgroup both have, so one set of cells serves both. */
export type ListFields = Pick<Conventional, "scanLists" | "favorites" | "skywarn">;
export type AlertFields = Pick<Conventional, "alarm" | "ledColor" | "ledLatch" | "ledFlash" | "backlight">;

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
      // Typed, "NAC F7E" means any NAC and reads as Search, so a stored F7E is written in the form that keeps it.
      return v === ANY_NAC ? "nac:F7E" : `NAC ${v.toString(16).toUpperCase().padStart(3, "0")}`;
    case 4:
      return "search";
    default:
      return "none";
  }
}

/** P25's "any NAC" ($F7E): typed as a NAC it is the scanner's Search squelch instead. */
const ANY_NAC = 0xf7e;

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The scan lists as text: runs of three or more as ranges, then Fav and Sky. `01-05 08 Fav` */
export function listsTextFor(lists: readonly number[], favorites: boolean, skywarn: boolean): string {
  const a = [...new Set(lists)].sort((x, y) => x - y);
  const out: string[] = [];
  for (let i = 0; i < a.length; ) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j]! + 1) j++;
    if (j - i >= 2) out.push(`${pad2(a[i]!)}-${pad2(a[j]!)}`);
    else for (let k = i; k <= j; k++) out.push(pad2(a[k]!));
    i = j + 1;
  }
  if (favorites) out.push("Fav");
  if (skywarn) out.push("Sky");
  return out.join(" ");
}

export const listsText = (r: ListFields): string => listsTextFor(r.scanLists, r.favorites, r.skywarn);

/** The scan lists for a narrow cell: the first three groups, then how many more there are. */
export function listsShort(r: ListFields): string {
  const groups = listsTextFor(r.scanLists, r.favorites, r.skywarn).split(" ").filter(Boolean);
  return groups.length > 4 ? `${groups.slice(0, 3).join(" ")} +${groups.length - 3}` : groups.join(" ");
}

export type ListsResult = { ok: true; lists: number[]; favorites: boolean; skywarn: boolean } | { ok: false; error: string };

/**
 * Reads typed scan lists. Plain text sets them: `1-5 8 fav`. A sign on any entry makes the whole text a change
 * to what the channel has now: `+7` adds list 7, `-3` takes list 3 out, `-1-4` takes out lists 1 to 4. Empty
 * text or "none" is no lists at all.
 */
export function parseLists(text: string, base: ListFields): ListsResult {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length === 1 && /^(none|-)$/i.test(parts[0]!)) return { ok: true, lists: [], favorites: false, skywarn: false };
  const change = parts.some((x) => /^[+-]/.test(x));
  const lists = new Set<number>(change ? base.scanLists : []);
  let favorites = change ? base.favorites : false;
  let skywarn = change ? base.skywarn : false;
  for (const part of parts) {
    const m = /^([+-])?(?:(\d{1,2})(?:[-\u2013](\d{1,2}))?|(fav|favorites?|sky|skywarn))$/i.exec(part);
    if (!m) return { ok: false, error: `"${part}" is not a scan list. Use numbers 1 to 20, ranges like 1-5, Fav or Sky.` };
    const on = m[1] !== "-";
    if (m[4]) {
      if (/^f/i.test(m[4])) favorites = on;
      else skywarn = on;
      continue;
    }
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    if (from < 1 || to > 20) return { ok: false, error: "Scan lists run from 1 to 20." };
    if (from > to) return { ok: false, error: `"${part}" runs backwards. Write it as ${to}-${from}.` };
    for (let n = from; n <= to; n++) (on ? lists.add(n) : lists.delete(n));
  }
  return { ok: true, lists: [...lists].sort((a, b) => a - b), favorites, skywarn };
}

type FlagKey = "priority" | "lockout" | "attenuator" | "audioBoost" | "digitalAgc" | "superTrack";

/**
 * The flags in the order a cell lists them, with the words it shows. Digital AGC and Super Track are on in a new
 * channel, so the cell names them when they are off (`noAGC`, `noSuper`) and leaves an ordinary channel blank.
 */
export const FLAG_WORDS: readonly { key: FlagKey; word: string; label: string; onByDefault?: true }[] = [
  { key: "priority", word: "Pri", label: "Priority" },
  { key: "lockout", word: "L/O", label: "Lockout" },
  { key: "attenuator", word: "Att", label: "Attenuator" },
  { key: "audioBoost", word: "Boost", label: "Audio boost" },
  { key: "digitalAgc", word: "noAGC", label: "Digital AGC", onByDefault: true },
  { key: "superTrack", word: "noSuper", label: "Super Track", onByDefault: true },
];

/** What a word turns on (true) or off (false) in a flag. */
const FLAG_ALIASES: Record<string, [FlagKey, boolean]> = {
  pri: ["priority", true], priority: ["priority", true],
  "l/o": ["lockout", true], lo: ["lockout", true], lockout: ["lockout", true],
  att: ["attenuator", true], attenuator: ["attenuator", true],
  boost: ["audioBoost", true], audioboost: ["audioBoost", true],
  agc: ["digitalAgc", true], digitalagc: ["digitalAgc", true], noagc: ["digitalAgc", false],
  super: ["superTrack", true], supertrack: ["superTrack", true], nosuper: ["superTrack", false], nosupertrack: ["superTrack", false],
};

/** The flags worth showing, as the words the cell uses. */
export function flagList(r: Conventional): { word: string; kind: "accent" | "warn" | "" }[] {
  const out: { word: string; kind: "accent" | "warn" | "" }[] = [];
  for (const f of FLAG_WORDS) {
    const on = f.onByDefault ? !r[f.key] : r[f.key];
    if (on) out.push({ word: f.word, kind: f.key === "priority" ? "accent" : f.key === "lockout" ? "warn" : "" });
  }
  return out;
}

export const flagsText = (r: Conventional): string => flagList(r).map((f) => f.word).join(" ");

export type FlagsResult = { ok: true; flags: Record<FlagKey, boolean> } | { ok: false; error: string };

/**
 * Reads typed flags: `Pri Att noAGC`. Plain text sets them: anything not named is off, except Digital AGC and
 * Super Track, which stay on unless `noAGC` or `noSuper` says otherwise. A sign on any entry makes it a change to
 * what the channel has now: `+pri`, `-att`, `+noagc`.
 */
export function parseFlags(text: string, base: Conventional): FlagsResult {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const change = parts.some((x) => /^[+-]/.test(x));
  const flags: Record<FlagKey, boolean> = change
    ? { priority: base.priority, lockout: base.lockout, attenuator: base.attenuator, audioBoost: base.audioBoost, digitalAgc: base.digitalAgc, superTrack: base.superTrack }
    : { priority: false, lockout: false, attenuator: false, audioBoost: false, digitalAgc: true, superTrack: true };
  for (const part of parts) {
    const m = /^([+-])?(.+)$/.exec(part)!;
    const on = m[1] !== "-";
    const word = m[2]!.toLowerCase();
    const hit = FLAG_ALIASES[word] ?? FLAG_ALIASES[word.replace(/[-_]/g, "")];
    if (!hit) return { ok: false, error: `"${part}" is not a flag. Use Pri, L/O, Att, Boost, noAGC or noSuper.` };
    flags[hit[0]] = on ? hit[1] : !hit[1];
  }
  return { ok: true, flags };
}

/** What a channel's alert settings amount to, for showing them in a narrow cell. */
export function alertParts(r: AlertFields): { alarm: string | null; led: number; extras: string[] } {
  return {
    alarm: r.alarm ? (ALARMS[r.alarm] ?? `#${r.alarm}`) : null,
    led: r.ledColor,
    extras: [r.ledLatch ? "LED latch" : "", r.ledFlash ? "LED flash" : "", r.backlight ? `Backlight ${BACKLIGHT[r.backlight] ?? `#${r.backlight}`}` : ""].filter(Boolean),
  };
}

/**
 * The alert settings as text: `Alert, LED Red, latch, flash, BL On`. Only what is not at its default is named.
 * `ledName` words the LED part where the text is for reading and not for copying, such as a tooltip.
 */
export function alertText(r: AlertFields, ledName: (preset: number) => string = (i) => LED_COLORS[i] ?? `#${i}`): string {
  return [
    r.alarm ? (ALARMS[r.alarm] ?? `#${r.alarm}`) : "",
    r.ledColor ? `LED ${ledName(r.ledColor)}` : "",
    r.ledLatch ? "latch" : "",
    r.ledFlash ? "flash" : "",
    r.backlight ? `BL ${BACKLIGHT[r.backlight] ?? `#${r.backlight}`}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export type AlertResult = { ok: true; alarm: number; ledColor: number; ledLatch: boolean; ledFlash: boolean; backlight: number } | { ok: false; error: string };

const indexIn = (names: readonly string[], v: string): number => {
  const i = names.findIndex((n) => n.toLowerCase() === v.toLowerCase());
  return i >= 0 ? i : /^\d+$/.test(v) && Number(v) < names.length ? Number(v) : -1;
};

/**
 * Reads typed alert settings, separated by commas: an alarm name, `LED Red`, `latch`, `flash`, `BL On`. What is not
 * named goes back to its default (no alarm, LED off, no latch, no flash, backlight off); empty text clears them all.
 */
export function parseAlert(text: string): AlertResult {
  let alarm = 0;
  let ledColor = 0;
  let ledLatch = false;
  let ledFlash = false;
  let backlight = 0;
  for (const raw of text.split(/[,;]/)) {
    const part = raw.trim();
    const v = part.toLowerCase();
    if (!v || v === "none") continue;
    let m: RegExpExecArray | null;
    if (indexIn(ALARMS, part) > 0) alarm = indexIn(ALARMS, part);
    else if (v === "latch" || v === "led latch") ledLatch = true;
    else if (v === "flash" || v === "led flash") ledFlash = true;
    else if ((m = /^led\s*(.+)$/.exec(v))) {
      const i = indexIn(LED_COLORS, m[1]!.trim());
      if (i < 0) return { ok: false, error: `"${m[1]!.trim()}" is not an LED color. Use ${LED_COLORS.slice(1).join(", ")}.` };
      ledColor = i;
    } else if ((m = /^(?:bl|backlight)\s*(.+)$/.exec(v))) {
      const i = indexIn(BACKLIGHT, m[1]!.trim());
      if (i < 0) return { ok: false, error: `"${m[1]!.trim()}" is not a backlight setting. Use ${BACKLIGHT.join(", ")}.` };
      backlight = i;
    } else return { ok: false, error: `"${part}" is not an alert setting. Use an alarm (${ALARMS.slice(1).join(", ")}), LED Red, latch, flash or BL On.` };
  }
  return { ok: true, alarm, ledColor, ledLatch, ledFlash, backlight };
}

/** The text a cell holds when editing starts. */
export function cellText(col: ChannelCell, r: Conventional): string {
  switch (col) {
    case "tag":
      return r.tag;
    case "f":
      // A channel named before it has a frequency holds 0, which is no frequency: the cell is empty.
      if (!r.frequencyHz) return "";
      return (r.frequencyHz / 1e6).toFixed(5).replace(/0{1,2}$/, "");
    case "m":
      return MODES[r.mode] ?? "";
    case "sq":
      return squelchText(r);
    case "d":
      return r.delayEnabled ? String(r.delayTenths / 10) : "off";
    case "l":
      return listsText(r);
    case "fl":
      return flagsText(r);
    case "al":
      return alertText(r);
  }
}

/** What Delete writes to a cell, or null where a cell cannot be cleared (a channel always has a frequency and a mode). */
export function clearedText(col: ChannelCell): string | null {
  return col === "tag" || col === "l" || col === "fl" || col === "al" ? "" : col === "sq" ? "none" : col === "d" ? "off" : null;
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
  const entry =
    parseInt(hex, 16) === ANY_NAC ? { value: "search", label: "Search (any NAC, $F7E)" } : { value: `NAC ${hex}`, label: `NAC ${hex} (P25)` };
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
      case "l": {
        const p = parseLists(text, rec);
        if (!p.ok) return p;
        next.scanLists = p.lists;
        next.favorites = p.favorites;
        next.skywarn = p.skywarn;
        break;
      }
      case "fl": {
        const p = parseFlags(text, rec);
        if (!p.ok) return p;
        Object.assign(next, p.flags);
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
