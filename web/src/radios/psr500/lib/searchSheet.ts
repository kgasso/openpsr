// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the search and sweeper tables' spreadsheet editing does with the text typed into a cell: what a cell holds
 * when editing starts, what it suggests, and how the text becomes a change to the object. No DOM here, so it is
 * unit-testable. The tables themselves are in `shell/ui/kit.tsx`; the channels' counterpart is `sheet.ts` and the
 * talkgroups' is `tgSheet.ts`, whose scan list and alert cells these share.
 *
 * A limit search's range is one cell, typed low first: `160.215-161.565` (MHz). A service search's cell names the
 * service and the groups that are on: `Marine Radio: 1-12 16`. Changing the kind of search (limit or service) is
 * left to the dialog, as is changing a system's type; the service itself can be changed here, and, as in the
 * dialog, that turns every group back on.
 */
import {
  SEARCH_MODES,
  SERVICE_GROUPS,
  SERVICE_TYPES,
  SWEEPER_ALL_BANDS_GROUPS,
  SWEEPER_PUBLIC_SAFETY_GROUPS,
  SWEEPER_TYPES,
  type SearchCommon,
  type SearchObject,
  type ServiceSearch,
  type Sweeper,
  parseDelay,
} from "@openpsr/core/psr500";
import { formatMHz, parseMHz } from "./format";
import { alertText, listsTextFor, parseAlert, parseLists, suggestions, type Suggestion } from "./sheet";

export { matching, type Suggestion } from "./sheet";

/** The ids of the search table's columns that can be edited in place (`r` is the range or the service). */
export type SearchCell = "tag" | "r" | "m" | "d" | "fl" | "l" | "al";
export const SEARCH_CELLS: readonly SearchCell[] = ["tag", "r", "m", "d", "fl", "l", "al"];
export const isSearchCell = (col: string): col is SearchCell => (SEARCH_CELLS as readonly string[]).includes(col);

/** The same for the sweeper table (`t` is the search type, `g` the groups, `s` the Special setting). */
export type SweepCell = "tag" | "t" | "g" | "s" | "d" | "fl" | "l" | "al";
export const SWEEP_CELLS: readonly SweepCell[] = ["tag", "t", "g", "s", "d", "fl", "l", "al"];
export const isSweepCell = (col: string): col is SweepCell => (SWEEP_CELLS as readonly string[]).includes(col);

export type SearchResult = { ok: true; obj: SearchObject } | { ok: false; error: string };
export type SweepResult = { ok: true; obj: Sweeper } | { ok: false; error: string };

// ------------------------------------------------------------------------------------------------ flags

type FlagKey = "priority" | "lockout" | "attenuator" | "scanDown" | "zeromatic";

/**
 * The on/off settings a search or sweeper has, in the order a cell lists them. Zeromatic is on in a new search, so
 * the cell names it when it is off (`noZM`) and leaves an ordinary one blank.
 */
export const SEARCH_FLAG_WORDS: readonly { key: FlagKey; word: string; label: string; onByDefault?: true }[] = [
  { key: "priority", word: "Pri", label: "Priority" },
  { key: "lockout", word: "L/O", label: "Lockout" },
  { key: "attenuator", word: "Att", label: "Attenuator" },
  { key: "scanDown", word: "Down", label: "Scan down" },
  { key: "zeromatic", word: "noZM", label: "Zeromatic", onByDefault: true },
];

const SEARCH_FLAG_ALIASES: Record<string, [FlagKey, boolean]> = {
  pri: ["priority", true], priority: ["priority", true],
  "l/o": ["lockout", true], lo: ["lockout", true], lockout: ["lockout", true],
  att: ["attenuator", true], attenuator: ["attenuator", true],
  down: ["scanDown", true], scandown: ["scanDown", true],
  zm: ["zeromatic", true], zeromatic: ["zeromatic", true], nozm: ["zeromatic", false], nozeromatic: ["zeromatic", false],
};

type FlagFields = Pick<SearchCommon, FlagKey>;

