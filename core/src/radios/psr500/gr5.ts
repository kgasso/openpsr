// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Reading ARC500 `.gr5` files (docs/radios/psr500/gr5.md): channels, trunking systems, talkgroups,
 * searches and sweepers. The settings bytes in the file are not read. The objects are put into an
 * otherwise empty image, so that they can be copied into another one like objects of any image.
 * Matched by python/openpsr/radios/psr500/gr5.py (vectors: gr5.json).
 */
import { parseCsv } from "../../shared/csv";
import { CTCSS_TONES, DCS_CODES, MODES, type Conventional } from "./conventional";
import { IMAGE_SIZE } from "./transport";
import { addConventional, addSearchObject, addSweeper, addTalkgroup, addTrunkSystem, defaultConventional, defaultTalkgroup, defaultTrunkSystem } from "./objects";
import { SEARCH_MODES, SERVICE_GROUPS, type SearchObject, type Sweeper, decodeSearchStream, decodeSweeperStream, defaultLimitSearchStream, defaultServiceSearchStream, defaultSweeperStream } from "./search";
import { parseId } from "./tgcsv";
import { CUSTOM_TABLE_COUNT, FLEET_BLOCKS, FLEET_PRESET_CUSTOM, LCN_COUNT, POOL_OFFSET, TABLE_OFFSET, type TrunkSystem } from "./trunking";

export class Gr5Error extends Error {}

export interface Gr5Read {
  /** an image holding the file's objects and no settings */
  image: Uint8Array;
  /** lines that were left out, and why */
  skipped: string[];
}

const TITLE = "GRE file V1.00";
const ALARM_NAMES = ["None", "Chirp", "Hi-Lo", "Alert", "Ring", "2-Chirp", "Fast Hi-Lo", "DTMF#"];
const SQUELCH_NAMES = ["None", "CTCSS", "DCS", "P25", "Search"];
const SYSTEM_NAMES = ["MOT 800/900", "MOT VHF/UHF", "P25 MANUAL", "P25 AUTO", "EDACS STANDARD", "EDACS NARROW", "LTR"];
const SITE_NAMES = ["Off", "Roam", "Stationary"];
const TABLE_NAMES = ["Default", "Splinter", "Custom"];
const SERVICE_NAMES = ["Public Safety", "Aircraft", "Amateur", "CB", "Marine", "FRS/GMRS/MURS", "Railroad"];
const FLEET_NAMES = ["Type 2", ...Array.from({ length: 16 }, (_, i) => `E1P${i + 1}`), "Custom"];

/** Whether the bytes start like a `.gr5` file of any version. */
export function isGr5(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.subarray(0, 8)) === "GRE file";
}

type Cells = readonly string[];
const cell = (c: Cells, i: number) => c[i] ?? "";

function pick(value: string, names: readonly string[], what: string): number {
  const i = names.indexOf(value);
  if (i < 0) throw new Gr5Error(`unknown ${what} "${value}"`);
  return i;
}

function onOff(value: string): boolean {
  if (value === "On") return true;
  if (value === "" || value === "Off") return false;
  throw new Gr5Error(`"${value}" is not On or Off`);
}

function int(value: string, what: string): number {
  if (!/^\d+$/.test(value)) throw new Gr5Error(`${what} "${value}" is not a number`);
  return Number(value);
}

/** MHz text to Hz. Five decimals cut a 625 Hz step short, so the nearest step is taken. */
function hertz(value: string): number {
  const exact = Number(value) * 1e6;
  if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(exact)) throw new Gr5Error(`bad frequency "${value}"`);
  const hz = Math.round(exact / 625) * 625;
  if (Math.abs(hz - exact) > 10) throw new Gr5Error(`frequency ${value} MHz is not on a 625 Hz step`);
  return hz;
}

/** "-1-3-20" to [1, 3, 20]. */
function numbers(value: string, low: number, high: number): number[] {
  if (value === "") return [];
  if (!/^(-\d+)+$/.test(value)) throw new Gr5Error(`bad list "${value}"`);
  const out = value.slice(1).split("-").map(Number);
  if (out.some((n) => n < low || n > high)) throw new Gr5Error(`list "${value}" is outside ${low} to ${high}`);
  return out;
}

