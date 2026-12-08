// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What differs between two images, in the user's terms: settings that changed, objects that were added,
 * removed, moved or changed, hit counts, lockouts. Used by the Write dialog to show what a write will change
 * before it is confirmed. DOM-free. Anything the app does not interpret is not described here, so the
 * byte count of the write can be larger than what is listed.
 */
import { MODES, SEARCH_MODES, SERVICE_TYPES, SWEEPER_TYPES, ScannerImage } from "@openpsr/core/psr500";
import { formatMHz } from "../../../shell/lib/numbers";
import { talkgroupIdText } from "./format";

export interface ChangeGroup {
  title: string;
  added: string[];
  removed: string[];
  /** the same object under another number */
  moved: string[];
  /** one line per object or setting, naming what changed and from what to what */
  changed: string[];
}

export interface Changes {
  groups: ChangeGroup[];
  /** objects whose hit counts differ */
  hitCounts: number;
  /** parts that could not be compared, and why */
  notes: string[];
}

type Json = unknown;

const isPrimitive = (v: Json) => v === null || typeof v !== "object";
const words = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

/** The values at the ends of a nested settings object, by path. Arrays of plain values stay whole. */
function leaves(value: Json, path: string[], out: Map<string, { path: string[]; value: Json }>): void {
  const plainArray = Array.isArray(value) && value.every(isPrimitive);
  if (isPrimitive(value) || plainArray) {
    out.set(path.join("\u0000"), { path, value });
    return;
  }
  if (Array.isArray(value)) value.forEach((v, i) => leaves(v, [...path, String(i)], out));
  else for (const [k, v] of Object.entries(value as Record<string, Json>)) leaves(v, [...path, k], out);
}

type Show = (key: string, value: Json) => string;

const plainShow: Show = (key, value) => {
  if (value === undefined || value === null) return "none";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return /Hz$/.test(key) ? formatMHz(value) : String(value);
  if (typeof value === "string") return `"${value.replace(/\s+$/, "")}"`;
  if (Array.isArray(value)) return value.length ? value.join(", ") : "none";
  return JSON.stringify(value);
};

// SAME entries are numbered from 1 on screen; the other numbered things here from 0
const label = (path: string[]) => path.map((p, i) => (/^\d+$/.test(p) ? `#${path[i - 1] === "sameEntries" ? Number(p) + 1 : p}` : words(p.replace(/Hz$/, "")))).join(" ");

/** Lists that say what something belongs to, shown whole. Other lists have fixed places, and only those that differ are shown. */
const MEMBERSHIP = new Set(["scanLists", "enabled", "allBands", "publicSafety"]);
const PLACES: Record<string, (i: number) => string> = {
  welcome: (i) => `Welcome line ${i + 1}`,
  scanListNames: (i) => `Scan list ${i + 1} name`,
  scanListEnabled: (i) => `Scan list ${i + 1} enabled`,
  quickText: (i) => `Quick Text ${(i + 1) % 10}`,
  frequenciesHz: (i) => `LCN ${i + 1}`,
  fleetCustom: (i) => `Fleet block B${i}`,
};

/** "Mode: FM → NFM; Lock-out: No → Yes", at most `limit` fields. */
export function fieldChanges(before: Json, after: Json, show: Show = plainShow, limit = 6): string[] {
  const a = new Map<string, { path: string[]; value: Json }>();
  const b = new Map<string, { path: string[]; value: Json }>();
  leaves(before, [], a);
  leaves(after, [], b);
  const out: string[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key);
    const y = b.get(key);
    if (JSON.stringify(x?.value) === JSON.stringify(y?.value)) continue;
    const path = (y ?? x)!.path;
    const name = path[path.length - 1] ?? "";
    const was = x?.value;
    const now = y?.value;
    if (path.length === 1 && !MEMBERSHIP.has(name) && Array.isArray(was) && Array.isArray(now) && was.length === now.length) {
      const place = PLACES[name] ?? ((i: number) => `${label(path)} #${i + 1}`);
      const text = (v: Json) => (name === "frequenciesHz" && v === 0 ? "none" : show(name, v));
      now.forEach((v, i) => {
        if (v !== was[i]) out.push(`${place(i)}: ${text(was[i])} → ${text(v)}`);
      });
      continue;
    }
    out.push(`${label(path)}: ${show(name, was)} → ${show(name, now)}`);
  }
  return out.length > limit ? [...out.slice(0, limit), `and ${out.length - limit} more`] : out;
}

/** The same object before and after, by its numbers. */
type Pair = [was: number, now: number];

