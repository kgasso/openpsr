// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Trunking systems and talkgroups (docs/radios/psr500/memory-map.md, "Object table and chains").
 *
 * These codecs work on a whole 65,408-byte image because a trunking system is a
 * chain of objects linked through the table at 0x980. `decodeTrunkSystem` reads
 * the chain into one logical byte stream; `encodeTrunkSystem` edits that stream
 * in place and writes back only the bytes that changed. Everything unmapped is
 * preserved. Values are validated only when they differ from what the image
 * already holds.
 *
 * Not supported (refused, never guessed): adding or deleting objects, and
 * changing a system's type across the Motorola/P25 <-> EDACS/LTR boundary, which
 * needs the chain reallocated.
 */
import { IMAGE_SIZE } from "./transport";

export const TABLE_OFFSET = 0x980;
export const POOL_OFFSET = 0x1800;
export const OBJECT_SIZE = 32;
export const OBJECT_COUNT = (IMAGE_SIZE - POOL_OFFSET) / OBJECT_SIZE; // 1852

export const KIND_CONVENTIONAL = 0;
export const KIND_TALKGROUP = 1;
export const KIND_SYSTEM = 2;
export const KIND_FREE = 0xf;
const HEAD_BIT = 0x0800;
const LINK_MASK = 0x07ff;
const LINK_END = 0x07ff;
const MAX_CHAIN = 64;

export const SYSTEM_TYPES = [
  "Motorola 800/900",
  "Motorola VHF/UHF",
  "P25 Manual",
  "P25 Auto",
  "EDACS Standard",
  "EDACS Narrow",
  "LTR",
] as const;
export const MULTI_SITE_MODES = ["Off", "ROAM", "STAT"] as const;
export const TRUNKING_TABLES = ["Normal/Default", "Splinter", "Custom"] as const;
/** 0 Type II, 1..16 = E1P1..E1P16, 17 Custom */
export const FLEET_PRESET_CUSTOM = 17;
export const TG_OBJECT_TALKGROUP = 0;
export const TG_OBJECT_PRIVATE = 1;
export const LCN_COUNT = 32;
export const FLEET_BLOCKS = 8;
/** Highest fleet map block code (S14). */
export const FLEET_BLOCK_MAX = 14;
export const CUSTOM_TABLE_COUNT = 16;
const FREQ_STEP_HZ = 625;
/** The largest custom table step accepted (200 kHz is taken, 200.625 refused). */
export const TABLE_STEP_MAX_HZ = 200_000;

export class TrunkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrunkError";
  }
}

/** One row of a Motorola custom frequency table ("Edit Tables"). */
export interface CustomTable {
  chLo: number;
  chHi: number;
  /** multiple of 625 Hz, at most TABLE_STEP_MAX_HZ */
  stepHz: number;
  offset: number;
  /** multiple of 625 Hz */
  baseHz: number;
}

export interface TrunkSystem {
  /** up to 16 chars */
  tag: string;
  /** index into SYSTEM_TYPES */
  systemType: number;
  audioBoost: boolean;
  /** LTR Auto-HR option */
  ltrAutoHr: boolean;
  /** the "EDACS Narrow Invert" option: bit 7 of R[1]. It applies to EDACS Narrow only; the bit is kept for any type */
  edacsNarrowInvert: boolean;
  /** index into MULTI_SITE_MODES */
  multiSiteMode: number;
  /** 32 LCN frequencies in Hz (multiples of 625); 0 = blank */
  frequenciesHz: number[];
  /** x 100 ms */
  ccDwell: number;
  superTrack: boolean;
  digitalAgc: boolean;
  lockout: boolean;
  nfm: boolean;
  attenuator: boolean;
  /** index into TRUNKING_TABLES */
  trunkingTable: number;
  /** STAT multi site mode: scan all control channels on every pass */
  scanAllControlChannels: boolean;
  roamHigh: number;
  roamLow: number;
  /** Motorola fleet map preset (0 Type II, 1-16 E1P1-E1P16, 17 Custom); null when the system layout has no fleet map */
  fleetPreset: number | null;
  /** Custom fleet map blocks B0..B7 (S00 = 0, S01 = 1, ...); null when there is no fleet map */
  fleetCustom: number[] | null;
  /** 16 custom frequency table rows; null when the system layout has no table area */
  customTables: CustomTable[] | null;
}

