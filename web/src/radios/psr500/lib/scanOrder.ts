// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The Scan order view of the Scanlist mapping tab: for one scan list, what the scanner goes through, in order, and
 * which objects it skips and why. DOM-free.
 *
 * The order is the objects' order in memory (the Object column of the table), which is also the order of the printed
 * sheet. Only reasons that follow from the settings are named: a lockout, a system that is locked out or has no
 * channels, a list switched off, and an object on no list. A system with no talkgroup at all is never tried (the
 * owner's test on a scanner, 2026-12-21); it is listed apart from the lists, because it has no place on one.
 */
import type { ScannerImage } from "@openpsr/core/psr500";
import { type Row, type Scope, inScope } from "./listing";

export type Why = "listOff" | "noList" | "lockout" | "systemLockout" | "systemNoChannels";

export const WHY_TEXT: Record<Why, string> = {
  listOff: "List switched off",
  noList: "On no scan list",
  lockout: "Locked out",
  systemLockout: "System locked out",
  systemNoChannels: "System has no channels",
};

export interface OrderLine {
  row: Row;
  /** why the scanner skips it, or null when it scans it */
  why: Why | null;
  /** 1, 2, 3... among the objects the scanner scans; null for a skipped one */
  position: number | null;
  /** a talkgroup's system (its head object), when it has one */
  system: number | null;
}

export interface Order {
  scope: Scope;
  lines: OrderLine[];
  scanned: number;
  skipped: number;
  /** a numbered list that is switched off, which skips everything on it */
  listOff: boolean;
}

/** The scopes the view offers, in the order of the list: numbered lists, then Favorites, Skywarn and "on no list". */
export const ORDER_SCOPES: readonly Scope[] = [...Array.from({ length: 20 }, (_, i) => String(i + 1)), "fav", "sky", "none"];

interface SystemInfo {
  lockout: boolean;
  channels: boolean;
}

function systemInfo(img: ScannerImage): Map<number, SystemInfo> {
  const out = new Map<number, SystemInfo>();
  for (const head of img.trunkSystems()) {
    const s = img.getTrunkSystem(head);
    out.set(head, { lockout: s.lockout, channels: s.frequenciesHz.some((f) => f > 0) });
  }
  return out;
}

/** What the scanner does with each object on one scope, in scanning order. `rows` is `listObjects(img)`. */
export function orderFor(img: ScannerImage, rows: readonly Row[], scope: Scope): Order {
  const g = img.getGeneral();
  const n = /^\d+$/.test(scope) ? Number(scope) : null;
  const listOff = n !== null && n >= 1 && n <= 20 && !g.scanListEnabled[n - 1];
  const systems = systemInfo(img);
  let position = 0;
  const lines: OrderLine[] = rows
    .filter((r) => inScope(r, scope))
    .map((row) => {
      const head = row.kind === "TGRP" ? img.getTalkgroup(row.index).systemIndex : null;
      const sys = head === null ? undefined : systems.get(head);
      const why: Why | null = listOff ? "listOff" : scope === "none" ? "noList" : row.lockout ? "lockout" : sys?.lockout ? "systemLockout" : sys && !sys.channels ? "systemNoChannels" : null;
      return { row, why, position: why ? null : ++position, system: sys ? head : null };
    });
  return { scope, lines, scanned: position, skipped: lines.length - position, listOff };
}

/** Scanned and skipped counts for every scope, for the list chooser. */
export function orderCounts(img: ScannerImage, rows: readonly Row[]): Record<Scope, { scanned: number; skipped: number }> {
  const out: Record<Scope, { scanned: number; skipped: number }> = {};
  for (const s of ORDER_SCOPES) {
    const o = orderFor(img, rows, s);
    out[s] = { scanned: o.scanned, skipped: o.skipped };
  }
  return out;
}

export type IdleWhy = "noChannels" | "lockedOut" | "noTalkgroups";

export const IDLE_TEXT: Record<IdleWhy, string> = {
  noChannels: "No control or voice channels",
  lockedOut: "Locked out",
  noTalkgroups: "No talkgroups",
};

export interface IdleSystem {
  head: number;
  tag: string;
  why: IdleWhy;
}

/** The systems the scanner never tries. A wildcard counts as a talkgroup, as on the Problems tab. */
export function idleSystems(img: ScannerImage): IdleSystem[] {
  const used = new Set(img.talkgroups().map((t) => img.getTalkgroup(t).systemIndex));
  const out: IdleSystem[] = [];
  for (const head of img.trunkSystems()) {
    const s = img.getTrunkSystem(head);
    const tag = s.tag.trim() || `System ${head}`;
    if (!s.frequenciesHz.some((f) => f > 0)) out.push({ head, tag, why: "noChannels" });
    else if (s.lockout) out.push({ head, tag, why: "lockedOut" });
    else if (!used.has(head)) out.push({ head, tag, why: "noTalkgroups" });
  }
  return out;
}

// ------------------------------------------------------------------- fixes

/** Takes the object's own lockout off. */
export function unlockObject(i: ScannerImage, row: Row): void {
  switch (row.kind) {
    case "CONV": {
      const c = i.getConventional(row.index);
      c.lockout = false;
      i.setConventional(row.index, c);
      return;
    }
    case "TGRP": {
      const t = i.getTalkgroup(row.index);
      t.lockout = false;
      i.setTalkgroup(row.index, t);
      return;
    }
    case "SRCH": {
      const s = i.getSearchObject(row.index);
      s.lockout = false;
      i.setSearchObject(row.index, s);
      return;
    }
    case "SWPR": {
      const w = i.getSweeper(row.index);
      w.lockout = false;
      i.setSweeper(row.index, w);
      return;
    }
  }
}

export function unlockSystem(i: ScannerImage, head: number): void {
  i.setTrunkSystem(head, { ...i.getTrunkSystem(head), lockout: false });
}

export function switchOnList(i: ScannerImage, list: number): void {
  const g = i.getGeneral();
  g.scanListEnabled[list - 1] = true;
  i.setGeneral(g);
}
