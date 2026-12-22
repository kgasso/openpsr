// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the trunking systems table's spreadsheet editing does with the text typed into a cell: what a cell holds
 * when editing starts, what it suggests, and how the text becomes a change to the system. No DOM here, so it is
 * unit-testable. The table itself is in `shell/ui/kit.tsx`; the talkgroups' counterpart is `tgSheet.ts`.
 *
 * Only the settings a system's row can show are here: name, control channel dwell, multi site mode, the ROAM
 * thresholds, the trunking tables, the LCN list and the lockout. The system type is read-only in the table
 * (changing it between Motorola/P25 and EDACS/LTR reorganizes the stored data, which the dialog says first), and
 * the options, fleet map and custom tables stay in the dialog too. A cell for something the system's type does not
 * have refuses text and says why, as the dialog greys the same setting out.
 */
import { MULTI_SITE_MODES, TRUNKING_TABLES, systemEnables, type TrunkSystem } from "@openpsr/core/psr500";
import { formatMHz, parseIntIn, parseMHz } from "./format";
import type { Suggestion } from "./sheet";

export { matching, type Suggestion } from "./sheet";

/** The ids of the systems table's columns that can be edited in place (`lcn` opens a small editor). */
export type SysCell = "tag" | "dw" | "ms" | "rl" | "rh" | "tb" | "lcn" | "lo";
export const SYS_CELLS: readonly SysCell[] = ["tag", "dw", "ms", "rl", "rh", "tb", "lcn", "lo"];
export const isSysCell = (col: string): col is SysCell => (SYS_CELLS as readonly string[]).includes(col);

export type SysResult = { ok: true; sys: TrunkSystem } | { ok: false; error: string };

/** How many LCNs a system holds. */
export const LCN_SLOTS = 32;

const NA = "n/a";

/** Whether the ROAM thresholds apply: Motorola and P25 systems in ROAM mode. */
export const roamApplies = (s: Pick<TrunkSystem, "systemType" | "multiSiteMode">): boolean => systemEnables(s.systemType).multiSite && s.multiSiteMode === 1;

/** The LCNs as text: one frequency per position in MHz, `-` for an empty position, trailing empty ones left off. */
export function lcnText(hz: readonly number[]): string {
  const last = hz.reduce((at, f, i) => (f > 0 ? i : at), -1);
  return hz.slice(0, last + 1).map((f) => (f > 0 ? formatMHz(f) : "-")).join(" ");
}

export type LcnResult = { ok: true; hz: number[] } | { ok: false; error: string };

/**
 * Reads the LCN list: frequencies in MHz separated by spaces, commas or lines, in LCN order, with `-` (or 0) for a
 * position left empty. An EDACS or LTR system keeps those empty positions as they are.
 */
export function parseLcns(text: string): LcnResult {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length > LCN_SLOTS) return { ok: false, error: `A system holds ${LCN_SLOTS} LCNs; this lists ${parts.length}.` };
  const hz: number[] = [];
  for (const [i, part] of parts.entries()) {
    if (/^(-|0|0\.0+|blank|none)$/i.test(part)) {
      hz.push(0);
      continue;
    }
    const p = parseMHz(part);
    if (!p.ok) return { ok: false, error: `LCN ${i + 1}: ${p.error}` };
    hz.push(p.value);
  }
  while (hz.length < LCN_SLOTS) hz.push(0);
  return { ok: true, hz };
}

/** The text a cell holds when editing starts. */
export function sysCellText(col: SysCell, s: TrunkSystem): string {
  const en = systemEnables(s.systemType);
  switch (col) {
    case "tag":
      return s.tag;
    case "dw":
      return String(s.ccDwell);
    case "ms":
      return en.multiSite ? (MULTI_SITE_MODES[s.multiSiteMode] ?? `#${s.multiSiteMode}`) : NA;
    case "rl":
      return roamApplies(s) ? String(s.roamLow) : NA;
    case "rh":
      return roamApplies(s) ? String(s.roamHigh) : NA;
    case "tb":
      return en.tables.some(Boolean) ? (TRUNKING_TABLES[s.trunkingTable] ?? `#${s.trunkingTable}`) : NA;
    case "lcn":
      return lcnText(s.frequenciesHz);
    case "lo":
      return s.lockout ? "yes" : "no";
  }
}