export interface Talkgroup {
  tag: string;
  /** 1..20 ascending */
  scanLists: number[];
  favorites: boolean;
  skywarn: boolean;
  priority: boolean;
  lockout: boolean;
  delayEnabled: boolean;
  audioBoost: boolean;
  /** 0 Off, 1 On, 2 Flash */
  backlight: number;
  /** Bit 0x02 of +0x15: 0 Talkgroup, 1 Private. Bit 0x04 is not part of it (seen set in a save after only the LED color was touched); it is preserved. */
  objectType: number;
  /** 0.1 s units */
  delayTenths: number;
  alarm: number;
  ledLatch: boolean;
  ledColor: number;
  ledFlash: boolean;
  /** object index of the system head */
  systemIndex: number;
  talkgroupId: number;
  /** A wildcard: the ID bytes +0x1C..+0x1E are FF FF FF and there is no real ID */
  wildcard: boolean;
}

// -------------------------------------------------------------- object table

function need(image: Uint8Array): void {
  if (image.length !== IMAGE_SIZE) {
    throw new TrunkError(`need a ${IMAGE_SIZE}-byte image, got ${image.length}`);
  }
}

export function tableEntry(image: Uint8Array, index: number): number {
  const o = TABLE_OFFSET + 2 * index;
  return image[o]! | (image[o + 1]! << 8);
}

const kindOf = (entry: number) => entry >> 12;
const isHead = (entry: number) => (entry & HEAD_BIT) !== 0;
const objectOffset = (index: number) => POOL_OFFSET + OBJECT_SIZE * index;

function checkIndex(index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= OBJECT_COUNT) {
    throw new TrunkError(`object index ${index} out of range 0..${OBJECT_COUNT - 1}`);
  }
}

/** Indices of the head object of every trunking system. */
export function listTrunkSystems(image: Uint8Array): number[] {
  need(image);
  const out: number[] = [];
  for (let i = 0; i < OBJECT_COUNT; i++) {
    const e = tableEntry(image, i);
    if (kindOf(e) === KIND_SYSTEM && isHead(e)) out.push(i);
  }
  return out;
}

/** Indices of every trunking talkgroup object. */
export function listTalkgroups(image: Uint8Array): number[] {
  need(image);
  const out: number[] = [];
  for (let i = 0; i < OBJECT_COUNT; i++) {
    const e = tableEntry(image, i);
    if (kindOf(e) === KIND_TALKGROUP && isHead(e)) out.push(i);
  }
  return out;
}

/** The object indices of a system, head first, following the table links. */
export function systemChain(image: Uint8Array, head: number): number[] {
  need(image);
  checkIndex(head);
  const first = tableEntry(image, head);
  if (kindOf(first) !== KIND_SYSTEM || !isHead(first)) {
    throw new TrunkError(`object ${head} is not the head of a trunking system`);
  }
  const chain = [head];
  const seen = new Set(chain);
  let link = first & LINK_MASK;
  while (link !== LINK_END) {
    if (link >= OBJECT_COUNT) throw new TrunkError(`system ${head}: link to object ${link} is out of range`);
    if (seen.has(link)) throw new TrunkError(`system ${head}: object chain loops at ${link}`);
    const e = tableEntry(image, link);
    if (kindOf(e) !== KIND_SYSTEM || isHead(e)) {
      throw new TrunkError(`system ${head}: object ${link} is not a continuation of a system`);
    }
    chain.push(link);
    seen.add(link);
    if (chain.length > MAX_CHAIN) throw new TrunkError(`system ${head}: chain is too long`);
    link = e & LINK_MASK;
  }
  return chain;
}

// ------------------------------------------------------------ system layout

const R_TAG = 0x02;
const R_LCN = 0x13; // 32 x 3 bytes
const R_DWELL = 0x73;
const R_FLAGS = 0x74;
const R_ROAM_HIGH = 0x75;
const R_ROAM_LOW = 0x76;
/** the observed ROAM thresholds when a system becomes Motorola/P25 (they are zero for EDACS/LTR) */
const ROAM_HIGH_DEFAULT = 95;
const ROAM_LOW_DEFAULT = 75;
const R_TABLES = 0x77; // 16 x 12 bytes: chLo(2) chHi(2) step(2) ?(1) offset(2) base(3)
const R_TABLE_STRIDE = 12;
const R_FLEET_PRESET = 0x137;
const R_FLEET_CUSTOM = 0x138;
const R_MIN_LEN = 0x80; // 4 objects
const R_FLEET_LEN = 0x140; // 10 objects

