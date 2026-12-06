// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The Scanlist Listing: every scannable object in one table, narrowed by scan list or by an object search, with
 * batch actions on the checked rows. The views and search options are described in
 * (docs/radios/psr500/memory-map.md, "Scanlist Listing and Object Search").
 */
import {
  CTCSS_TONES,
  DCS_CODES,
  MODES,
  SEARCH_MODES,
  SERVICE_TYPES,
  SWEEPER_TYPES,
  type Conventional,
  type ScannerImage,
  listsText,
} from "@openpsr/core/psr500";
import { formatMHz, hex, talkgroupIdText } from "./format";

export type Kind = "CONV" | "TGRP" | "SRCH" | "SWPR";
export const KINDS: readonly Kind[] = ["CONV", "TGRP", "SRCH", "SWPR"];
export const KIND_NAMES: Record<Kind, string> = { CONV: "Conventional", TGRP: "Talkgroup", SRCH: "Search", SWPR: "Sweeper" };

export interface Row {
  /** object index (head object for searches and sweepers) */
  index: number;
  kind: Kind;
  /** frequency, talkgroup ID or range, as text */
  value: string;
  sortValue: number;
  tag: string;
  /** squelch, system name or search type */
  comment: string;
  delayEnabled: boolean;
  delayTenths: number;
  priority: boolean;
  lockout: boolean;
  mode: string;
  scanLists: number[];
  favorites: boolean;
  skywarn: boolean;
  hits: number;
  frequencyHz?: number;
  talkgroupId?: number;
  wildcard?: boolean;
}

export function squelchText(c: Pick<Conventional, "squelchType" | "squelchValue">): string {
  const v = c.squelchValue;
  switch (c.squelchType) {
    case 0:
      return "CSQ";
    case 1:
      return v === 0 ? "CTCSS search" : `CTCSS ${CTCSS_TONES[v] ?? `#${v}`}`;
    case 2:
      return v === 0 ? "DCS search" : `DCS ${DCS_CODES[v] ?? `#${v}`}`;
    case 3:
      return `NAC ${hex(v, 3)}`;
    case 4:
      return "All mode search";
    default:
      return `Squelch type ${c.squelchType}`;
  }
}

/** Every scannable object, in object index order. */
export function listObjects(img: ScannerImage): Row[] {
  const rows: Row[] = [];
  const base = (index: number, kind: Kind, o: { tag: string; delayEnabled: boolean; delayTenths: number; priority: boolean; lockout: boolean; scanLists: number[]; favorites: boolean; skywarn: boolean }) => ({
    index,
    kind,
    tag: o.tag.trimEnd(),
    delayEnabled: o.delayEnabled,
    delayTenths: o.delayTenths,
    priority: o.priority,
    lockout: o.lockout,
    scanLists: [...o.scanLists],
    favorites: o.favorites,
    skywarn: o.skywarn,
    hits: img.hitCount(index),
  });
  for (const [n, c] of img.conventionalObjects()) {
    rows.push({ ...base(n, "CONV", c), value: formatMHz(c.frequencyHz), sortValue: c.frequencyHz, frequencyHz: c.frequencyHz, comment: squelchText(c), mode: MODES[c.mode] ?? `#${c.mode}` });
  }
  const systems = new Map(img.trunkSystems().map((h) => [h, img.getTrunkSystem(h)]));
  for (const n of img.talkgroups()) {
    const t = img.getTalkgroup(n);
    const sys = systems.get(t.systemIndex);
    rows.push({
      ...base(n, "TGRP", t),
      value: talkgroupIdText(sys?.systemType ?? 0, t.talkgroupId, t.wildcard),
      sortValue: t.wildcard ? -1 : t.talkgroupId,
      talkgroupId: t.talkgroupId,
      wildcard: t.wildcard,
      comment: sys ? sys.tag.trimEnd() || `System ${t.systemIndex}` : "(no system)",
      mode: "",
    });
  }
  for (const n of img.searchObjects()) {
    const s = img.getSearchObject(n);
    rows.push({
      ...base(n, "SRCH", s),
      value: s.type === "limit" ? `${formatMHz(s.lowHz)} – ${formatMHz(s.highHz)}` : "",
      sortValue: s.type === "limit" ? s.lowHz : 0,
      comment: s.type === "limit" ? "Limit search" : (SERVICE_TYPES[s.serviceType] ?? `Service ${s.serviceType}`),
      mode: SEARCH_MODES[s.mode] ?? `#${s.mode}`,
    });
  }
  for (const n of img.sweepers()) {
    const w = img.getSweeper(n);
    rows.push({ ...base(n, "SWPR", w), value: "", sortValue: 0, comment: SWEEPER_TYPES[w.sweeperType] ?? `Type ${w.sweeperType}`, mode: "" });
  }
  return rows.sort((a, b) => a.index - b.index);
}

// ------------------------------------------------------------------- views

/** "all", a scan list number "1".."20", "fav", "sky" or "none" (on no list at all, Favorites and Skywarn included). */
export type Scope = string;