const name = (value: string) => value.replace(/[^\x20-\x7e]/g, "?").slice(0, 16);

/** The settings every scannable kind has, from the column the scan lists are in. */
function common(c: Cells, at: { lists: number; lockout: number; ledMode: number; favorite: number }) {
  const backlight = cell(c, at.ledMode + 3);
  return {
    scanLists: numbers(cell(c, at.lists), 1, 20),
    lockout: onOff(cell(c, at.lockout)),
    ledFlash: pick(cell(c, at.ledMode), ["Solid", "Flash"], "LED mode") === 1,
    ledColor: int(cell(c, at.ledMode + 1), "LED color"),
    ledLatch: onOff(cell(c, at.ledMode + 2)),
    backlight: backlight === "Off" ? 0 : pick(backlight, ["", "On", "Flash"], "backlight"),
    alarm: pick(cell(c, at.ledMode + 4), ALARM_NAMES, "alarm"),
    favorites: onOff(cell(c, at.favorite)),
  };
}

/** Channels and talkgroups: priority and Skywarn as well, in the same columns for both. */
const heard = (c: Cells) => ({ ...common(c, { lists: 4, lockout: 7, ledMode: 9, favorite: 14 }), priority: onOff(cell(c, 8)), skywarn: onOff(cell(c, 15)) });

function channel(c: Cells): Conventional {
  const squelchType = pick(cell(c, 5), SQUELCH_NAMES, "squelch mode");
  const code = cell(c, 6);
  let squelchValue = 0;
  if ((squelchType === 1 || squelchType === 2) && code !== "Search") {
    squelchValue = squelchType === 1 ? CTCSS_TONES.findIndex((t) => t !== null && t === Number(code)) : DCS_CODES.findIndex((d) => d === code);
    if (squelchValue < 0) throw new Gr5Error(`unknown squelch code "${code}"`);
  } else if (squelchType === 3) {
    if (!/^[0-9A-Fa-f]{1,3}$/.test(code)) throw new Gr5Error(`bad NAC "${code}"`);
    squelchValue = parseInt(code, 16);
  }
  return {
    ...defaultConventional(),
    ...heard(c),
    tag: name(cell(c, 3)),
    frequencyHz: hertz(cell(c, 2)),
    squelchType,
    squelchValue,
    mode: pick(cell(c, 16), MODES, "mode"),
    attenuator: onOff(cell(c, 17)),
    delayEnabled: onOff(cell(c, 18)),
    delayTenths: int(cell(c, 19), "delay"),
    digitalAgc: onOff(cell(c, 20)),
    superTrack: onOff(cell(c, 21)),
    audioBoost: onOff(cell(c, 22)),
  };
}

interface SystemLines {
  cells: Cells;
  line: number;
  extra: Array<{ cells: Cells; line: number }>;
}