const T_TYPE_MASK = 0x07;
const T_AUDIO_BOOST = 0x08;
const T_LTR_AUTO_HR = 0x10;
const T_EDACS_NARROW_INVERT = 0x80;
const T_MULTI_MASK = 0x60;
const T_MULTI_SHIFT = 5;

const F_SUPER_TRACK = 0x80;
const F_AGC = 0x40;
const F_LOCKOUT = 0x20;
const F_NFM = 0x10;
const F_SCAN_ALL = 0x02;
const F_TABLE_CUSTOM = 0x08;
const F_TABLE_SPLINTER = 0x04;
const F_ATTENUATOR = 0x01;

const typeGroup = (t: number) => (t <= 3 ? 0 : 1);

function readStream(image: Uint8Array, chain: number[]): Uint8Array {
  const r = new Uint8Array(chain.length * OBJECT_SIZE);
  chain.forEach((idx, k) => r.set(image.subarray(objectOffset(idx), objectOffset(idx) + OBJECT_SIZE), k * OBJECT_SIZE));
  return r;
}

function ascii16(b: Uint8Array, off: number): string {
  let s = "";
  for (let i = 0; i < 16; i++) {
    const c = b[off + i]!;
    s += c < 0x80 ? String.fromCharCode(c) : "�";
  }
  return s.replace(/ +$/, "");
}

function checkTag(label: string, s: string): void {
  if (typeof s !== "string" || s.length > 16) {
    throw new TrunkError(`${label} ${JSON.stringify(s)} is longer than 16 characters`);
  }
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x80) throw new TrunkError(`${label} ${JSON.stringify(s)} must be ASCII`);
    if (c < 0x20 || c === 0x7f) throw new TrunkError(`${label} ${JSON.stringify(s)} contains control characters`);
  }
}

function checkInt(label: string, v: unknown, lo: number, hi: number): asserts v is number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) {
    throw new TrunkError(`${label} ${String(v)} out of range ${lo}..${hi}`);
  }
}

const sameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const sameTables = (a: readonly CustomTable[], b: readonly CustomTable[]) =>
  a.length === b.length &&
  a.every(
    (x, i) =>
      x.chLo === b[i]!.chLo &&
      x.chHi === b[i]!.chHi &&
      x.stepHz === b[i]!.stepHz &&
      x.offset === b[i]!.offset &&
      x.baseHz === b[i]!.baseHz,
  );

// ------------------------------------------------------------------- system

export function decodeTrunkSystem(image: Uint8Array, head: number): TrunkSystem {
  const chain = systemChain(image, head);
  if (chain.length * OBJECT_SIZE < R_MIN_LEN) {
    throw new TrunkError(`system ${head}: chain of ${chain.length} objects is too short`);
  }
  const r = readStream(image, chain);
  const t = r[1]!;
  const f = r[R_FLAGS]!;
  const hasFleet = r.length >= R_FLEET_LEN;
  const table = f & F_TABLE_CUSTOM ? 2 : f & F_TABLE_SPLINTER ? 1 : 0;
  return {
    tag: ascii16(r, R_TAG),
    systemType: t & T_TYPE_MASK,
    audioBoost: !!(t & T_AUDIO_BOOST),
    ltrAutoHr: !!(t & T_LTR_AUTO_HR),
    edacsNarrowInvert: !!(t & T_EDACS_NARROW_INVERT),
    multiSiteMode: (t & T_MULTI_MASK) >> T_MULTI_SHIFT,
    frequenciesHz: Array.from({ length: LCN_COUNT }, (_, i) => {
      const o = R_LCN + 3 * i;
      return (r[o]! | (r[o + 1]! << 8) | (r[o + 2]! << 16)) * FREQ_STEP_HZ;
    }),
    ccDwell: r[R_DWELL]!,
    superTrack: !!(f & F_SUPER_TRACK),
    digitalAgc: !!(f & F_AGC),
    lockout: !!(f & F_LOCKOUT),
    nfm: !!(f & F_NFM),
    attenuator: !!(f & F_ATTENUATOR),
    trunkingTable: table,
    scanAllControlChannels: !!(f & F_SCAN_ALL),
    roamHigh: r[R_ROAM_HIGH]!,
    roamLow: r[R_ROAM_LOW]!,
    fleetPreset: hasFleet ? r[R_FLEET_PRESET]! : null,
    fleetCustom: hasFleet ? Array.from(r.subarray(R_FLEET_CUSTOM, R_FLEET_CUSTOM + FLEET_BLOCKS)) : null,
    customTables: hasFleet
      ? Array.from({ length: CUSTOM_TABLE_COUNT }, (_, i) => {
          const o = R_TABLES + R_TABLE_STRIDE * i;
          return {
            chLo: r[o]! | (r[o + 1]! << 8),
            chHi: r[o + 2]! | (r[o + 3]! << 8),
            stepHz: (r[o + 4]! | (r[o + 5]! << 8)) * FREQ_STEP_HZ,
            offset: r[o + 7]! | (r[o + 8]! << 8),
            baseHz: (r[o + 9]! | (r[o + 10]! << 8) | (r[o + 11]! << 16)) * FREQ_STEP_HZ,
          };
        })
      : null,
  };
}

