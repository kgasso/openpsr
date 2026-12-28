// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The one-click fixes the Problems tab offers beside a row. A problem carries plain data (`FixAction`) that says
 * what the fix does; `applyFix` does it on an image inside `store.edit()`, so the codec checks every result and
 * one fix is one Undo step. DOM-free.
 *
 * A fix is offered only where one action clearly settles the row. Where the person has to choose (which system,
 * which list) or type (a name), `choice` says so and the tab asks first.
 */
import { SERVICE_GROUPS, SWEEPER_ALL_BANDS_GROUPS, SWEEPER_PUBLIC_SAFETY_GROUPS, type ScannerImage } from "@openpsr/core/psr500";

export type FixAction =
  /** one wildcard talkgroup in each system, on the default scan list (a system with no talkgroup is never tried) */
  | { kind: "addWildcard"; heads: number[] }
  | { kind: "lockSystems"; heads: number[] }
  /** talkgroups that belong to no system go into the system chosen */
  | { kind: "assign"; indices: number[] }
  | { kind: "deleteUnassigned"; indices: number[] }
  /** a talkgroup in no scan list goes on the one chosen: 1 to 20, "fav" or "sky" */
  | { kind: "addToList"; index: number }
  | { kind: "enableList"; list: number }
  | { kind: "deleteChannel"; index: number }
  /** the name is typed */
  | { kind: "nameChannel"; index: number }
  /** makes the settings checksum match the settings as they are */
  | { kind: "repairChecksum" }
  | { kind: "groupsOn"; target: "sweeper" | "search"; head: number };

export interface Fix {
  /** the button's words, a verb first */
  label: string;
  action: FixAction;
  /** drawn quietly: the fix gives something up (a delete, a lockout) */
  secondary?: boolean;
  /** what the tab asks for before it applies: a system, a scan list or a typed name */
  choice?: "system" | "list" | "text";
}

/** What `choice` collected: a system's head, a scan list (1 to 20, "fav", "sky") or the typed text. */
export type FixArg = number | string;