/** What Delete writes to a cell, or null where a cell cannot be cleared. */
export function sysClearedText(col: SysCell): string | null {
  return col === "lcn" ? "" : col === "lo" ? "no" : null;
}

/** The suggestions for a cell, or none where the text is free. */
export function sysSuggestions(col: SysCell): readonly Suggestion[] {
  switch (col) {
    case "ms":
      return MULTI_SITE_MODES.map((m) => ({ value: m, label: m }));
    case "tb":
      return TRUNKING_TABLES.map((t) => ({ value: t, label: t }));
    case "lo":
      return [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
      ];
    default:
      return [];
  }
}

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const pick = (names: readonly string[], text: string): number => names.findIndex((n) => n.toLowerCase() === text.trim().toLowerCase());

/**
 * `s` with the text applied to one cell, or why the text cannot be used. Whether the codec accepts the result is
 * for the caller to check against the image (it does when the change is saved).
 */
export function applySysCell(s: TrunkSystem, col: SysCell, text: string): SysResult {
  try {
    const next: TrunkSystem = { ...s, frequenciesHz: [...s.frequenciesHz] };
    const en = systemEnables(s.systemType);
    switch (col) {
      case "tag": {
        const tag = text.trimEnd();
        if (tag.length > 16) return { ok: false, error: `A name holds 16 characters; this is ${tag.length}.` };
        next.tag = tag;
        break;
      }
      case "dw": {
        const p = parseIntIn(text, 0, 200);
        if (!p.ok) return { ok: false, error: `Control channel dwell: ${p.error}.` };
        next.ccDwell = p.value;
        break;
      }
      case "ms": {
        if (!en.multiSite) return { ok: false, error: "Multi site mode applies to Motorola and P25 systems." };
        const i = pick(MULTI_SITE_MODES, text);
        if (i < 0) return { ok: false, error: `Choose a mode: ${MULTI_SITE_MODES.join(", ")}.` };
        next.multiSiteMode = i;
        break;
      }
      case "rl":
      case "rh": {
        if (!roamApplies(s)) return { ok: false, error: "The ROAM thresholds apply to a Motorola or P25 system whose Multi site mode is ROAM." };
        const p = parseIntIn(text, 0, 99);
        if (!p.ok) return { ok: false, error: `ROAM threshold: ${p.error}.` };
        if (col === "rl") next.roamLow = p.value;
        else next.roamHigh = p.value;
        break;
      }
      case "tb": {
        if (!en.tables.some(Boolean)) return { ok: false, error: "Trunking tables apply to Motorola and P25 systems that have a choice." };
        const i = pick(TRUNKING_TABLES, text);
        if (i < 0) return { ok: false, error: `Choose tables: ${TRUNKING_TABLES.join(", ")}.` };
        if (!en.tables[i]) return { ok: false, error: `This system type cannot use the ${TRUNKING_TABLES[i]} tables.` };
        next.trunkingTable = i;
        break;
      }
      case "lcn": {
        const p = parseLcns(text);
        if (!p.ok) return p;
        next.frequenciesHz = p.hz;
        break;
      }
      case "lo": {
        const t = text.trim().toLowerCase();
        if (/^(yes|y|true|on|1|lockout)$/.test(t)) next.lockout = true;
        else if (/^(no|n|false|off|0|-|)$/.test(t)) next.lockout = false;
        else return { ok: false, error: "Choose Yes or No." };
        break;
      }
    }
    return { ok: true, sys: next };
  } catch (e) {
    return { ok: false, error: reason(e) };
  }
}

/** Why the text cannot go in the cell, or null when it can. */
export function checkSysCell(s: TrunkSystem, col: SysCell, text: string): string | null {
  const r = applySysCell(s, col, text);
  return r.ok ? null : r.error;
}