/** Objects in a Motorola/P25 system chain and in an EDACS/LTR chain. */
export const CHAIN_MOTOROLA = 10;
export const CHAIN_EDACS = 4;
const FREE_ENTRY = 0xffff;

/** Free object indices, lowest first (table entry FFFF). */
export function freeIndices(image: Uint8Array): number[] {
  need(image);
  const out: number[] = [];
  for (let i = 0; i < OBJECT_COUNT; i++) if (tableEntry(image, i) === FREE_ENTRY) out.push(i);
  return out;
}

export function setTableEntry(image: Uint8Array, index: number, entry: number): void {
  image[TABLE_OFFSET + 2 * index] = entry & 0xff;
  image[TABLE_OFFSET + 2 * index + 1] = entry >> 8;
}

/** Free an object, as observed: table entry FFFF and the 32 bytes zeroed. */
export function clearObject(image: Uint8Array, index: number): void {
  setTableEntry(image, index, FREE_ENTRY);
  image.fill(0, objectOffset(index), objectOffset(index) + OBJECT_SIZE);
}

/** Table entries for a system chain: head (kind 2, head bit) linking down the list, last = end. */
export function chainEntries(chain: number[]): number[] {
  return chain.map((_, k) => 0x2000 | (k === 0 ? HEAD_BIT : 0) | (chain[k + 1] ?? LINK_END));
}

/** Write a logical stream across a chain of objects and set its table entries. */
export function writeSystem(image: Uint8Array, chain: number[], stream: Uint8Array): void {
  const entries = chainEntries(chain);
  chain.forEach((idx, k) => {
    setTableEntry(image, idx, entries[k]!);
    image.set(stream.subarray(k * OBJECT_SIZE, (k + 1) * OBJECT_SIZE), objectOffset(idx));
  });
}

/**
 * Resize a system's chain as observed on a type change across families: the head
 * stays, the other objects are freed, and the new continuation objects come from the lowest free
 * indices. The logical stream is kept (cut short when shrinking, zero-filled when growing).
 */
export function reallocateSystem(image: Uint8Array, head: number, newLen: number): Uint8Array {
  const chain = systemChain(image, head);
  if (chain.length === newLen) return image;
  const old = readStream(image, chain);
  const out = Uint8Array.from(image);
  for (const idx of chain.slice(1)) clearObject(out, idx);
  const free = freeIndices(out);
  if (free.length < newLen - 1) throw new TrunkError(`system ${head}: not enough free object slots (${free.length} free, ${newLen - 1} needed)`);
  const stream = new Uint8Array(newLen * OBJECT_SIZE);
  stream.set(old.subarray(0, stream.length));
  writeSystem(out, [head, ...free.slice(0, newLen - 1)], stream);
  return out;
}