export interface Choice {
  value: number | string;
  label: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The systems a talkgroup can be assigned to. */
export function systemChoices(img: ScannerImage): Choice[] {
  return img.trunkSystems().map((head) => ({ value: head, label: img.getTrunkSystem(head).tag.trim() || `System ${head}` }));
}

/** The lists a talkgroup can be put on: the lists that are switched on, then Favorites and Skywarn. Every list when none is on. */
export function listChoices(img: ScannerImage): Choice[] {
  const g = img.getGeneral();
  const clean = (name: string) => name.replace(/[\0-\x1f]/g, "").trim();
  const all = g.scanListNames.map((name, i) => ({ value: i + 1, label: `List ${i + 1}${clean(name) ? ` ${clean(name)}` : ""}` }));
  const on = all.filter((_, i) => g.scanListEnabled[i]);
  return [...(on.length ? on : all), { value: "fav", label: "Favorites" }, { value: "sky", label: "Skywarn" }];
}

/** The list a new wildcard goes on: the default list when it is switched on, else the first list that is. */
export function wildcardList(img: ScannerImage): number {
  const g = img.getGeneral();
  const d = g.defaultScanList;
  if (d >= 1 && d <= 20 && g.scanListEnabled[d - 1]) return d;
  const first = g.scanListEnabled.findIndex(Boolean);
  return first >= 0 ? first + 1 : d >= 1 && d <= 20 ? d : 1;
}

const sysName = (img: ScannerImage, head: number) => img.getTrunkSystem(head).tag.trim() || `System ${head}`;
const listName = (img: ScannerImage, v: FixArg) => (v === "fav" ? "Favorites" : v === "sky" ? "Skywarn" : (listChoices(img).find((c) => c.value === v)?.label ?? `List ${v}`));

/** The Undo label for a fix, worked out from the image before the fix is applied. */
export function describeFix(img: ScannerImage, a: FixAction, arg?: FixArg): string {
  switch (a.kind) {
    case "addWildcard":
      return a.heads.length === 1 ? `Add a wildcard talkgroup to "${sysName(img, a.heads[0]!)}"` : `Add a wildcard talkgroup to ${plural(a.heads.length, "system")}`;
    case "lockSystems":
      return a.heads.length === 1 ? `Lock out system "${sysName(img, a.heads[0]!)}"` : `Lock out ${plural(a.heads.length, "system")}`;
    case "assign":
      return `Assign ${plural(a.indices.length, "talkgroup")} to "${sysName(img, Number(arg))}"`;
    case "deleteUnassigned":
      return `Delete ${plural(a.indices.length, "unassigned talkgroup")}`;
    case "addToList":
      return `Put talkgroup "${img.getTalkgroup(a.index).tag.trim()}" on ${listName(img, arg ?? "")}`;
    case "enableList":
      return `Switch on scan list ${a.list}`;
    case "deleteChannel":
      return `Delete channel ${a.index}`;
    case "nameChannel":
      return `Name channel ${a.index} "${String(arg ?? "").trim()}"`;
    case "repairChecksum":
      return "Repair the settings checksum";
    case "groupsOn":
      return a.target === "sweeper" ? `Turn every group on for sweeper ${a.head}` : `Turn every group on for search ${a.head}`;
  }
}

/** Does the fix. Throws the codec's message when the image refuses the result; `store.edit()` then keeps the image as it was. */
export function applyFix(i: ScannerImage, a: FixAction, arg?: FixArg): void {
  switch (a.kind) {
    case "addWildcard": {
      const list = wildcardList(i);
      for (const head of a.heads) i.addTalkgroup({ ...i.defaultTalkgroup(head), tag: "ID: Wildcard", wildcard: true, scanLists: [list] });
      return;
    }
    case "lockSystems":
      for (const head of a.heads) i.setTrunkSystem(head, { ...i.getTrunkSystem(head), lockout: true });
      return;
    case "assign":
      if (typeof arg !== "number" || !i.trunkSystems().includes(arg)) throw new Error("Choose a system.");
      i.moveTalkgroups(a.indices, arg);
      return;
    case "deleteUnassigned":
      for (const t of a.indices) i.deleteTalkgroup(t);
      return;
    case "addToList": {
      const tg = i.getTalkgroup(a.index);
      if (arg === "fav") tg.favorites = true;
      else if (arg === "sky") tg.skywarn = true;
      else if (typeof arg === "number" && arg >= 1 && arg <= 20) tg.scanLists = [...new Set([...tg.scanLists, arg])].sort((x, y) => x - y);
      else throw new Error("Choose a scan list.");
      i.setTalkgroup(a.index, tg);
      return;
    }
    case "enableList": {
      const g = i.getGeneral();
      g.scanListEnabled[a.list - 1] = true;
      i.setGeneral(g);
      return;
    }
    case "deleteChannel":
      i.deleteConventional(a.index);
      return;
    case "nameChannel": {
      const name = String(arg ?? "").trim();
      if (!name) throw new Error("Enter a name first.");
      const rec = i.getConventional(a.index);
      rec.tag = name;
      i.setConventional(a.index, rec);
      return;
    }
    case "repairChecksum":
      i.repairChecksum();
      return;
    case "groupsOn":
      if (a.target === "sweeper") {
        const s = i.getSweeper(a.head);
        if (s.sweeperType === 1) s.publicSafety = SWEEPER_PUBLIC_SAFETY_GROUPS.map((_, n) => n);
        else s.allBands = SWEEPER_ALL_BANDS_GROUPS.map((_, n) => n);
        i.setSweeper(a.head, s);
      } else {
        const o = i.getSearchObject(a.head);
        if (o.type !== "service") throw new Error("Only a service search has groups.");
        const total = SERVICE_GROUPS[o.serviceType]?.length ?? 0;
        o.enabled = [...new Set([...o.enabled, ...Array.from({ length: total }, (_, n) => n)])].sort((x, y) => x - y);
        i.setSearchObject(a.head, o);
      }
      return;
  }
}