/** The flags worth showing, as the words the cell uses. */
export function searchFlagList(r: FlagFields): { word: string; kind: "accent" | "warn" | "" }[] {
  const out: { word: string; kind: "accent" | "warn" | "" }[] = [];
  for (const f of SEARCH_FLAG_WORDS) {
    const on = f.onByDefault ? !r[f.key] : r[f.key];
    if (on) out.push({ word: f.word, kind: f.key === "priority" ? "accent" : f.key === "lockout" ? "warn" : "" });
  }
  return out;
}

export const searchFlagsText = (r: FlagFields): string => searchFlagList(r).map((f) => f.word).join(" ");

export type SearchFlagsResult = { ok: true; flags: Record<FlagKey, boolean> } | { ok: false; error: string };

/**
 * Reads typed flags: `Pri Att noZM`. Plain text sets them: anything not named is off, except Zeromatic, which stays
 * on unless `noZM` says otherwise. A sign on any entry makes it a change to what the object has now: `+pri`, `-att`.
 */
export function parseSearchFlags(text: string, base: FlagFields): SearchFlagsResult {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const change = parts.some((x) => /^[+-]/.test(x));
  const flags: Record<FlagKey, boolean> = change
    ? { priority: base.priority, lockout: base.lockout, attenuator: base.attenuator, scanDown: base.scanDown, zeromatic: base.zeromatic }
    : { priority: false, lockout: false, attenuator: false, scanDown: false, zeromatic: true };
  for (const part of parts) {
    const m = /^([+-])?(.+)$/.exec(part)!;
    const on = m[1] !== "-";
    const word = m[2]!.toLowerCase();
    const hit = SEARCH_FLAG_ALIASES[word] ?? SEARCH_FLAG_ALIASES[word.replace(/[-_]/g, "")];
    if (!hit) return { ok: false, error: `"${part}" is not a flag. Use Pri, L/O, Att, Down or noZM.` };
    flags[hit[0]] = on ? hit[1] : !hit[1];
  }
  return { ok: true, flags };
}

// ---------------------------------------------------------------------------------------------- groups

const pad = (n: number) => String(n);

/** The groups that are on, as text: `all`, `none`, or numbers from 1 with ranges (`1-5 8`). */
export function groupsText(on: readonly number[], count: number): string {
  const set = new Set(on.filter((n) => n < count));
  if (count === 0) return "";
  if (set.size === count) return "all";
  if (set.size === 0) return "none";
  const out: string[] = [];
  for (let n = 0; n < count; n++) {
    if (!set.has(n)) continue;
    let end = n;
    while (set.has(end + 1)) end++;
    out.push(end > n + 1 ? `${pad(n + 1)}-${pad(end + 1)}` : end === n + 1 ? `${pad(n + 1)} ${pad(end + 1)}` : pad(n + 1));
    n = end;
  }
  return out.join(" ");
}

export type GroupsResult = { ok: true; on: number[] } | { ok: false; error: string };

/**
 * Reads typed groups, numbered from 1 as the dialog lists them: `all`, `none`, `1-5 8`, or a change to what is on
 * now with `+7` and `-3`. Bits past the list a service has are left as they were, as the dialog does.
 */
export function parseGroups(text: string, count: number, base: readonly number[]): GroupsResult {
  if (count === 0) return { ok: false, error: "There is nothing to choose for this service." };
  const outside = base.filter((n) => n >= count);
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return { ok: false, error: "Type all, none or the group numbers, such as 1-5 8." };
  const change = parts.some((x) => /^[+-]\d/.test(x));
  const on = new Set<number>(change ? base.filter((n) => n < count) : []);
  for (const part of parts) {
    const m = /^([+-])?(?:(\d{1,2})(?:[-\u2013](\d{1,2}))?|(all|none))$/i.exec(part);
    if (!m && !/^-$/.test(part)) return { ok: false, error: `"${part}" is not a group. Use numbers 1 to ${count}, ranges like 1-5, all or none.` };
    if (!m) {
      on.clear();
      continue;
    }
    const add = m[1] !== "-";
    if (m[4]) {
      const all = m[4].toLowerCase() === "all";
      for (let n = 0; n < count; n++) (all === add ? on.add(n) : on.delete(n));
      continue;
    }
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    if (from < 1 || to > count) return { ok: false, error: `Groups run from 1 to ${count}.` };
    if (from > to) return { ok: false, error: `"${part}" runs backwards. Write it as ${to}-${from}.` };
    for (let n = from; n <= to; n++) (add ? on.add(n - 1) : on.delete(n - 1));
  }
  return { ok: true, on: [...on, ...outside].sort((a, b) => a - b) };
}