/** Return a copy of `image` with `cfg` written over the system whose head is `head`. */
export function encodeTrunkSystem(cfg: TrunkSystem, image0: Uint8Array, head: number): Uint8Array {
  let image = image0;
  // A type change across the Motorola/P25 <-> EDACS/LTR boundary resizes the chain first.
  const start = decodeTrunkSystem(image, head);
  if (
    cfg.systemType !== start.systemType &&
    Number.isInteger(cfg.systemType) &&
    cfg.systemType >= 0 &&
    cfg.systemType < SYSTEM_TYPES.length &&
    typeGroup(cfg.systemType) !== typeGroup(start.systemType)
  ) {
    const grow = typeGroup(cfg.systemType) === 0;
    image = reallocateSystem(image, head, grow ? CHAIN_MOTOROLA : CHAIN_EDACS);
    const after = decodeTrunkSystem(image, head);
    // Such a change rewrites the ROAM thresholds; values the caller set itself are kept.
    const roamHigh = cfg.roamHigh === start.roamHigh ? (grow ? ROAM_HIGH_DEFAULT : 0) : cfg.roamHigh;
    const roamLow = cfg.roamLow === start.roamLow ? (grow ? ROAM_LOW_DEFAULT : 0) : cfg.roamLow;
    cfg = grow
      ? { ...cfg, roamHigh, roamLow, fleetPreset: cfg.fleetPreset ?? after.fleetPreset, fleetCustom: cfg.fleetCustom ?? after.fleetCustom, customTables: cfg.customTables ?? after.customTables }
      : { ...cfg, roamHigh, roamLow, fleetPreset: null, fleetCustom: null, customTables: null };
  }
  const chain = systemChain(image, head);
  const before = decodeTrunkSystem(image, head);
  const r = readStream(image, chain);
  const orig = Uint8Array.from(r);
  const label = `system ${head}`;

  if (!Array.isArray(cfg.frequenciesHz) || cfg.frequenciesHz.length !== LCN_COUNT) {
    throw new TrunkError(`${label}: frequenciesHz needs ${LCN_COUNT} entries`);
  }

  if (cfg.tag !== before.tag) {
    checkTag(`${label} tag`, cfg.tag);
    const padded = cfg.tag.padEnd(16, " ");
    for (let i = 0; i < 16; i++) r[R_TAG + i] = padded.charCodeAt(i);
  }

  if (cfg.systemType !== before.systemType) {
    checkInt(`${label} systemType`, cfg.systemType, 0, SYSTEM_TYPES.length - 1);
    r[1] = (r[1]! & ~T_TYPE_MASK & 0xff) | cfg.systemType;
  }
  const setBit = (off: number, mask: number, on: boolean) => {
    r[off] = on ? r[off]! | mask : r[off]! & ~mask & 0xff;
  };
  if (cfg.audioBoost !== before.audioBoost) setBit(1, T_AUDIO_BOOST, cfg.audioBoost);
  if (cfg.ltrAutoHr !== before.ltrAutoHr) setBit(1, T_LTR_AUTO_HR, cfg.ltrAutoHr);
  if (cfg.edacsNarrowInvert !== before.edacsNarrowInvert) setBit(1, T_EDACS_NARROW_INVERT, cfg.edacsNarrowInvert);
  if (cfg.multiSiteMode !== before.multiSiteMode) {
    checkInt(`${label} multiSiteMode`, cfg.multiSiteMode, 0, MULTI_SITE_MODES.length - 1);
    r[1] = (r[1]! & ~T_MULTI_MASK & 0xff) | (cfg.multiSiteMode << T_MULTI_SHIFT);
  }

  for (let i = 0; i < LCN_COUNT; i++) {
    const hz = cfg.frequenciesHz[i]!;
    if (hz === before.frequenciesHz[i]) continue;
    if (typeof hz !== "number" || !Number.isInteger(hz) || hz < 0 || hz % FREQ_STEP_HZ !== 0) {
      throw new TrunkError(`${label} LCN ${i + 1} frequency ${String(hz)} must be a multiple of ${FREQ_STEP_HZ} Hz`);
    }
    const raw = hz / FREQ_STEP_HZ;
    if (raw > 0xffffff) throw new TrunkError(`${label} LCN ${i + 1} frequency ${hz} is too large`);
    const o = R_LCN + 3 * i;
    r[o] = raw & 0xff;
    r[o + 1] = (raw >> 8) & 0xff;
    r[o + 2] = raw >> 16;
  }

  if (cfg.ccDwell !== before.ccDwell) {
    checkInt(`${label} ccDwell`, cfg.ccDwell, 0, 255);
    r[R_DWELL] = cfg.ccDwell;
  }
  if (cfg.superTrack !== before.superTrack) setBit(R_FLAGS, F_SUPER_TRACK, cfg.superTrack);
  if (cfg.digitalAgc !== before.digitalAgc) setBit(R_FLAGS, F_AGC, cfg.digitalAgc);
  if (cfg.lockout !== before.lockout) setBit(R_FLAGS, F_LOCKOUT, cfg.lockout);
  if (cfg.nfm !== before.nfm) setBit(R_FLAGS, F_NFM, cfg.nfm);
  if (cfg.attenuator !== before.attenuator) setBit(R_FLAGS, F_ATTENUATOR, cfg.attenuator);
  if (cfg.scanAllControlChannels !== before.scanAllControlChannels) {
    setBit(R_FLAGS, F_SCAN_ALL, cfg.scanAllControlChannels);
  }
  if (cfg.trunkingTable !== before.trunkingTable) {
    checkInt(`${label} trunkingTable`, cfg.trunkingTable, 0, TRUNKING_TABLES.length - 1);
    setBit(R_FLAGS, F_TABLE_SPLINTER, cfg.trunkingTable === 1);
    setBit(R_FLAGS, F_TABLE_CUSTOM, cfg.trunkingTable === 2);
  }
  if (cfg.roamHigh !== before.roamHigh) {
    checkInt(`${label} roamHigh`, cfg.roamHigh, 0, 255);
    r[R_ROAM_HIGH] = cfg.roamHigh;
  }
  if (cfg.roamLow !== before.roamLow) {
    checkInt(`${label} roamLow`, cfg.roamLow, 0, 255);
    r[R_ROAM_LOW] = cfg.roamLow;
  }

  if (cfg.fleetPreset !== before.fleetPreset) {
    if (before.fleetPreset === null) throw new TrunkError(`${label} has no fleet map in this layout`);
    checkInt(`${label} fleetPreset`, cfg.fleetPreset, 0, FLEET_PRESET_CUSTOM);
    r[R_FLEET_PRESET] = cfg.fleetPreset;
  }
  const bc = before.fleetCustom;
  const cc = cfg.fleetCustom;
  if (bc === null ? cc !== null : cc === null || !sameNumbers(cc, bc)) {
    if (bc === null) throw new TrunkError(`${label} has no fleet map in this layout`);
    if (cc === null || !Array.isArray(cc) || cc.length !== FLEET_BLOCKS) {
      throw new TrunkError(`${label} fleetCustom needs ${FLEET_BLOCKS} entries`);
    }
    cc.forEach((v, i) => {
      if (v === bc[i]) return;
      checkInt(`${label} fleetCustom[${i}]`, v, 0, FLEET_BLOCK_MAX);
      r[R_FLEET_CUSTOM + i] = v;
    });
  }

  const bt = before.customTables;
  const ct = cfg.customTables;
  if (bt === null ? ct !== null : ct === null || !sameTables(ct, bt)) {
    if (bt === null) throw new TrunkError(`${label} has no custom table area in this layout`);
    if (ct === null || !Array.isArray(ct) || ct.length !== CUSTOM_TABLE_COUNT) {
      throw new TrunkError(`${label} customTables needs ${CUSTOM_TABLE_COUNT} entries`);
    }
    ct.forEach((row, i) => {
      const old = bt[i]!;
      const o = R_TABLES + R_TABLE_STRIDE * i;
      const name = `${label} customTables[${i}]`;
      if (row.chLo !== old.chLo) {
        checkInt(`${name}.chLo`, row.chLo, 0, 0xffff);
        r[o] = row.chLo & 0xff;
        r[o + 1] = row.chLo >> 8;
      }
      if (row.chHi !== old.chHi) {
        checkInt(`${name}.chHi`, row.chHi, 0, 0xffff);
        r[o + 2] = row.chHi & 0xff;
        r[o + 3] = row.chHi >> 8;
      }
      if (row.stepHz !== old.stepHz) {
        const s = row.stepHz;
        if (!Number.isInteger(s) || s < 0 || s % FREQ_STEP_HZ !== 0 || s > TABLE_STEP_MAX_HZ) {
          throw new TrunkError(`${name}.stepHz ${String(s)} must be a multiple of ${FREQ_STEP_HZ} Hz up to ${TABLE_STEP_MAX_HZ}`);
        }
        r[o + 4] = (s / FREQ_STEP_HZ) & 0xff;
        r[o + 5] = (s / FREQ_STEP_HZ) >> 8;
      }
      if (row.offset !== old.offset) {
        checkInt(`${name}.offset`, row.offset, 0, 0xffff);
        r[o + 7] = row.offset & 0xff;
        r[o + 8] = row.offset >> 8;
      }
      if (row.baseHz !== old.baseHz) {
        const b = row.baseHz;
        if (!Number.isInteger(b) || b < 0 || b % FREQ_STEP_HZ !== 0 || b / FREQ_STEP_HZ > 0xffffff) {
          throw new TrunkError(`${name}.baseHz ${String(b)} must be a multiple of ${FREQ_STEP_HZ} Hz`);
        }
        const raw = b / FREQ_STEP_HZ;
        r[o + 9] = raw & 0xff;
        r[o + 10] = (raw >> 8) & 0xff;
        r[o + 11] = raw >> 16;
      }
    });
  }

  const out = Uint8Array.from(image);
  chain.forEach((idx, k) => {
    for (let i = 0; i < OBJECT_SIZE; i++) {
      const v = r[k * OBJECT_SIZE + i]!;
      if (v !== orig[k * OBJECT_SIZE + i]) out[objectOffset(idx) + i] = v;
    }
  });
  return out;
}