function system({ cells: c, extra }: SystemLines): TrunkSystem {
  const systemType = pick(cell(c, 2), SYSTEM_NAMES, "system type");
  const short = systemType >= 4;
  const frequenciesHz = Array<number>(LCN_COUNT).fill(0);
  const tables = Array.from({ length: CUSTOM_TABLE_COUNT }, () => ({ chLo: 0, chHi: 0, stepHz: 0, offset: 0, baseHz: 0 }));
  let blocks: number[] | null = null;
  for (const { cells: x } of extra) {
    const number = (i: number) => (cell(x, i) === "" ? 0 : int(cell(x, i), "table value"));
    if (x[0] === "[TFREQ]") {
      const lcn = int(cell(x, 1), "LCN");
      if (lcn < 1 || lcn > LCN_COUNT) throw new Gr5Error(`LCN ${lcn} is outside 1 to ${LCN_COUNT}`);
      frequenciesHz[lcn - 1] = hertz(cell(x, 2));
    } else if (x[0] === "[BPLAN]") {
      const row = int(cell(x, 1), "table row");
      if (row < 1 || row > CUSTOM_TABLE_COUNT) throw new Gr5Error(`table row ${row} is outside 1 to ${CUSTOM_TABLE_COUNT}`);
      tables[row - 1] = { chLo: number(2), chHi: number(3), offset: number(4), baseHz: hertz(cell(x, 5)), stepHz: Math.round(Number(cell(x, 6)) * 1000) };
    } else if (x[0] === "[CPLAN]" && x.slice(1).some((v) => v !== "")) {
      blocks = Array.from({ length: FLEET_BLOCKS }, (_, i) => number(i + 1));
    }
  }
  const fleet = cell(c, 17) === "" ? 0 : pick(cell(c, 17), FLEET_NAMES, "fleet map");
  const base = defaultTrunkSystem();
  return {
    ...base,
    tag: name(cell(c, 3)),
    systemType,
    lockout: onOff(cell(c, 5)),
    attenuator: onOff(cell(c, 6)),
    nfm: onOff(cell(c, 7)),
    audioBoost: onOff(cell(c, 8)),
    ccDwell: int(cell(c, 9), "dwell"),
    digitalAgc: onOff(cell(c, 10)),
    superTrack: onOff(cell(c, 11)),
    multiSiteMode: pick(cell(c, 12), SITE_NAMES, "multi-site mode"),
    // an EDACS or LTR system has no thresholds or tables of its own
    roamHigh: short ? 0 : int(cell(c, 13), "threshold"),
    roamLow: short ? 0 : int(cell(c, 14), "threshold"),
    trunkingTable: pick(cell(c, 15), TABLE_NAMES, "trunking table"),
    frequenciesHz,
    fleetPreset: short ? null : fleet,
    fleetCustom: short ? null : fleet === FLEET_PRESET_CUSTOM && blocks ? blocks : base.fleetCustom,
    customTables: short ? null : tables,
    edacsNarrowInvert: onOff(cell(c, 18)),
    ltrAutoHr: onOff(cell(c, 19)),
    scanAllControlChannels: pick(cell(c, 22), ["No", "Yes"], "answer") === 1,
  };
}

/** What limit and service searches and sweepers share. The file has no priority or Skywarn for them. */
const searched = (c: Cells) => ({ ...common(c, { lists: 5, lockout: 6, ledMode: 7, favorite: 12 }), tag: name(cell(c, 4)) });

function search(c: Cells): SearchObject {
  const limit = c[0] === "[OBJ-LIM]";
  const shared = {
    ...searched(c),
    mode: pick(cell(c, 13), SEARCH_MODES, "search mode"),
    attenuator: onOff(cell(c, 14)),
    delayEnabled: onOff(cell(c, 15)),
    delayTenths: int(cell(c, 16), "delay"),
    zeromatic: onOff(cell(c, 17)),
    scanDown: pick(cell(c, 18), ["Up", "Down"], "direction") === 1,
  };
  if (limit) return { ...(decodeSearchStream(defaultLimitSearchStream()) as Extract<SearchObject, { type: "limit" }>), ...shared, lowHz: hertz(cell(c, 2)), highHz: hertz(cell(c, 3)) };
  const base = decodeSearchStream(defaultServiceSearchStream()) as Extract<SearchObject, { type: "service" }>;
  const serviceType = pick(cell(c, 2), SERVICE_NAMES, "service");
  const groups = numbers(cell(c, 3), 0, 63);
  const total = SERVICE_GROUPS[serviceType]!.length;
  // the file holds a group choice only for the three services listed by band; all of them chosen stays as a new search has it
  const chosen = serviceType <= 2 && groups.length < total;
  return { ...base, ...shared, serviceType, enabled: chosen ? groups : base.enabled };
}

function sweeper(c: Cells): Sweeper {
  const base = decodeSweeperStream(defaultSweeperStream());
  const sweeperType = pick(cell(c, 2), ["All Bands", "Public Safety"], "sweeper type");
  const groups = numbers(cell(c, 3), 0, 9);
  return {
    ...base,
    ...searched(c),
    sweeperType,
    allBands: sweeperType === 0 ? groups : base.allBands,
    publicSafety: sweeperType === 1 ? groups.filter((n) => n < base.publicSafety.length) : base.publicSafety,
    attenuator: onOff(cell(c, 13)),
    delayEnabled: onOff(cell(c, 14)),
    delayTenths: int(cell(c, 15), "delay"),
    zeromatic: onOff(cell(c, 16)),
    special: onOff(cell(c, 17)),
    scanDown: pick(cell(c, 18), ["Up", "Down"], "direction") === 1,
  };
}

