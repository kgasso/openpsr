// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The Go to box: finds an object by name, frequency or talkgroup ID and says which tab holds it.
 * Names match anywhere in the tag. A number is read as a frequency in MHz (channels, trunking system
 * channels and limit search ranges) and as a talkgroup ID (decimal, or as the system type shows it).
 */
import { SYSTEM_TYPES, type ScannerImage } from "@openpsr/core/psr500";
import { formatMHz } from "./format";
import { listObjects } from "./listing";

export type GoKind = "channel" | "system" | "talkgroup" | "search" | "sweeper";

export interface GoHit {
  kind: GoKind;
  /** object index (the head object for systems, searches and sweepers) */
  index: number;
  tab: "conventional" | "trunking" | "search" | "sweepers";
  /** a talkgroup's system, or undefined when it belongs to none */
  system?: number;
  label: string;
  detail: string;
}

/** A jump asked for: `n` changes with every request, so that asking again scrolls again. */
export interface GoTarget extends GoHit {
  n: number;
}

export interface GoResult {
  /** the best matches, at most `limit` */
  hits: GoHit[];
  /** how many matched in all */
  total: number;
}

interface Item extends GoHit {
  /** the tag, lower case */
  name: string;
  /** frequencies this object is on, in Hz */
  freqs: number[];
  range?: [number, number];
  /** a talkgroup's ID as typed text: the decimal number and how the system shows it */
  ids: string[];
}

/** 0 the whole text, 1 the start of it, 2 anywhere in it; null for no match. */
const rank = (text: string, q: string): number | null => (text === q ? 0 : text.startsWith(q) ? 1 : text.includes(q) ? 2 : null);

/** Everything that can be gone to, built once when the box opens. */
export function goItems(img: ScannerImage): Item[] {
  const systems = new Map(img.trunkSystems().map((h) => [h, img.getTrunkSystem(h)]));
  const talkgroupSystem = new Map(img.talkgroups().map((i) => [i, img.getTalkgroup(i).systemIndex]));
  const items: Item[] = [];
  for (const [head, sys] of systems) {
    const tag = sys.tag.trimEnd();
    const type = SYSTEM_TYPES[sys.systemType] ?? `Type ${sys.systemType}`;
    items.push({
      kind: "system",
      index: head,
      tab: "trunking",
      label: tag || `System ${head}`,
      detail: `Trunking system · ${type}`,
      name: tag.toLowerCase(),
      freqs: sys.frequenciesHz.filter((f) => f > 0),
      ids: [],
    });
  }
  for (const r of listObjects(img)) {
    const item: Item = { kind: "channel", index: r.index, tab: "conventional", label: r.tag || "(no name)", detail: "", name: r.tag.toLowerCase(), freqs: [], ids: [] };
    if (r.kind === "CONV") {
      item.detail = `Conventional · ${r.value} MHz`;
      item.freqs = [r.frequencyHz!];
    } else if (r.kind === "TGRP") {
      const system = talkgroupSystem.get(r.index);
      item.kind = "talkgroup";
      item.tab = "trunking";
      item.system = system !== undefined && systems.has(system) ? system : undefined;
      item.detail = `Talkgroup ${r.value} · ${item.system === undefined ? "no system" : r.comment}`;
      if (!r.wildcard) item.ids = [String(r.talkgroupId), ...(/\((.+)\)/.exec(r.value)?.slice(1) ?? [])];
    } else if (r.kind === "SRCH") {
      item.kind = "search";
      item.tab = "search";
      item.detail = r.value ? `Search · ${r.value} MHz` : `Search · ${r.comment}`;
      const s = img.getSearchObject(r.index);
      if (s.type === "limit") item.range = [s.lowHz, s.highHz];
    } else {
      item.kind = "sweeper";
      item.tab = "sweepers";
      item.detail = `Sweeper · ${r.comment}`;
    }
    items.push(item);
  }
  return items;
}

/** How well an item matches, lowest best, or null. */
function score(item: Item, q: string, hz: number | null, numeric: boolean): number | null {
  const found: number[] = [];
  const byName = rank(item.name, q);
  if (byName !== null) found.push(byName);
  for (const id of item.ids) {
    const r = rank(id.toLowerCase(), q);
    // the middle of an ID says little: "20" should not list 1204
    if (r !== null && r < 2) found.push(r);
  }
  if (numeric) {
    for (const f of item.freqs) {
      const text = formatMHz(f);
      if (hz !== null && f === hz) found.push(0);
      else if (q.includes(".") ? text.startsWith(q) : text.startsWith(`${q}.`)) found.push(1);
    }
    if (hz !== null && q.includes(".") && item.range && hz >= item.range[0] && hz <= item.range[1]) found.push(2);
  }
  return found.length ? Math.min(...found) : null;
}

export function findTargets(items: readonly Item[], query: string, limit = 50): GoResult {
  const q = query.trim().toLowerCase();
  if (!q) return { hits: [], total: 0 };
  const numeric = /^\d{1,4}(\.\d*)?$/.test(q);
  const hz = numeric ? Math.round(Number(q) * 1_000_000) : null;
  const matched: Array<{ item: Item; score: number; order: number }> = [];
  items.forEach((item, order) => {
    const s = score(item, q, hz, numeric);
    if (s !== null) matched.push({ item, score: s, order });
  });
  matched.sort((a, b) => a.score - b.score || a.order - b.order);
  return {
    total: matched.length,
    hits: matched.slice(0, limit).map(({ item: { kind, index, tab, system, label, detail } }) => ({ kind, index, tab, system, label, detail })),
  };
}