// ---------------------------------------------------------------- talkgroup

const G_LISTS = 1; // +1 lists 1-8, +2 lists 9-16, +3 lists 17-20 / Favorites / Skywarn
const G_TAG = 4;
const G_FLAGS = 0x15;
const G_ALERT = 0x16;
const G_DELAY = 0x17;
const G_SYSTEM = 0x1a;

/**
 * The system index of a talkgroup that belongs to no system: the scanner writes it for a talkgroup ID added from its
 * front panel (a wildcard named "ID: Wildcard"; seen 2026-12-21). It is not an object, so no system has it.
 */
export const NO_SYSTEM = 0xffff;
const G_ID = 0x1c;

function talkgroupBytes(image: Uint8Array, index: number): Uint8Array {
  need(image);
  checkIndex(index);
  const e = tableEntry(image, index);
  if (kindOf(e) !== KIND_TALKGROUP || !isHead(e)) {
    throw new TrunkError(`object ${index} is not a trunking talkgroup`);
  }
  return image.subarray(objectOffset(index), objectOffset(index) + OBJECT_SIZE);
}

export function decodeTalkgroup(image: Uint8Array, index: number): Talkgroup {
  const r = talkgroupBytes(image, index);
  const w0 = r[G_LISTS]! | (r[G_LISTS + 1]! << 8);
  const w1 = r[G_LISTS + 2]!;
  const fa = r[G_FLAGS]!;
  const al = r[G_ALERT]!;
  const scanLists: number[] = [];
  for (let i = 0; i < 16; i++) if ((w0 >> i) & 1) scanLists.push(i + 1);
  for (let i = 0; i < 4; i++) if ((w1 >> i) & 1) scanLists.push(17 + i);
  return {
    tag: ascii16(r, G_TAG),
    scanLists,
    favorites: !!(w1 & 0x10),
    skywarn: !!(w1 & 0x20),
    priority: !!(fa & 0x01),
    lockout: !!(fa & 0x20),
    delayEnabled: !!(fa & 0x40),
    audioBoost: !!(fa & 0x80),
    backlight: (fa >> 3) & 3,
    objectType: (fa >> 1) & 1,
    delayTenths: r[G_DELAY]!,
    alarm: al & 7,
    ledLatch: !!(al & 0x08),
    ledColor: (al >> 4) & 7,
    ledFlash: !!(al & 0x80),
    systemIndex: r[G_SYSTEM]! | (r[G_SYSTEM + 1]! << 8),
    talkgroupId: r[G_ID]! | (r[G_ID + 1]! << 8),
    wildcard: r[G_ID] === 0xff && r[G_ID + 1] === 0xff && r[G_ID + 2] === 0xff,
  };
}

