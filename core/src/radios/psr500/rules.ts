// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Editing rules: which settings apply to a system type, how the Motorola custom fleet map blocks move
 * together, the preset custom tables, the duplicate check, and stored values that no editor offers.
 * They are about what an editor does, not how bytes are stored, so the codecs do not apply them by
 * themselves. Both implementations follow them (vectors: rules.json).
 */
import { BACKLIGHT, CTCSS_TONES, DCS_CODES, DELAY_TENTHS, SQUELCH_TYPES } from "./conventional";
import { type CustomTable, CUSTOM_TABLE_COUNT, type Talkgroup, type TrunkSystem } from "./trunking";

// ---------------------------------------------------------------- odd values

/**
 * The delay, squelch and backlight values of a channel, talkgroup, search or sweeper that are no known
 * setting, in words. The codecs keep such values as they are; no editor offers them, and a CSV import
 * refuses most of them.
 */
export function oddValues(o: { delayEnabled: boolean; delayTenths: number; backlight: number; squelchType?: number; squelchValue?: number; talkgroupId?: number }): string[] {
  const out: string[] = [];
  // With the delay off its time does nothing; the talkgroup CSV carries it all the same.
  if ((o.delayEnabled || o.talkgroupId !== undefined) && !DELAY_TENTHS.includes(o.delayTenths)) out.push(`delay ${o.delayTenths / 10} s`);
  const type = o.squelchType ?? 0;
  const value = o.squelchValue ?? 0;
  if (type >= SQUELCH_TYPES.length) out.push(`squelch type ${type}`);
  else if (type === 1 && value >= CTCSS_TONES.length) out.push(`CTCSS #${value}`);
  else if (type === 2 && value >= DCS_CODES.length) out.push(`DCS #${value}`);
  else if (type === 3 && value > 0xfff) out.push(`NAC ${value.toString(16).toUpperCase()}`);
  if (o.backlight >= BACKLIGHT.length) out.push(`backlight ${o.backlight}`);
  return out;
}

// ---------------------------------------------------------------- system types

/**
 * Which parts of a trunking system apply to each system type.
 *
 * Found by observation (clean-room: only which controls are enabled or grayed out for each type).
 * Types are the indices of SYSTEM_TYPES: 0 Motorola 800/900, 1 Motorola VHF/UHF, 2 P25 Manual,
 * 3 P25 Auto, 4 EDACS Standard, 5 EDACS Narrow, 6 LTR.
 *
 *                  multi-site  tables allowed          fleet map   other
 *  Motorola 800/900    yes     Normal, Splinter, Custom   yes
 *  Motorola VHF/UHF    yes     Custom only                yes
 *  P25 Manual          yes     Normal, Custom             no
 *  P25 Auto            yes     none (shows Normal)        no
 *  EDACS Standard      no      none                       no
 *  EDACS Narrow        no      none                       no        "EDACS Narrow Invert"
 *  LTR                 no      none                       no        Auto-HR
 */
export interface SystemEnables {
  multiSite: boolean;
  /** Normal/Default, Splinter, Custom */
  tables: readonly [boolean, boolean, boolean];
  /** the Motorola 3600 bps fleet map presets */
  fleet: boolean;
  autoHr: boolean;
  /** "EDACS Narrow Invert" */
  narrowInvert: boolean;
}

const NONE = [false, false, false] as const;

export function systemEnables(type: number): SystemEnables {
  switch (type) {
    case 0:
      return { multiSite: true, tables: [true, true, true], fleet: true, autoHr: false, narrowInvert: false };
    case 1:
      return { multiSite: true, tables: [false, false, true], fleet: true, autoHr: false, narrowInvert: false };
    case 2:
      return { multiSite: true, tables: [true, false, true], fleet: false, autoHr: false, narrowInvert: false };
    case 3:
      return { multiSite: true, tables: NONE, fleet: false, autoHr: false, narrowInvert: false };
    case 5:
      return { multiSite: false, tables: NONE, fleet: false, autoHr: false, narrowInvert: true };
    case 6:
      return { multiSite: false, tables: NONE, fleet: false, autoHr: true, narrowInvert: false };
    default:
      return { multiSite: false, tables: NONE, fleet: false, autoHr: false, narrowInvert: false };
  }
}

/**
 * The table choice to keep when the system type changes: the same one if the new type allows it,
 * else the observed choice (Motorola VHF/UHF is always Custom; P25 Manual has no Splinter; P25 Auto
 * is Normal, which a saved diff confirms: the Custom bit is cleared). EDACS and LTR have no
 * table choice and keep what they had, so nothing is rewritten that the scanner ignores.
 */