/**
 * Compares two keyed sets of things the app can decode. An object found unaltered under another number
 * has moved. A freed object index is reused by the next add, so when `same` says the thing at an index is
 * no longer the one that was there, it is reported as removed and added instead of changed. `pairs` are
 * the objects that are in both, for comparing what is not part of the decoded object.
 */
function compareObjects<T>(
  title: string,
  before: ReadonlyMap<number, T>,
  after: ReadonlyMap<number, T>,
  name: (o: T) => string,
  show: Show = plainShow,
  same: (was: T, now: T) => boolean = () => true,
): { group: ChangeGroup; pairs: Pair[] } {
  const g: ChangeGroup = { title, added: [], removed: [], moved: [], changed: [] };
  const pairs: Pair[] = [];
  const old = new Map(before);
  const fresh = new Map(after);
  for (const [i, o] of before) {
    if (after.has(i) && JSON.stringify(after.get(i)) === JSON.stringify(o)) {
      pairs.push([i, i]);
      old.delete(i);
      fresh.delete(i);
    }
  }
  const byContent = new Map<string, number[]>();
  for (const [i, o] of old) byContent.set(JSON.stringify(o), [...(byContent.get(JSON.stringify(o)) ?? []), i]);
  for (const [i, o] of [...fresh]) {
    const from = byContent.get(JSON.stringify(o))?.shift();
    if (from === undefined) continue;
    g.moved.push(`${name(o)}: object ${from} → ${i}`);
    pairs.push([from, i]);
    old.delete(from);
    fresh.delete(i);
  }
  for (const [i, o] of fresh) {
    const was = old.get(i);
    if (!was) g.added.push(name(o));
    else if (!same(was, o)) {
      g.removed.push(name(was));
      g.added.push(name(o));
    } else {
      pairs.push([i, i]);
      const f = fieldChanges(was, o, show);
      if (f.length) g.changed.push(`${name(o)}: ${f.join("; ")}`);
    }
  }
  for (const [i, o] of old) if (!fresh.has(i)) g.removed.push(name(o));
  return { group: g, pairs };
}

const empty = (g: ChangeGroup) => !g.added.length && !g.removed.length && !g.moved.length && !g.changed.length;

function guarded<T>(notes: string[], what: string, f: () => T, fallback: T): T {
  try {
    return f();
  } catch (e) {
    notes.push(`${what} could not be compared (${(e as Error).message}).`);
    return fallback;
  }
}