/** Return a copy of `image` with `tg` written over talkgroup object `index`. */
export function encodeTalkgroup(tg: Talkgroup, image: Uint8Array, index: number): Uint8Array {
  const base = talkgroupBytes(image, index);
  const before = decodeTalkgroup(image, index);
  const r = Uint8Array.from(base);
  const label = `talkgroup ${index}`;

  if (tg.tag !== before.tag) {
    checkTag(`${label} tag`, tg.tag);
    const padded = tg.tag.padEnd(16, " ");
    for (let i = 0; i < 16; i++) r[G_TAG + i] = padded.charCodeAt(i);
  }

  const lists = [...tg.scanLists];
  if (!sameNumbers(lists, before.scanLists) || tg.favorites !== before.favorites || tg.skywarn !== before.skywarn) {
    const bad = lists.filter((n) => !Number.isInteger(n) || n < 1 || n > 20);
    if (bad.length) throw new TrunkError(`${label}: scan lists out of range 1..20: ${bad.join(",")}`);
    let w0 = 0;
    let w1 = base[G_LISTS + 2]! & 0xc0;
    for (const n of lists) {
      if (n <= 16) w0 |= 1 << (n - 1);
      else w1 |= 1 << (n - 17);
    }
    if (tg.favorites) w1 |= 0x10;
    if (tg.skywarn) w1 |= 0x20;
    r[G_LISTS] = w0 & 0xff;
    r[G_LISTS + 1] = w0 >> 8;
    r[G_LISTS + 2] = w1;
  }

  const bit = (off: number, mask: number, on: boolean) => {
    r[off] = on ? r[off]! | mask : r[off]! & ~mask & 0xff;
  };
  if (tg.priority !== before.priority) bit(G_FLAGS, 0x01, tg.priority);
  if (tg.lockout !== before.lockout) bit(G_FLAGS, 0x20, tg.lockout);
  if (tg.delayEnabled !== before.delayEnabled) bit(G_FLAGS, 0x40, tg.delayEnabled);
  if (tg.audioBoost !== before.audioBoost) bit(G_FLAGS, 0x80, tg.audioBoost);
  if (tg.backlight !== before.backlight) {
    checkInt(`${label} backlight`, tg.backlight, 0, 3);
    r[G_FLAGS] = (r[G_FLAGS]! & ~0x18 & 0xff) | (tg.backlight << 3);
  }
  if (tg.objectType !== before.objectType) {
    checkInt(`${label} objectType`, tg.objectType, 0, 1);
    r[G_FLAGS] = (r[G_FLAGS]! & ~0x02 & 0xff) | (tg.objectType << 1);
  }
  if (tg.delayTenths !== before.delayTenths) {
    checkInt(`${label} delayTenths`, tg.delayTenths, 0, 255);
    r[G_DELAY] = tg.delayTenths;
  }
  if (tg.alarm !== before.alarm) {
    checkInt(`${label} alarm`, tg.alarm, 0, 7);
    r[G_ALERT] = (r[G_ALERT]! & ~0x07 & 0xff) | tg.alarm;
  }
  if (tg.ledLatch !== before.ledLatch) bit(G_ALERT, 0x08, tg.ledLatch);
  if (tg.ledColor !== before.ledColor) {
    checkInt(`${label} ledColor`, tg.ledColor, 0, 7);
    r[G_ALERT] = (r[G_ALERT]! & ~0x70 & 0xff) | (tg.ledColor << 4);
  }
  if (tg.ledFlash !== before.ledFlash) bit(G_ALERT, 0x80, tg.ledFlash);
  if (tg.systemIndex !== before.systemIndex) {
    checkInt(`${label} systemIndex`, tg.systemIndex, 0, OBJECT_COUNT - 1);
    r[G_SYSTEM] = tg.systemIndex & 0xff;
    r[G_SYSTEM + 1] = tg.systemIndex >> 8;
  }
  if (tg.wildcard !== before.wildcard) {
    if (tg.wildcard) {
      r[G_ID] = r[G_ID + 1] = r[G_ID + 2] = 0xff;
    } else {
      checkInt(`${label} talkgroupId`, tg.talkgroupId, 0, 0xffff);
      r[G_ID] = tg.talkgroupId & 0xff;
      r[G_ID + 1] = tg.talkgroupId >> 8;
      r[G_ID + 2] = 0;
    }
  } else if (tg.talkgroupId !== before.talkgroupId) {
    if (tg.wildcard) throw new TrunkError(`${label}: a wildcard has no ID to change`);
    checkInt(`${label} talkgroupId`, tg.talkgroupId, 0, 0xffff);
    r[G_ID] = tg.talkgroupId & 0xff;
    r[G_ID + 1] = tg.talkgroupId >> 8;
  }

  const out = Uint8Array.from(image);
  out.set(r, objectOffset(index));
  return out;
}