export function tableForType(type: number, table: number): number {
  if (type === 3) return 0;
  const t = systemEnables(type).tables;
  if (!t.some(Boolean) || t[table]) return table;
  return t[0] ? 0 : 2;
}

/** `sys` as another type, with a trunking table the new type allows. */
export const withSystemType = (sys: TrunkSystem, type: number): TrunkSystem => ({ ...sys, systemType: type, trunkingTable: tableForType(type, sys.trunkingTable) });

// ------------------------------------------------------------------- fleet map

/**
 * Motorola Type I custom fleet map: eight blocks B0..B7, each with a size code S00..S14.
 *
 * The blocks are not all independent. Size codes S12, S13 and S14 cover 2, 4 and
 * 8 blocks, so choosing one sets the whole aligned group to that code (B0-B1, B2-B3, ... for S12;
 * B0-B3 or B4-B7 for S13; every block for S14). Codes S11 and below change only their own block.
 * Observed, starting from all S00: B1=S12 gave B0,B1=S12; B2=S13 gave B0..B3=S13; B6=S13
 * gave B4..B7=S13; B4=S14 gave all eight S14; B3=S11 and B5=S10 changed one block. Nothing else is
 * touched, including a group that the new one cuts across. Every S12/S13/S14 position was checked, and
 * starting from stored values behaves the same (docs/radios/psr500/memory-map.md).
 */

/** How many blocks a size code covers. */
export const fleetSpan = (code: number): number => (code >= 14 ? 8 : code === 13 ? 4 : code === 12 ? 2 : 1);

/** The map with block `i` set to `code`, following the rule above. */
export function setFleetBlock(blocks: readonly number[], i: number, code: number): number[] {
  const out = blocks.slice();
  const span = fleetSpan(code);
  const start = i - (i % span);
  for (let k = start; k < start + span && k < out.length; k++) out[k] = code;
  return out;
}

// -------------------------------------------------------------- table presets

/**
 * Two preset custom frequency tables. Each one
 * replaces all sixteen rows (rows it does not list are zero).
 */

const blank = (): CustomTable => ({ chLo: 0, chHi: 0, stepHz: 0, offset: 0, baseHz: 0 });

/** "P25 Offsets": sixteen blocks of 4096 channels, each row's offset equal to its first channel. */
export function p25OffsetsPreset(): CustomTable[] {
  return Array.from({ length: CUSTOM_TABLE_COUNT }, (_, i) => ({
    chLo: i * 4096,
    chHi: i * 4096 + 4095,
    stepHz: 0,
    offset: i * 4096,
    baseHz: 0,
  }));
}

/** "800 Rebanded": the 800 MHz band plan after rebanding, 25 kHz steps. */
export function rebanded800Preset(): CustomTable[] {
  const rows: CustomTable[] = [
    { chLo: 440, chHi: 559, stepHz: 25000, offset: 440, baseHz: 851_025_000 },
    { chLo: 0, chHi: 719, stepHz: 25000, offset: 0, baseHz: 851_012_500 },
    { chLo: 720, chHi: 759, stepHz: 25000, offset: 0, baseHz: 848_000_000 },
    { chLo: 815, chHi: 831, stepHz: 25000, offset: 0, baseHz: 846_625_000 },
    { chLo: 958, chHi: 958, stepHz: 25000, offset: 958, baseHz: 868_975_000 },
    { chLo: 961, chHi: 1022, stepHz: 25000, offset: 0, baseHz: 843_400_000 },
  ];
  while (rows.length < CUSTOM_TABLE_COUNT) rows.push(blank());
  return rows;
}

// ----------------------------------------------------------------- duplicates

/**
 * The duplicate check, as observed: within one system, talkgroups are duplicates when they have
 * the same ID and the same object type. Names, flags and lists do not matter; a Private and a Group with one ID
 * are not duplicates; wildcards are duplicates of each other. Every member of a group is listed.
 */

export interface DuplicateGroup<T> {
  key: string;
  members: T[];
}

/** `items` must all belong to one system. Groups come in the order of their first member. */
export function findDuplicates<T extends { index: number; tg: Talkgroup }>(items: readonly T[]): DuplicateGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => a.index - b.index)) {
    const key = `${item.tg.wildcard ? "*" : item.tg.talkgroupId}/${item.tg.objectType}`;
    const g = groups.get(key);
    if (g) g.push(item);
    else groups.set(key, [item]);
  }
  return [...groups].filter(([, members]) => members.length > 1).map(([key, members]) => ({ key, members }));
}

/** Every duplicate after the first of its group: the usual "keep one of each" selection. */
export const extraCopies = <T extends { index: number }>(groups: readonly DuplicateGroup<T>[]): number[] =>
  groups.flatMap((g) => g.members.slice(1).map((m) => m.index));
