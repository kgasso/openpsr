// SPDX-License-Identifier: GPL-3.0-or-later
/** Image checks shown on the Problems tab. Pure: bytes in, list out. */
import {
  NO_SYSTEM,
  ScannerImage,
  SERVICE_GROUPS,
  decodeSearchObject,
  decodeSweeper,
  decodeTalkgroup,
  decodeTrunkSystem,
  generalChecksumOk,
  imageFaults,
  listSearchObjects,
  listSweepers,
  listTalkgroups,
  listTrunkSystems,
  validateImage,
} from "@openpsr/core/psr500";
import type { Fix } from "./fixes";

export type TabId = "general" | "scanlists" | "weather" | "advanced" | "conventional" | "trunking" | "search" | "sweepers" | "listing" | "problems";
export type Severity = "error" | "warning" | "info";

export interface Problem {
  severity: Severity;
  area: TabId;
  message: string;
}

/** A problem with the one-click fixes the Problems tab can offer beside it (the shared test vectors compare `Problem`s only). */
/** Where the Scan order view can show the problem: one scope (a list number, "fav", "sky" or "none"), with the systems in view when `systems` is set. */
export interface ScanOrderLink {
  scope: string;
  systems?: boolean;
}

export interface FixableProblem extends Problem {
  fixes?: Fix[];
  order?: ScanOrderLink;
}

/** Up to this many talkgroups with no system get a line each; more are summed up in one. */
const IDLE_LISTED = 3;

/** The checks, without fixes: what both implementations agree on. */
export function findProblems(bytes: Uint8Array): Problem[] {
  return findFixableProblems(bytes).map(({ severity, area, message }) => ({ severity, area, message }));
}