/** Describes what writing `after` over `before` changes. Neither image is modified. */
export function describeChanges(before: Uint8Array, after: Uint8Array): Changes {
  const notes: string[] = [];
  const groups: ChangeGroup[] = [];
  let x: ScannerImage;
  let y: ScannerImage;
  try {
    x = new ScannerImage(before);
    y = new ScannerImage(after);
  } catch (e) {
    return { groups, hitCounts: 0, notes: [`The two memories could not be compared in detail (${(e as Error).message}).`] };
  }
  const modeShow: Show = (key, v) => (key === "mode" && typeof v === "number" ? (MODES[v] ?? String(v)) : plainShow(key, v));
  const searchShow: Show = (key, v) => {
    if (key === "mode" && typeof v === "number") return SEARCH_MODES[v] ?? String(v);
    if (key === "serviceType" && typeof v === "number") return SERVICE_TYPES[v] ?? String(v);
    return plainShow(key, v);
  };
  const sweeperShow: Show = (key, v) => (key === "sweeperType" && typeof v === "number" ? (SWEEPER_TYPES[v] ?? String(v)) : plainShow(key, v));

  // settings: General, then Weather/Advanced
  const settings: ChangeGroup = { title: "Settings", added: [], removed: [], moved: [], changed: [] };
  guarded(notes, "The General settings", () => settings.changed.push(...fieldChanges(x.getGeneral(), y.getGeneral(), plainShow, 60).map((s) => `General: ${s}`)), undefined);
  guarded(notes, "The Weather/Advanced settings", () => settings.changed.push(...fieldChanges(x.getAdvanced(), y.getAdvanced(), plainShow, 60).map((s) => `Weather/Advanced: ${s}`)), undefined);
  if (!empty(settings)) groups.push(settings);

  const heard: Pair[] = []; // objects in both images, whose hit counts are compared
  const keep = (found: { group: ChangeGroup; pairs: Pair[] } | null, counted = true) => {
    if (!found) return;
    if (counted) heard.push(...found.pairs);
    if (!empty(found.group)) groups.push(found.group);
  };

  const conventional = (img: ScannerImage) => new Map(img.conventionalObjects());
  const channelName = (c: { frequencyHz: number; tag: string }) => `${formatMHz(c.frequencyHz)} ${c.tag.trimEnd()}`.trimEnd();
  // a channel that kept its frequency or its name is the same channel edited
  const sameChannel = (a: { frequencyHz: number; tag: string }, b: { frequencyHz: number; tag: string }) => a.frequencyHz === b.frequencyHz || a.tag === b.tag;
  keep(guarded(notes, "The channels", () => compareObjects("Channels", conventional(x), conventional(y), channelName, modeShow, sameChannel), null));

  const systemsOf = (img: ScannerImage) => new Map(img.trunkSystems().map((h) => [h, img.getTrunkSystem(h)] as const));
  const sysBefore = guarded(notes, "The trunking systems", () => systemsOf(x), new Map());
  const sysAfter = guarded(notes, "The trunking systems", () => systemsOf(y), new Map());
  const systemName = (map: ReadonlyMap<number, { tag: string }>, head: number) => map.get(head)?.tag.trimEnd() || `system ${head}`;
  keep(compareObjects("Trunking systems", sysBefore, sysAfter, (s) => s.tag.trimEnd() || "(no name)"), false); // a system has no hit count

  const talkgroupsOf = (img: ScannerImage) => new Map(img.talkgroups().map((n) => [n, img.getTalkgroup(n)] as const));
  const tgBefore = guarded(notes, "The talkgroups", () => talkgroupsOf(x), new Map());
  const tgAfter = guarded(notes, "The talkgroups", () => talkgroupsOf(y), new Map());
  const tgName = (t: { tag: string; talkgroupId: number; wildcard: boolean; systemIndex: number }) => {
    const sys = sysAfter.get(t.systemIndex) ?? sysBefore.get(t.systemIndex);
    return `${talkgroupIdText(sys?.systemType ?? 0, t.talkgroupId, t.wildcard)} ${t.tag.trimEnd()} (${systemName(sysAfter.has(t.systemIndex) ? sysAfter : sysBefore, t.systemIndex)})`;
  };
  // the same talkgroup keeps its ID in its system, or its name
  type Tg = { tag: string; talkgroupId: number; wildcard: boolean; systemIndex: number };
  const sameTalkgroup = (a: Tg, b: Tg) => (a.talkgroupId === b.talkgroupId && a.wildcard === b.wildcard && a.systemIndex === b.systemIndex) || a.tag === b.tag;
  keep(compareObjects("Talkgroups", tgBefore, tgAfter, tgName, plainShow, sameTalkgroup));

  const searchOf = (img: ScannerImage) => new Map(img.searchObjects().map((n) => [n, img.getSearchObject(n)] as const));
  keep(guarded(notes, "The search objects", () => compareObjects("Search objects", searchOf(x), searchOf(y), (s) => s.tag.trimEnd() || "(no name)", searchShow), null));

  const sweepersOf = (img: ScannerImage) => new Map(img.sweepers().map((n) => [n, img.getSweeper(n)] as const));
  keep(guarded(notes, "The sweepers", () => compareObjects("Sweepers", sweepersOf(x), sweepersOf(y), (s) => s.tag.trimEnd() || "(no name)", sweeperShow), null));

  guarded(
    notes,
    "The lockout list",
    () => {
      const a = new Set(x.getLockouts());
      const b = new Set(y.getLockouts());
      const g: ChangeGroup = {
        title: "Lockout list",
        added: [...b].filter((hz) => !a.has(hz)).map(formatMHz),
        removed: [...a].filter((hz) => !b.has(hz)).map(formatMHz),
        moved: [],
        changed: [],
      };
      if (!empty(g)) groups.push(g);
    },
    undefined,
  );

  const hitCounts = guarded(notes, "The hit counts", () => heard.filter(([was, now]) => x.hitCount(was) !== y.hitCount(now)).length, 0);
  return { groups, hitCounts, notes };
}

/** One line for a header: "3 channels changed, 1 talkgroup added ...". */
export function summaryLine(c: Changes): string {
  const parts: string[] = [];
  const count = (n: number, noun: string, verb: string) => n && parts.push(`${n} ${noun}${n === 1 ? "" : "s"} ${verb}`);
  for (const g of c.groups) {
    if (g.title === "Settings") {
      count(g.changed.length, "setting", "changed");
      continue;
    }
    const noun = { Channels: "channel", "Trunking systems": "trunking system", Talkgroups: "talkgroup", "Search objects": "search object", Sweepers: "sweeper", "Lockout list": "lockout" }[g.title] ?? g.title;
    count(g.added.length, noun, "added");
    count(g.removed.length, noun, "removed");
    count(g.moved.length, noun, "moved");
    count(g.changed.length, noun, "changed");
  }
  count(c.hitCounts, "hit count", "changed");
  return parts.length ? parts.join(", ") : "No settings or objects differ (only bytes the app does not interpret)";
}
