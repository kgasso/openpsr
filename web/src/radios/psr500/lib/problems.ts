// SPDX-License-Identifier: GPL-3.0-or-later
/** Image checks shown on the Problems tab. Pure: bytes in, list out. */
import {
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

export type TabId = "general" | "scanlists" | "weather" | "advanced" | "conventional" | "trunking" | "search" | "sweepers" | "listing" | "problems";
export type Severity = "error" | "warning" | "info";

export interface Problem {
  severity: Severity;
  area: TabId;
  message: string;
}

export function findProblems(bytes: Uint8Array): Problem[] {
  const out: Problem[] = [];
  const add = (severity: Severity, area: TabId, message: string) => out.push({ severity, area, message });

  // Errors are the library's faults, the ones that stop a write; the rest here are advice.
  for (const f of imageFaults(bytes)) add("error", f.area, f.message);
  if (validateImage(bytes).length) return out;

  if (!generalChecksumOk(bytes)) {
    add("warning", "general", "The general settings checksum does not match. It is repaired automatically on the first edit to those settings.");
  }

  const img = new ScannerImage(bytes);

  const g = img.getGeneral();
  if (g.defaultScanList >= 1 && g.defaultScanList <= 20 && !g.scanListEnabled[g.defaultScanList - 1]) {
    add("warning", "scanlists", `The default scan list (${g.defaultScanList}) is not enabled.`);
  }

  for (const [n, rec] of img.conventionalObjects()) {
    if (rec.frequencyHz === 0) add("warning", "conventional", `Channel ${n} has no frequency.`);
    else if (rec.tag.trim() === "") add("info", "conventional", `Channel ${n} (${(rec.frequencyHz / 1e6).toFixed(4)} MHz) has no name.`);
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
  for (const h of listTrunkSystems(bytes)) {
    readable(() => decodeTrunkSystem(bytes, h), (s) => {
      if (!s.frequenciesHz.some((f) => f > 0)) add("warning", "trunking", `System "${s.tag}" has no control or voice channels (LCN list is empty).`);
    });
  }
  const heads = new Set(listTrunkSystems(bytes));
  for (const t of listTalkgroups(bytes)) {
    readable(() => decodeTalkgroup(bytes, t), (tg) => {
      if (heads.has(tg.systemIndex) && tg.scanLists.length === 0 && !tg.favorites && !tg.skywarn) add("info", "trunking", `Talkgroup "${tg.tag}" is in no scan list, so it will not be scanned.`);
    });
  }
  for (const h of listSearchObjects(bytes)) {
    readable(() => decodeSearchObject(bytes, h), (o) => {
      const name = o.tag.trim() || `object ${h}`;
      if (o.type === "limit") {
        if (o.lowHz >= o.highHz) add("warning", "search", `Limit search "${name}" has its low frequency at or above its high frequency, so it searches nothing.`);
      } else {
        const total = SERVICE_GROUPS[o.serviceType]?.length ?? 0;
        if (total > 0 && !o.enabled.some((n) => n < total)) add("info", "search", `Service search "${name}" has every group turned off, so it searches nothing.`);
      }
    });
  }
  for (const h of listSweepers(bytes)) {
    readable(() => decodeSweeper(bytes, h), (s) => {
      const name = s.tag.trim() || `object ${h}`;
      if ((s.sweeperType === 1 ? s.publicSafety : s.allBands).length === 0) add("info", "sweepers", `Sweeper "${name}" has every group turned off, so it sweeps nothing.`);
    });
  }
  return out;
}