export function findFixableProblems(bytes: Uint8Array): FixableProblem[] {
  const out: FixableProblem[] = [];
  const add = (severity: Severity, area: TabId, message: string, fixes?: Fix[], order?: ScanOrderLink) => out.push({ severity, area, message, ...(fixes ? { fixes } : {}), ...(order ? { order } : {}) });

  // Errors are the library's faults, the ones that stop a write; the rest here are advice.
  for (const f of imageFaults(bytes)) add("error", f.area, f.message);
  if (validateImage(bytes).length) return out;

  if (!generalChecksumOk(bytes)) {
    add("warning", "general", "The general settings checksum does not match. It is repaired automatically on the first edit to those settings.");
  }

  const img = new ScannerImage(bytes);

  const g = img.getGeneral();
  if (g.defaultScanList >= 1 && g.defaultScanList <= 20 && !g.scanListEnabled[g.defaultScanList - 1]) {
    add("warning", "scanlists", `The default scan list (${g.defaultScanList}) is not enabled.`, [{ label: `Switch on list ${g.defaultScanList}`, action: { kind: "enableList", list: g.defaultScanList } }], { scope: String(g.defaultScanList) });
  }

  for (const [n, rec] of img.conventionalObjects()) {
    if (rec.frequencyHz === 0) add("warning", "conventional", `Channel ${n} has no frequency.`, [{ label: "Delete channel", secondary: true, action: { kind: "deleteChannel", index: n } }]);
    else if (rec.tag.trim() === "") add("info", "conventional", `Channel ${n} (${(rec.frequencyHz / 1e6).toFixed(4)} MHz) has no name.`, [{ label: "Name it", choice: "text", action: { kind: "nameChannel", index: n } }]);
  }

  /** Runs `check` on an object that decodes; one that does not is already reported as an error. */
  const readable = <T>(decode: () => T, check: (o: T) => void) => {
    let o: T;
    try {
      o = decode();
    } catch {
      return;
    }
    check(o);
  };
  /** Systems that could be scanned (a channel list, not locked out); the ones holding no talkgroup at all are reported below. */
  const scannable: { head: number; tag: string }[] = [];
  for (const h of listTrunkSystems(bytes)) {
    readable(() => decodeTrunkSystem(bytes, h), (s) => {
      if (!s.frequenciesHz.some((f) => f > 0)) add("warning", "trunking", `System "${s.tag}" has no control or voice channels (LCN list is empty).`);
      else if (!s.lockout) scannable.push({ head: h, tag: s.tag });
    });
  }
  const heads = new Set(listTrunkSystems(bytes));
  const withTalkgroup = new Set<number>();
  const unassigned: { index: number; tag: string }[] = [];
  for (const t of listTalkgroups(bytes)) {
    readable(() => decodeTalkgroup(bytes, t), (tg) => {
      withTalkgroup.add(tg.systemIndex);
      if (tg.systemIndex === NO_SYSTEM) unassigned.push({ index: t, tag: tg.tag });
      if (heads.has(tg.systemIndex) && tg.scanLists.length === 0 && !tg.favorites && !tg.skywarn) add("info", "trunking", `Talkgroup "${tg.tag}" is in no scan list, so it will not be scanned.`, [{ label: "Add to list", choice: "list", action: { kind: "addToList", index: t } }], { scope: "none" });
    });
  }
  // The scanner follows the talkgroups on the scan lists, so a system with none is never tried, even with its signal in range
  // (owner's test on a scanner, 2026-12-21). A wildcard counts as a talkgroup: one in a system that could be heard worked.
  const orderLink: ScanOrderLink = { scope: g.defaultScanList >= 1 && g.defaultScanList <= 20 ? String(g.defaultScanList) : "1", systems: true };
  const idle = scannable.filter((s) => !withTalkgroup.has(s.head));
  const idleNote = "Add a talkgroup (a wildcard will do).";
  if (idle.length > 0 && idle.length <= IDLE_LISTED) {
    for (const s of idle) {
      add("warning", "trunking", `System "${s.tag}" has no talkgroups, so the scanner never tries it. ${idleNote}`, [
        { label: "Add wildcard talkgroup", action: { kind: "addWildcard", heads: [s.head] } },
        { label: "Lock out system", secondary: true, action: { kind: "lockSystems", heads: [s.head] } },
      ], orderLink);
    }
  } else if (idle.length > IDLE_LISTED) {
    const names = idle.slice(0, IDLE_LISTED).map((s) => `"${s.tag}"`).join(", ");
    add("warning", "trunking", `${idle.length} systems have no talkgroups, so the scanner never tries them: ${names} and ${idle.length - IDLE_LISTED} more. ${idleNote}`, [
      { label: `Add a wildcard to each (${idle.length})`, action: { kind: "addWildcard", heads: idle.map((s) => s.head) } },
    ], orderLink);
  }
  // A talkgroup that belongs to no system is well formed (a scanner writes one itself); it is advice, and does not stop a write.
  if (unassigned.length > 0 && unassigned.length <= IDLE_LISTED) {
    for (const u of unassigned) {
      add("warning", "trunking", `Talkgroup "${u.tag}" (object ${u.index}) is not assigned to a system. Assign it to a system, or delete it, on the Trunking tab.`, [
        { label: "Assign to system", choice: "system", action: { kind: "assign", indices: [u.index] } },
        { label: "Delete", secondary: true, action: { kind: "deleteUnassigned", indices: [u.index] } },
      ]);
    }
  } else if (unassigned.length > IDLE_LISTED) {
    const names = unassigned.slice(0, IDLE_LISTED).map((u) => `"${u.tag}"`).join(", ");
    add("warning", "trunking", `${unassigned.length} talkgroups are not assigned to a system: ${names} and ${unassigned.length - IDLE_LISTED} more. Assign them to a system, or delete them, on the Trunking tab.`, [
      { label: "Assign all to system", choice: "system", action: { kind: "assign", indices: unassigned.map((u) => u.index) } },
      { label: `Delete all (${unassigned.length})`, secondary: true, action: { kind: "deleteUnassigned", indices: unassigned.map((u) => u.index) } },
    ]);
  }
  for (const h of listSearchObjects(bytes)) {
    readable(() => decodeSearchObject(bytes, h), (o) => {
      const name = o.tag.trim() || `object ${h}`;
      if (o.type === "limit") {
        if (o.lowHz >= o.highHz) add("warning", "search", `Limit search "${name}" has its low frequency at or above its high frequency, so it searches nothing.`);
      } else {
        const total = SERVICE_GROUPS[o.serviceType]?.length ?? 0;
        if (total > 0 && !o.enabled.some((n) => n < total)) add("info", "search", `Service search "${name}" has every group turned off, so it searches nothing.`, [{ label: "Turn all groups on", action: { kind: "groupsOn", target: "search", head: h } }]);
      }
    });
  }
  for (const h of listSweepers(bytes)) {
    readable(() => decodeSweeper(bytes, h), (s) => {
      const name = s.tag.trim() || `object ${h}`;
      if ((s.sweeperType === 1 ? s.publicSafety : s.allBands).length === 0) add("info", "sweepers", `Sweeper "${name}" has every group turned off, so it sweeps nothing.`, [{ label: "Turn all groups on", action: { kind: "groupsOn", target: "sweeper", head: h } }]);
    });
  }
  return out;
}