export function inScope(r: Row, scope: Scope): boolean {
  if (scope === "all") return true;
  if (scope === "fav") return r.favorites;
  if (scope === "sky") return r.skywarn;
  if (scope === "none") return r.scanLists.length === 0 && !r.favorites && !r.skywarn;
  return r.scanLists.includes(Number(scope));
}

export const countKinds = (rows: readonly Row[]): Record<Kind, number> =>
  rows.reduce((n, r) => ((n[r.kind] += 1), n), { CONV: 0, TGRP: 0, SRCH: 0, SWPR: 0 } as Record<Kind, number>);

// ------------------------------------------------------------------ search

export type TextMatch = "contains" | "notContains" | "matches" | "notMatches" | "begins" | "ends";
export const TEXT_MATCHES: ReadonlyArray<{ value: TextMatch; label: string }> = [
  { value: "contains", label: "Contains" },
  { value: "notContains", label: "Does not contain" },
  { value: "matches", label: "Matches" },
  { value: "notMatches", label: "Does not match" },
  { value: "begins", label: "Begins with" },
  { value: "ends", label: "Ends with" },
];

export interface Range {
  lo: number;
  hi: number;
}

export interface Criteria {
  lockout: "all" | "locked" | "active";
  kinds: ReadonlySet<Kind>;
  /** Hz; only conventional channels can satisfy it */
  freq?: Range;
  /** raw talkgroup IDs across all systems; only talkgroups can satisfy it */
  tg?: Range;
  text?: { match: TextMatch; value: string; caseSensitive: boolean };
}

export const everything = (): Criteria => ({ lockout: "all", kinds: new Set(KINDS) });

function textMatches(tag: string, t: NonNullable<Criteria["text"]>): boolean {
  const fold = (s: string) => (t.caseSensitive ? s : s.toLowerCase());
  const a = fold(tag.trimEnd());
  const b = fold(t.value);
  switch (t.match) {
    case "contains":
      return a.includes(b);
    case "notContains":
      return !a.includes(b);
    case "matches":
      return a === b;
    case "notMatches":
      return a !== b;
    case "begins":
      return a.startsWith(b);
    case "ends":
      return a.endsWith(b);
  }
}

const within = (v: number, r: Range) => v >= r.lo && v <= r.hi;

/**
 * Whether a row satisfies the search. A frequency range limits the result to conventional channels in it, and a
 * talkgroup range to talkgroups in it; with both, a row satisfying either is kept.
 */
export function matches(r: Row, c: Criteria): boolean {
  if (!c.kinds.has(r.kind)) return false;
  if (c.lockout === "locked" && !r.lockout) return false;
  if (c.lockout === "active" && r.lockout) return false;
  if (c.freq || c.tg) {
    const byFreq = !!c.freq && r.kind === "CONV" && within(r.frequencyHz!, c.freq);
    const byId = !!c.tg && r.kind === "TGRP" && !r.wildcard && within(r.talkgroupId!, c.tg);
    if (!byFreq && !byId) return false;
  }
  return !c.text || textMatches(r.tag, c.text);
}

// ----------------------------------------------------------------- actions

export interface BatchChange {
  lists?: { how: "add" | "remove" | "set"; scanLists: number[]; favorites: boolean; skywarn: boolean };
  alarm?: number;
  backlight?: number;
  ledColor?: number;
  ledLatch?: boolean;
  ledFlash?: boolean;
}

interface Member {
  scanLists: number[];
  favorites: boolean;
  skywarn: boolean;
}

/** The membership after a batch list change. */
export function newMembership(o: Member, l: NonNullable<BatchChange["lists"]>): Member {
  if (l.how === "set") return { scanLists: [...l.scanLists].sort((a, b) => a - b), favorites: l.favorites, skywarn: l.skywarn };
  if (l.how === "add") {
    return { scanLists: [...new Set([...o.scanLists, ...l.scanLists])].sort((a, b) => a - b), favorites: o.favorites || l.favorites, skywarn: o.skywarn || l.skywarn };
  }
  return { scanLists: o.scanLists.filter((n) => !l.scanLists.includes(n)), favorites: o.favorites && !l.favorites, skywarn: o.skywarn && !l.skywarn };
}

/** Reads, changes and writes back one object of any kind. */
function update(img: ScannerImage, r: Pick<Row, "index" | "kind">, fn: <T extends Member & { alarm: number; backlight: number; ledColor: number; ledLatch: boolean; ledFlash: boolean }>(o: T) => T): void {
  switch (r.kind) {
    case "CONV":
      return img.setConventional(r.index, fn(img.getConventional(r.index)));
    case "TGRP":
      return img.setTalkgroup(r.index, fn(img.getTalkgroup(r.index)));
    case "SRCH":
      return img.setSearchObject(r.index, fn(img.getSearchObject(r.index)));
    case "SWPR":
      return img.setSweeper(r.index, fn(img.getSweeper(r.index)));
  }
}