/** How many groups a service type lists (0 where there is nothing to choose). */
export const serviceGroupCount = (serviceType: number): number => SERVICE_GROUPS[serviceType]?.length ?? 0;

const ALL_BITS = Array.from({ length: 64 }, (_, i) => i);

// ------------------------------------------------------------------------------------- service and range

/** The words a service search cell shows and reads: the service, a colon, and the groups that are on. */
export function serviceText(serviceType: number, enabled: readonly number[]): string {
  const name = SERVICE_TYPES[serviceType] ?? `Service #${serviceType}`;
  const g = groupsText(enabled, serviceGroupCount(serviceType));
  return g ? `${name}: ${g}` : name;
}

export type ServiceRead = { ok: true; serviceType: number; enabled: number[] } | { ok: false; error: string };

/**
 * Reads `Marine Radio: 1-12 16`, or just `Marine Radio`. A service other than the current one turns every group
 * on, as in the dialog, unless the text lists groups. The same service without groups keeps what is on now.
 */
export function parseService(text: string, base: Pick<ServiceSearch, "serviceType" | "enabled">): ServiceRead {
  const colon = text.indexOf(":");
  const name = (colon < 0 ? text : text.slice(0, colon)).trim().toLowerCase();
  const spec = colon < 0 ? "" : text.slice(colon + 1);
  if (!name) return { ok: false, error: `Choose a service: ${SERVICE_TYPES.join(", ")}.` };
  const exact = SERVICE_TYPES.findIndex((s) => s.toLowerCase() === name);
  const starts = SERVICE_TYPES.flatMap((s, i) => (s.toLowerCase().startsWith(name) ? [i] : []));
  const type = exact >= 0 ? exact : starts.length === 1 ? starts[0]! : -1;
  if (type < 0) return { ok: false, error: `"${text.slice(0, colon < 0 ? undefined : colon).trim()}" is not a service. Use ${SERVICE_TYPES.join(", ")}.` };
  const same = type === base.serviceType;
  const current = same ? base.enabled : ALL_BITS;
  if (!spec.trim()) return { ok: true, serviceType: type, enabled: [...current] };
  const g = parseGroups(spec, serviceGroupCount(type), current);
  if (!g.ok) return g;
  return { ok: true, serviceType: type, enabled: g.on };
}

/** A limit search's range as one cell: `160.215-161.565`. */
export const rangeText = (lowHz: number, highHz: number): string => `${formatMHz(lowHz)}-${formatMHz(highHz)}`;

export type RangeRead = { ok: true; lowHz: number; highHz: number } | { ok: false; error: string };

/** Reads `160.215-161.565` (MHz, low first), also `160.215 to 161.565` and with an en dash. */
export function parseRange(text: string): RangeRead {
  const m = /^\s*([^-\u2013\s]+)\s*(?:-|\u2013|to)\s*([^-\u2013\s]+)\s*(?:mhz)?\s*$/i.exec(text);
  if (!m) return { ok: false, error: "Type the range in MHz, low first, such as 160.215-161.565." };
  const low = parseMHz(m[1]!);
  if (!low.ok) return { ok: false, error: `Low frequency: ${low.error}` };
  const high = parseMHz(m[2]!);
  if (!high.ok) return { ok: false, error: `High frequency: ${high.error}` };
  return { ok: true, lowHz: low.value, highHz: high.value };
}