/** Reads the objects of a `.gr5` file. A line that cannot be read is left out and listed in `skipped`. */
export function readGr5(bytes: Uint8Array): Gr5Read {
  const lines = new TextDecoder("latin1").decode(bytes).split(/\r?\n/);
  if (!lines[0]?.startsWith(TITLE)) throw new Gr5Error(`not a .gr5 file this app understands (it must start with "${TITLE}")`);
  const rows = lines.map((text, i) => ({ cells: (text.startsWith("[") && !text.startsWith("[BIN") ? parseCsv(text, true)[0] : undefined) ?? [], line: i + 1 }));
  if (!rows.some((r) => r.cells[0] === "[MDL]" && r.cells[1] === "500")) throw new Gr5Error("this .gr5 file is not for the PSR-500 scanner family");

  let image: Uint8Array = new Uint8Array(IMAGE_SIZE);
  image.set([0x01, 0x05], 0);
  image.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  const skipped: string[] = [];
  const attempt = (line: number, what: string, work: () => void) => {
    try {
      work();
    } catch (e) {
      skipped.push(`line ${line} (${what}): ${(e as Error).message}`);
    }
  };

  for (const { cells, line } of rows.filter((r) => r.cells[0] === "[OBJ-C]")) {
    attempt(line, `channel ${cell(cells, 3)}`, () => (image = addConventional(image, channel(cells)).image));
  }

  const systems: SystemLines[] = [];
  for (const { cells, line } of rows) {
    if (cells[0] === "[OBJ-TS]") systems.push({ cells, line, extra: [] });
    else if (["[TFREQ]", "[BPLAN]", "[CPLAN]"].includes(cells[0] ?? "")) systems[systems.length - 1]?.extra.push({ cells, line });
  }
  type Made = { head: number; systemType: number };
  const byNumber = new Map<string, Made>();
  const byName = new Map<string, Made>();
  // a new system takes the highest free slots, so the last goes in first and the file's order is kept
  for (const s of [...systems].reverse()) {
    attempt(s.line, `system ${cell(s.cells, 3)}`, () => {
      const cfg = system(s);
      const added = addTrunkSystem(image, cfg);
      image = added.image;
      const made = { head: added.head, systemType: cfg.systemType };
      byNumber.set(cell(s.cells, 1), made);
      byName.set(cell(s.cells, 3), made);
    });
  }

  for (const { cells, line } of rows.filter((r) => r.cells[0] === "[OBJ-TG]")) {
    attempt(line, `talkgroup ${cell(cells, 3)}`, () => {
      const owner = byNumber.get(cell(cells, 23)) ?? byName.get(cell(cells, 5));
      if (!owner) throw new Gr5Error("its system was not read");
      const id = parseId(cell(cells, 2), { systemType: owner.systemType });
      if (!id.ok) throw new Gr5Error(id.error);
      const base = defaultTalkgroup(image, owner.head);
      image = addTalkgroup(image, {
        ...base,
        ...heard(cells),
        tag: name(cell(cells, 3)),
        wildcard: id.value.wildcard,
        talkgroupId: id.value.wildcard ? base.talkgroupId : id.value.id,
        objectType: pick(cell(cells, 6), ["Group", "Private"], "talkgroup type"),
        delayEnabled: onOff(cell(cells, 16)),
        delayTenths: int(cell(cells, 17), "delay"),
        audioBoost: onOff(cell(cells, 18)),
      }).image;
    });
  }

  for (const { cells, line } of rows.filter((r) => r.cells[0] === "[OBJ-LIM]" || r.cells[0] === "[OBJ-SV]")) {
    attempt(line, `search ${cell(cells, 4)}`, () => (image = addSearchObject(image, search(cells)).image));
  }
  for (const { cells, line } of rows.filter((r) => r.cells[0] === "[OBJ-SW]")) {
    attempt(line, `sweeper ${cell(cells, 4)}`, () => (image = addSweeper(image, sweeper(cells)).image));
  }
  return { image, skipped };
}