export function applyBatch(img: ScannerImage, rows: ReadonlyArray<Pick<Row, "index" | "kind">>, c: BatchChange): void {
  for (const r of rows) {
    update(img, r, (o) => ({
      ...o,
      ...(c.lists ? newMembership(o, c.lists) : {}),
      ...(c.alarm !== undefined ? { alarm: c.alarm } : {}),
      ...(c.backlight !== undefined ? { backlight: c.backlight } : {}),
      ...(c.ledColor !== undefined ? { ledColor: c.ledColor } : {}),
      ...(c.ledLatch !== undefined ? { ledLatch: c.ledLatch } : {}),
      ...(c.ledFlash !== undefined ? { ledFlash: c.ledFlash } : {}),
    }));
  }
}

// ----------------------------------------------------------- whole scan lists

export type ListAction = "copy" | "move" | "swap";
export const LIST_ACTIONS: ReadonlyArray<{ value: ListAction; label: string; hint: string }> = [
  { value: "copy", label: "Copy", hint: "Everything on the first list is also put on the second; the first is unchanged." },
  { value: "move", label: "Move", hint: "Everything on the first list is taken off it and put on the second." },
  { value: "swap", label: "Swap", hint: "Everything on the first list goes to the second, and everything on the second to the first." },
];

/** The scan lists (1-20) an object is on after a whole-list action between lists `a` and `b`. */
export function listsAfter(lists: readonly number[], action: ListAction, a: number, b: number): number[] {
  const has = (n: number) => lists.includes(n);
  const set = new Set(lists);
  if (action === "copy") {
    if (has(a)) set.add(b);
  } else if (action === "move") {
    if (has(a)) (set.delete(a), set.add(b));
  } else {
    set.delete(a);
    set.delete(b);
    if (has(b)) set.add(a);
    if (has(a)) set.add(b);
  }
  return [...set].sort((x, y) => x - y);
}

/**
 * Copies, moves or swaps whole scan lists across every scannable object (channels, talkgroups, searches
 * and sweepers). With `names`, a copy also copies the list's name and a swap swaps the two names. Returns the
 * number of objects whose lists changed. Favorites, Skywarn and whether a list is enabled are not touched.
 */
export function applyListAction(img: ScannerImage, action: ListAction, a: number, b: number, names = false): number {
  if (a === b) throw new Error("Choose two different lists.");
  let changed = 0;
  for (const r of listObjects(img)) {
    const next = listsAfter(r.scanLists, action, a, b);
    if (next.join() === r.scanLists.join()) continue;
    update(img, r, (o) => ({ ...o, scanLists: next }));
    changed++;
  }
  if (names && action !== "move") {
    const g = img.getGeneral();
    const scanListNames = [...g.scanListNames];
    const [na, nb] = [scanListNames[a - 1]!, scanListNames[b - 1]!];
    if (action === "copy") scanListNames[b - 1] = na;
    else (scanListNames[a - 1] = nb, (scanListNames[b - 1] = na));
    if (scanListNames.join("\u0000") !== g.scanListNames.join("\u0000")) img.setGeneral({ ...g, scanListNames });
  }
  return changed;
}

/** Takes the objects off scan list `from` and puts them on list `to`. */
export function moveRowsToList(img: ScannerImage, rows: ReadonlyArray<Pick<Row, "index" | "kind">>, from: number, to: number): void {
  applyBatch(img, rows, { lists: { how: "remove", scanLists: [from], favorites: false, skywarn: false } });
  applyBatch(img, rows, { lists: { how: "add", scanLists: [to], favorites: false, skywarn: false } });
}

/** "Remove from this scan list": the change for the list, Favorites or Skywarn being viewed. */
export function removalFor(scope: Scope): BatchChange["lists"] | null {
  if (scope === "fav") return { how: "remove", scanLists: [], favorites: true, skywarn: false };
  if (scope === "sky") return { how: "remove", scanLists: [], favorites: false, skywarn: true };
  const n = Number(scope);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? { how: "remove", scanLists: [n], favorites: false, skywarn: false } : null;
}

export function deleteRows(img: ScannerImage, rows: ReadonlyArray<Pick<Row, "index" | "kind">>): void {
  for (const r of rows) {
    if (r.kind === "CONV") img.deleteConventional(r.index);
    else if (r.kind === "TGRP") img.deleteTalkgroup(r.index);
    else if (r.kind === "SRCH") img.deleteSearchObject(r.index);
    else img.deleteSweeper(r.index);
  }
}

/** The rows as a table for the clipboard, with the listing columns. */
export function listingTable(rows: readonly Row[]): string[][] {
  const yn = (b: boolean) => (b ? "Yes" : "No");
  return [
    ["ID", "Type", "Frequency/ID", "Alpha Tag", "Comments", "Delay Time", "Priority", "Lock-Out", "Mode", "Scan Lists", "Hit Count"],
    ...rows.map((r) => [
      String(r.index).padStart(4, "0"),
      r.kind,
      r.value,
      r.tag,
      r.comment,
      r.delayEnabled ? (r.delayTenths / 10).toFixed(1) : "off",
      yn(r.priority),
      yn(r.lockout),
      r.mode,
      listsText(r),
      String(r.hits),
    ]),
  ];
}