// -------------------------------------------------------------------------------------------- the cells

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const sentence = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}`;

/** The delay both tables use: `off`, or seconds. */
function applyDelay(next: SearchCommon, text: string): string | null {
  if (/^(|off|none|-)$/i.test(text.trim())) {
    next.delayEnabled = false;
    return null;
  }
  const p = parseDelay(text);
  if (!p.ok) return `${sentence(p.error)}.`;
  next.delayEnabled = true;
  next.delayTenths = p.value;
  return null;
}

/** The cells search and sweepers share (name, delay, flags, scan lists, alert). Returns an error, or null. */
function applyCommon(next: SearchCommon, col: "tag" | "d" | "fl" | "l" | "al", text: string): string | null {
  switch (col) {
    case "tag": {
      const tag = text.trimEnd();
      if (tag.length > 16) return `A name holds 16 characters; this is ${tag.length}.`;
      next.tag = tag;
      return null;
    }
    case "d":
      return applyDelay(next, text);
    case "fl": {
      const p = parseSearchFlags(text, next);
      if (!p.ok) return p.error;
      Object.assign(next, p.flags);
      return null;
    }
    case "l": {
      const p = parseLists(text, next);
      if (!p.ok) return p.error;
      next.scanLists = p.lists;
      next.favorites = p.favorites;
      next.skywarn = p.skywarn;
      return null;
    }
    case "al": {
      const p = parseAlert(text);
      if (!p.ok) return p.error;
      next.alarm = p.alarm;
      next.ledColor = p.ledColor;
      next.ledLatch = p.ledLatch;
      next.ledFlash = p.ledFlash;
      next.backlight = p.backlight;
      return null;
    }
  }
}

/** The text a search cell holds when editing starts. */
export function searchCellText(col: SearchCell, o: SearchObject): string {
  switch (col) {
    case "tag":
      return o.tag;
    case "r":
      return o.type === "limit" ? rangeText(o.lowHz, o.highHz) : serviceText(o.serviceType, o.enabled);
    case "m":
      return SEARCH_MODES[o.mode] ?? `#${o.mode}`;
    case "d":
      return o.delayEnabled ? String(o.delayTenths / 10) : "off";
    case "fl":
      return searchFlagsText(o);
    case "l":
      return listsTextFor(o.scanLists, o.favorites, o.skywarn);
    case "al":
      return alertText(o);
  }
}

/** The text a sweeper cell holds when editing starts. */
export function sweepCellText(col: SweepCell, s: Sweeper): string {
  switch (col) {
    case "tag":
      return s.tag;
    case "t":
      return SWEEPER_TYPES[s.sweeperType] ?? `#${s.sweeperType}`;
    case "g":
      return groupsText(activeGroups(s).on, activeGroups(s).labels.length);
    case "s":
      return s.special ? "yes" : "no";
    case "d":
      return s.delayEnabled ? String(s.delayTenths / 10) : "off";
    case "fl":
      return searchFlagsText(s);
    case "l":
      return listsTextFor(s.scanLists, s.favorites, s.skywarn);
    case "al":
      return alertText(s);
  }
}

/** The groups the sweeper's current type uses; the other type's choices are kept but not shown. */
export function activeGroups(s: Sweeper): { on: number[]; labels: readonly string[] } {
  return s.sweeperType === 1 ? { on: s.publicSafety, labels: SWEEPER_PUBLIC_SAFETY_GROUPS } : { on: s.allBands, labels: SWEEPER_ALL_BANDS_GROUPS };
}

/** What Delete writes to a cell, or null where a cell cannot be cleared. */
export function searchClearedText(col: SearchCell): string | null {
  return col === "tag" || col === "l" || col === "fl" || col === "al" ? "" : col === "d" ? "off" : null;
}
export function sweepClearedText(col: SweepCell): string | null {
  return col === "tag" || col === "l" || col === "fl" || col === "al" ? "" : col === "d" ? "off" : col === "s" ? "no" : null;
}

/** The suggestions for a cell, or none where the text is free. */
export function searchSuggestions(col: SearchCell, o?: SearchObject): readonly Suggestion[] {
  switch (col) {
    case "m":
      return SEARCH_MODES.map((m) => ({ value: m, label: m }));
    case "d":
      return suggestions("d");
    case "r":
      return o?.type === "service" ? SERVICE_TYPES.map((s) => ({ value: s, label: s })) : [];
    default:
      return [];
  }
}
export function sweepSuggestions(col: SweepCell): readonly Suggestion[] {
  switch (col) {
    case "t":
      return SWEEPER_TYPES.map((t) => ({ value: t, label: t }));
    case "s":
      return [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
      ];
    case "d":
      return suggestions("d");
    default:
      return [];
  }
}

/**
 * `o` with the text applied to one cell, or why the text cannot be used. Whether the codec accepts the result is
 * for the caller to check against the image (it does when the change is saved).
 */
export function applySearchCell(o: SearchObject, col: SearchCell, text: string): SearchResult {
  try {
    const next = { ...o, scanLists: [...o.scanLists], ...(o.type === "service" ? { enabled: [...o.enabled] } : {}) } as SearchObject;
    switch (col) {
      case "r": {
        if (next.type === "limit") {
          const p = parseRange(text);
          if (!p.ok) return p;
          next.lowHz = p.lowHz;
          next.highHz = p.highHz;
        } else {
          const p = parseService(text, next);
          if (!p.ok) return p;
          next.serviceType = p.serviceType;
          next.enabled = p.enabled;
        }
        break;
      }
      case "m": {
        const t = text.trim().toLowerCase();
        const i = SEARCH_MODES.findIndex((m) => m.toLowerCase() === t);
        if (i < 0) return { ok: false, error: `Choose a mode: ${SEARCH_MODES.join(", ")}.` };
        next.mode = i;
        break;
      }
      default: {
        const err = applyCommon(next, col, text);
        if (err) return { ok: false, error: err };
      }
    }
    return { ok: true, obj: next };
  } catch (e) {
    return { ok: false, error: reason(e) };
  }
}

/** `s` with the text applied to one cell, or why the text cannot be used. */
export function applySweepCell(s: Sweeper, col: SweepCell, text: string): SweepResult {
  try {
    const next: Sweeper = { ...s, scanLists: [...s.scanLists], allBands: [...s.allBands], publicSafety: [...s.publicSafety] };
    switch (col) {
      case "t": {
        const t = text.trim().toLowerCase();
        const i = SWEEPER_TYPES.findIndex((x) => x.toLowerCase() === t);
        if (i < 0) return { ok: false, error: `Choose a type: ${SWEEPER_TYPES.join(", ")}.` };
        next.sweeperType = i;
        break;
      }
      case "g": {
        const a = activeGroups(next);
        const p = parseGroups(text, a.labels.length, a.on);
        if (!p.ok) return p;
        if (next.sweeperType === 1) next.publicSafety = p.on;
        else next.allBands = p.on;
        break;
      }
      case "s": {
        const t = text.trim().toLowerCase();
        if (/^(yes|y|true|on|1|special)$/.test(t)) next.special = true;
        else if (/^(no|n|false|off|0|-|)$/.test(t)) next.special = false;
        else return { ok: false, error: "Choose Yes or No." };
        break;
      }
      default: {
        const err = applyCommon(next, col, text);
        if (err) return { ok: false, error: err };
      }
    }
    return { ok: true, obj: next };
  } catch (e) {
    return { ok: false, error: reason(e) };
  }
}

/** Why the text cannot go in the cell, or null when it can. */
export function checkSearchCell(o: SearchObject, col: SearchCell, text: string): string | null {
  const r = applySearchCell(o, col, text);
  return r.ok ? null : r.error;
}
export function checkSweepCell(s: Sweeper, col: SweepCell, text: string): string | null {
  const r = applySweepCell(s, col, text);
  return r.ok ? null : r.error;
}
