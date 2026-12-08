// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Adding, duplicating and deleting objects (docs/radios/psr500/memory-map.md, "Object table and chains").
 *
 * Rules observed in saved images, byte for byte:
 *  - a new or duplicated conventional channel or talkgroup takes the lowest free object index;
 *  - a duplicate is a copy of the record except that its hit count starts at 0;
 *  - a new or duplicated trunking system takes the highest free indices (head highest, the chain
 *    linking down): ten for Motorola/P25, four for EDACS/LTR. A duplicate does not copy the talkgroups;
 *  - a delete sets the table entries to FFFF and zeroes the objects, and deleting a system also
 *    deletes its talkgroups.
 *
 * Every function returns a new image and never changes its input. Duplicating a search object or
 * sweeper has no observed behavior to follow; it copies the chain
 * to the two lowest free slots.
 */
import { IMAGE_SIZE } from "./transport";
import {
  type Conventional,
  RECORD_SIZE,
  decodeConventional,
  encodeConventional,
} from "./conventional";
import {
  CHAIN_EDACS,
  CHAIN_MOTOROLA,
  OBJECT_COUNT,
  OBJECT_SIZE,
  POOL_OFFSET,
  type Talkgroup,
  type TrunkSystem,
  clearObject,
  decodeTalkgroup,
  decodeTrunkSystem,
  encodeTalkgroup,
  encodeTrunkSystem,
  freeIndices,
  listTalkgroups,
  setTableEntry,
  systemChain,
  tableEntry,
  writeSystem,
} from "./trunking";
import {
  KIND_SEARCH,
  KIND_SWEEPER,
  SEARCH_CHAIN,
  type SearchObject,
  type Sweeper,
  defaultLimitSearchStream,
  defaultServiceSearchStream,
  defaultSweeperStream,
  encodeSearchObject,
  encodeSweeper,
  readSearchStream,
  searchChain,
  writeSearchChain,
} from "./search";

export class ObjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ObjectError";
  }
}

const ENTRY_CONVENTIONAL = 0x0fff;
const ENTRY_TALKGROUP = 0x1fff;
const offset = (i: number) => POOL_OFFSET + OBJECT_SIZE * i;

function need(image: Uint8Array): void {
  if (image.length !== IMAGE_SIZE) throw new ObjectError(`need a ${IMAGE_SIZE}-byte image, got ${image.length}`);
}

function lowestFree(image: Uint8Array): number {
  const i = freeIndices(image)[0];
  if (i === undefined) throw new ObjectError("There are no free object slots left.");
  return i;
}

const spaces = (n: number) => new Uint8Array(n).fill(0x20);

// ------------------------------------------------------------- conventional

/** A new channel, as observed: list 01, digital AGC, delay on 2.0 s, AUTO with SuperTrack. */
export function defaultConventionalRecord(): Uint8Array {
  const r = new Uint8Array(RECORD_SIZE);
  r[1] = 0x01;
  r.set(spaces(16), 4);
  r[0x15] = 0x42;
  r[0x17] = 0x14;
  r[0x1d] = 0x83;
  return r;
}

export const defaultConventional = (): Conventional => decodeConventional(defaultConventionalRecord());

function entryIs(image: Uint8Array, index: number, entry: number, what: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= OBJECT_COUNT) throw new ObjectError(`object ${index} is out of range`);
  if (tableEntry(image, index) !== entry) throw new ObjectError(`object ${index} is not a ${what}`);
}

export function addConventional(image: Uint8Array, rec: Conventional = defaultConventional()): { image: Uint8Array; index: number } {
  need(image);
  const index = lowestFree(image);
  const out = Uint8Array.from(image);
  setTableEntry(out, index, ENTRY_CONVENTIONAL);
  out.set(encodeConventional(rec, defaultConventionalRecord()), offset(index));
  return { image: out, index };
}

/** Hit count, LE16, at the same place in every kind of object (the head object of a chain). */
const HIT_COUNT = 0x18;

const clearHits = (out: Uint8Array, index: number) => void out.fill(0, offset(index) + HIT_COUNT, offset(index) + HIT_COUNT + 2);

export function duplicateConventional(image: Uint8Array, n: number): { image: Uint8Array; index: number } {
  need(image);
  entryIs(image, n, ENTRY_CONVENTIONAL, "conventional channel");
  const index = lowestFree(image);
  const out = Uint8Array.from(image);
  setTableEntry(out, index, ENTRY_CONVENTIONAL);
  out.set(image.subarray(offset(n), offset(n) + OBJECT_SIZE), offset(index));
  clearHits(out, index);
  return { image: out, index };
}

export function deleteConventional(image: Uint8Array, n: number): Uint8Array {
  need(image);
  entryIs(image, n, ENTRY_CONVENTIONAL, "conventional channel");
  const out = Uint8Array.from(image);
  clearObject(out, n);
  return out;
}

// ----------------------------------------------------------------- order

/**
 * Changing the order of channels or of talkgroups. This is not something the other editor was seen
 * doing: it is the plain reading of "object index order" (the order the Scanlist mapping tab shows), by
 * exchanging two records. Each keeps its own settings, hit count and scan lists; nothing else refers to
 * a channel's or talkgroup's own index.
 */

/** Swaps two channels or two talkgroups (both of the same kind). */
export function swapObjects(image: Uint8Array, a: number, b: number): Uint8Array {
  need(image);
  if (a === b) throw new ObjectError("Choose two different objects.");
  const kind = tableEntry(image, a);
  if (kind !== ENTRY_CONVENTIONAL && kind !== ENTRY_TALKGROUP) throw new ObjectError(`object ${a} is not a channel or a talkgroup`);
  entryIs(image, b, kind, kind === ENTRY_CONVENTIONAL ? "conventional channel" : "trunking talkgroup");
  const out = Uint8Array.from(image);
  out.set(image.subarray(offset(a), offset(a) + OBJECT_SIZE), offset(b));
  out.set(image.subarray(offset(b), offset(b) + OBJECT_SIZE), offset(a));
  return out;
}

/**
 * The object next to `index` in object order, before (-1) or after (1): among the channels, or among
 * the talkgroups of the same system. Null at the first or last one.
 */
export function neighborOf(image: Uint8Array, index: number, direction: -1 | 1): number | null {
  need(image);
  const kind = tableEntry(image, index);
  if (kind !== ENTRY_CONVENTIONAL && kind !== ENTRY_TALKGROUP) throw new ObjectError(`object ${index} is not a channel or a talkgroup`);
  const system = kind === ENTRY_TALKGROUP ? decodeTalkgroup(image, index).systemIndex : -1;
  for (let i = index + direction; i >= 0 && i < OBJECT_COUNT; i += direction) {
    if (tableEntry(image, i) !== kind) continue;
    if (kind === ENTRY_TALKGROUP && decodeTalkgroup(image, i).systemIndex !== system) continue;
    return i;
  }
  return null;
}

/** Moves a channel or talkgroup one place earlier (-1) or later (1) by swapping with its neighbor; null when it is already at that end. */
export function moveObject(image: Uint8Array, index: number, direction: -1 | 1): { image: Uint8Array; index: number } | null {
  const other = neighborOf(image, index, direction);
  return other === null ? null : { image: swapObjects(image, index, other), index: other };
}

// --------------------------------------------------------------- talkgroups

/** A new talkgroup, as observed: list 01, delay on 2.0 s, Talkgroup type. */
export function defaultTalkgroupRecord(systemIndex: number): Uint8Array {
  const r = new Uint8Array(RECORD_SIZE);
  r[0] = 0x01;
  r[1] = 0x01;
  r.set(spaces(16), 4);
  r[0x15] = 0x40;
  r[0x17] = 0x14;
  r[0x1a] = systemIndex & 0xff;
  r[0x1b] = systemIndex >> 8;
  return r;
}

function requireSystem(image: Uint8Array, head: number): void {
  systemChain(image, head); // throws unless it is a real system head
}

export function defaultTalkgroup(image: Uint8Array, systemIndex: number): Talkgroup {
  requireSystem(image, systemIndex);
  const out = Uint8Array.from(image);
  const index = lowestFree(out);
  setTableEntry(out, index, ENTRY_TALKGROUP);
  out.set(defaultTalkgroupRecord(systemIndex), offset(index));
  return decodeTalkgroup(out, index);
}

export function addTalkgroup(image: Uint8Array, tg: Talkgroup): { image: Uint8Array; index: number } {
  need(image);
  requireSystem(image, tg.systemIndex);
  const index = lowestFree(image);
  const out = Uint8Array.from(image);
  setTableEntry(out, index, ENTRY_TALKGROUP);
  out.set(defaultTalkgroupRecord(tg.systemIndex), offset(index));
  return { image: encodeTalkgroup(tg, out, index), index };
}

export function duplicateTalkgroup(image: Uint8Array, i: number): { image: Uint8Array; index: number } {
  need(image);
  entryIs(image, i, ENTRY_TALKGROUP, "trunking talkgroup");
  const index = lowestFree(image);
  const out = Uint8Array.from(image);
  setTableEntry(out, index, ENTRY_TALKGROUP);
  out.set(image.subarray(offset(i), offset(i) + OBJECT_SIZE), offset(index));
  clearHits(out, index);
  return { image: out, index };
}

export function deleteTalkgroup(image: Uint8Array, i: number): Uint8Array {
  need(image);
  entryIs(image, i, ENTRY_TALKGROUP, "trunking talkgroup");
  const out = Uint8Array.from(image);
  clearObject(out, i);
  return out;
}

/** The selected talkgroup objects as a list, refusing an empty or repeated selection. */
function talkgroupSelection(image: Uint8Array, indices: readonly number[]): number[] {
  const picked = [...indices];
  if (picked.length === 0) throw new ObjectError("Select at least one talkgroup.");
  if (new Set(picked).size !== picked.length) throw new ObjectError("A talkgroup is selected more than once.");
  for (const i of picked) entryIs(image, i, ENTRY_TALKGROUP, "trunking talkgroup");
  return picked;
}

/**
 * Copy talkgroups to another system: each selected talkgroup is duplicated, in order,
 * into the lowest free slot with every byte the same except its system link (+0x1A).
 */
export function copyTalkgroups(image: Uint8Array, indices: readonly number[], systemIndex: number): { image: Uint8Array; indices: number[] } {
  need(image);
  const picked = talkgroupSelection(image, indices);
  requireSystem(image, systemIndex);
  const free = freeIndices(image);
  if (free.length < picked.length) throw new ObjectError(`Copying ${picked.length} talkgroups needs ${picked.length} free slots; ${free.length} are free.`);
  const out = Uint8Array.from(image);
  const made = free.slice(0, picked.length);
  picked.forEach((src, k) => {
    const dst = made[k]!;
    setTableEntry(out, dst, ENTRY_TALKGROUP);
    out.set(image.subarray(offset(src), offset(src) + OBJECT_SIZE), offset(dst));
    out[offset(dst) + 0x1a] = systemIndex & 0xff;
    out[offset(dst) + 0x1b] = systemIndex >> 8;
  });
  return { image: out, indices: made };
}

/** Move talkgroups to a different system: only each object's system link changes. */
export function moveTalkgroups(image: Uint8Array, indices: readonly number[], systemIndex: number): Uint8Array {
  need(image);
  const picked = talkgroupSelection(image, indices);
  requireSystem(image, systemIndex);
  const out = Uint8Array.from(image);
  for (const i of picked) {
    if (decodeTalkgroup(image, i).systemIndex === systemIndex) throw new ObjectError(`Talkgroup ${i} is already in system ${systemIndex}.`);
    out[offset(i) + 0x1a] = systemIndex & 0xff;
    out[offset(i) + 0x1b] = systemIndex >> 8;
  }
  return out;
}

/**
 * Renumber talkgroups: the selected objects, in the order given, move to consecutive
 * object indexes from `first`. The bytes are copied unchanged, the old slot is zeroed and its table entry freed.
 * Every target slot must be free (what should happen to an occupied one was not observed).
 */
export function renumberTalkgroups(image: Uint8Array, indices: readonly number[], first: number): { image: Uint8Array; indices: number[] } {
  need(image);
  const picked = talkgroupSelection(image, indices);
  if (!Number.isInteger(first) || first < 0 || first + picked.length > OBJECT_COUNT) {
    throw new ObjectError(`The first object ID must leave room for ${picked.length} objects within 0..${OBJECT_COUNT - 1}.`);
  }
  const targets = picked.map((_, k) => first + k);
  const free = new Set(freeIndices(image));
  const busy = targets.find((t) => !free.has(t));
  if (busy !== undefined) throw new ObjectError(`Object ${busy} is not free, so the talkgroups cannot be renumbered onto it.`);
  const out = Uint8Array.from(image);
  picked.forEach((src, k) => {
    const dst = targets[k]!;
    setTableEntry(out, dst, ENTRY_TALKGROUP);
    out.set(image.subarray(offset(src), offset(src) + OBJECT_SIZE), offset(dst));
  });
  for (const src of picked) clearObject(out, src);
  return { image: out, indices: targets };
}

/**
 * Writes previously copied talkgroup records into the lowest free slots of `systemIndex`, in order, with every
 * byte kept except the system link (+0x1A). The records may come from another image or from objects that were
 * since deleted (cut). The stored bytes are kept.
 */
export function pasteTalkgroups(image: Uint8Array, records: readonly Uint8Array[], systemIndex: number): { image: Uint8Array; indices: number[] } {
  need(image);
  if (records.length === 0) throw new ObjectError("There is nothing to paste.");
  for (const r of records) if (r.length !== OBJECT_SIZE || r[0] !== 0x01) throw new ObjectError("That is not a talkgroup record.");
  requireSystem(image, systemIndex);
  const free = freeIndices(image);
  if (free.length < records.length) throw new ObjectError(`Pasting ${records.length} talkgroups needs ${records.length} free slots; ${free.length} are free.`);
  const out = Uint8Array.from(image);
  const made = free.slice(0, records.length);
  records.forEach((r, k) => {
    const dst = made[k]!;
    setTableEntry(out, dst, ENTRY_TALKGROUP);
    out.set(r, offset(dst));
    out[offset(dst) + 0x1a] = systemIndex & 0xff;
    out[offset(dst) + 0x1b] = systemIndex >> 8;
  });
  return { image: out, indices: made };
}

// ------------------------------------------------------------------ systems

/** A new system, as observed (Motorola 800/900): 320 bytes, Super Track and AGC on, ROAM 95/75. */
export function defaultSystemStream(): Uint8Array {
  const r = new Uint8Array(CHAIN_MOTOROLA * OBJECT_SIZE);
  r[0] = 0x02;
  r.set(spaces(16), 2);
  r[0x74] = 0xc0;
  r[0x75] = 0x5f;
  r[0x76] = 0x4b;
  return r;
}

/** The `n` highest free indices, head first (descending). */
function topFree(image: Uint8Array, n: number): number[] {
  const free = freeIndices(image);
  if (free.length < n) throw new ObjectError(`A new system needs ${n} free object slots; ${free.length} are free.`);
  return free.slice(-n).reverse();
}

/** EDACS (4, 5) and LTR (6) systems are four objects long; Motorola and P25 are ten. */
const isShortSystem = (type: number) => type >= 4 && type <= 6;

/** A new EDACS/LTR system: the first four objects of the default stream, ROAM thresholds zero. */
function defaultShortStream(type: number): Uint8Array {
  const r = defaultSystemStream().slice(0, CHAIN_EDACS * OBJECT_SIZE);
  r[1] = type;
  r[0x75] = 0;
  r[0x76] = 0;
  return r;
}

export function defaultTrunkSystem(): TrunkSystem {
  const img = new Uint8Array(IMAGE_SIZE);
  img.fill(0xff, 0x980, 0x1800);
  const chain = Array.from({ length: CHAIN_MOTOROLA }, (_, k) => OBJECT_COUNT - 1 - k);
  writeSystem(img, chain, defaultSystemStream());
  return decodeTrunkSystem(img, chain[0]!);
}

export function addTrunkSystem(image: Uint8Array, sys: TrunkSystem = defaultTrunkSystem()): { image: Uint8Array; head: number } {
  need(image);
  // The chain is allocated for the chosen type: four objects for EDACS/LTR
  // (confirmed byte for byte for EDACS Standard), ten otherwise, always from the top of the pool.
  const short = isShortSystem(sys.systemType);
  const chain = topFree(image, short ? CHAIN_EDACS : CHAIN_MOTOROLA);
  const out = Uint8Array.from(image);
  writeSystem(out, chain, short ? defaultShortStream(sys.systemType) : defaultSystemStream());
  return { image: encodeTrunkSystem(short ? { ...sys, roamHigh: 0, roamLow: 0, fleetPreset: null, fleetCustom: null, customTables: null } : sys, out, chain[0]!), head: chain[0]! };
}

/** Copies the system's own bytes into a new chain. Talkgroups are not copied (as observed). */
export function duplicateTrunkSystem(image: Uint8Array, head: number): { image: Uint8Array; head: number } {
  need(image);
  const src = systemChain(image, head);
  const chain = topFree(image, src.length);
  const stream = new Uint8Array(src.length * OBJECT_SIZE);
  src.forEach((idx, k) => stream.set(image.subarray(offset(idx), offset(idx) + OBJECT_SIZE), k * OBJECT_SIZE));
  const out = Uint8Array.from(image);
  writeSystem(out, chain, stream);
  return { image: out, head: chain[0]! };
}

// ----------------------------------------------------------- between images

export interface TransferSpec {
  /** object indexes of channels in the source image */
  channels: readonly number[];
  /** head indexes of trunking systems in the source image: each is copied with all its talkgroups */
  systems: readonly number[];
  /** talkgroups of the source image to put into a system that already exists in the destination */
  talkgroups: ReadonlyArray<{ indices: readonly number[]; into: number }>;
  /** head indexes of limit and service searches in the source image */
  searches?: readonly number[];
  /** head indexes of sweepers in the source image */
  sweepers?: readonly number[];
}

export interface Transferred {
  image: Uint8Array;
  /** new object indexes of the channels, in the order given */
  channels: number[];
  /** the new systems, with the new indexes of their talkgroups */
  systems: Array<{ source: number; head: number; talkgroups: number[] }>;
  /** new indexes of the loose talkgroups, in the order given */
  talkgroups: number[];
  /** new head indexes of the searches and sweepers, in the order given */
  searches: number[];
  sweepers: number[];
}

/** How many free object slots `transferObjects` needs for `spec`. */
export function transferSlots(source: Uint8Array, spec: TransferSpec): number {
  need(source);
  const owned = (head: number) => listTalkgroups(source).filter((t) => decodeTalkgroup(source, t).systemIndex === head).length;
  const pairs = SEARCH_CHAIN * ((spec.searches?.length ?? 0) + (spec.sweepers?.length ?? 0));
  return pairs + spec.channels.length + spec.systems.reduce((n, h) => n + systemChain(source, h).length + owned(h), 0) + spec.talkgroups.reduce((n, g) => n + g.indices.length, 0);
}

const withoutHits = (record: Uint8Array): Uint8Array => {
  const r = Uint8Array.from(record);
  r.fill(0, HIT_COUNT, HIT_COUNT + 2);
  return r;
};

/**
 * Copies objects from another image into `dest`. Records are copied byte for byte (what the app does not
 * understand comes along), with hit counts reset as for a duplicate; a copied system is allocated at the top of the
 * pool like a new one and keeps its own bytes, and its talkgroups follow it. Nothing is changed unless
 * everything fits. Neither input is modified.
 */
export function transferObjects(dest: Uint8Array, source: Uint8Array, spec: TransferSpec): Transferred {
  need(dest);
  need(source);
  for (const n of spec.channels) entryIs(source, n, ENTRY_CONVENTIONAL, "conventional channel");
  const sourceTalkgroups = (indices: readonly number[]) => {
    for (const i of indices) entryIs(source, i, ENTRY_TALKGROUP, "trunking talkgroup");
    return indices.map((i) => withoutHits(source.subarray(offset(i), offset(i) + OBJECT_SIZE)));
  };
  const loose = spec.talkgroups.map((g) => ({ records: sourceTalkgroups(g.indices), into: g.into }));
  for (const g of loose) requireSystem(dest, g.into);
  for (const h of spec.searches ?? []) searchChain(source, h, KIND_SEARCH); // throws unless it is a head
  for (const h of spec.sweepers ?? []) searchChain(source, h, KIND_SWEEPER);
  const needed = transferSlots(source, spec);
  const free = freeIndices(dest).length;
  if (free < needed) throw new ObjectError(`This needs ${needed} free object slots and the destination has ${free}.`);

  let out: Uint8Array = Uint8Array.from(dest);
  const channels = spec.channels.map((n) => {
    const index = lowestFree(out);
    setTableEntry(out, index, ENTRY_CONVENTIONAL);
    out.set(withoutHits(source.subarray(offset(n), offset(n) + OBJECT_SIZE)), offset(index));
    return index;
  });

  const systems: Transferred["systems"] = [];
  for (const from of spec.systems) {
    const src = systemChain(source, from);
    const chain = topFree(out, src.length);
    const stream = new Uint8Array(src.length * OBJECT_SIZE);
    src.forEach((idx, k) => stream.set(source.subarray(offset(idx), offset(idx) + OBJECT_SIZE), k * OBJECT_SIZE));
    writeSystem(out, chain, stream);
    const own = listTalkgroups(source).filter((t) => decodeTalkgroup(source, t).systemIndex === from);
    let talkgroups: number[] = [];
    if (own.length) {
      const pasted = pasteTalkgroups(out, sourceTalkgroups(own), chain[0]!);
      out = pasted.image;
      talkgroups = pasted.indices;
    }
    systems.push({ source: from, head: chain[0]!, talkgroups });
  }

  const talkgroups: number[] = [];
  for (const g of loose) {
    const pasted = pasteTalkgroups(out, g.records, g.into);
    out = pasted.image;
    talkgroups.push(...pasted.indices);
  }
  const chains = (heads: readonly number[], kind: number) =>
    heads.map((head) => {
      const chain = lowestPair(out);
      writeSearchChain(out, kind, chain, readSearchStream(source, searchChain(source, head, kind)));
      clearHits(out, chain[0]!);
      return chain[0]!;
    });
  const searches = chains(spec.searches ?? [], KIND_SEARCH);
  const sweepers = chains(spec.sweepers ?? [], KIND_SWEEPER);
  return { image: out, channels, systems, talkgroups, searches, sweepers };
}

/** Deletes the system and every talkgroup that belongs to it. */
export function deleteTrunkSystem(image: Uint8Array, head: number): Uint8Array {
  need(image);
  const chain = systemChain(image, head);
  const out = Uint8Array.from(image);
  for (const t of listTalkgroups(image)) if (decodeTalkgroup(image, t).systemIndex === head) clearObject(out, t);
  for (const idx of chain) clearObject(out, idx);
  return out;
}

// --------------------------------------------------------------- hit counts

function requireCounted(image: Uint8Array, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= OBJECT_COUNT) throw new ObjectError(`object ${index} is out of range`);
  const entry = tableEntry(image, index);
  if (entry === ENTRY_CONVENTIONAL || entry === ENTRY_TALKGROUP) return;
  const kind = entry >> 12;
  if (kind === KIND_SEARCH || kind === KIND_SWEEPER) return void searchChain(image, index, kind); // throws unless a head
  throw new ObjectError(`object ${index} has no hit count`);
}

/**
 * Resets the hit count of channels, talkgroups, search objects and sweepers (chains by their head) to 0 and
 * changes nothing else. A trunking system has no hit
 * count (those bytes hold a frequency there), so it is refused.
 */
export function clearHitCounts(image: Uint8Array, indices: readonly number[]): Uint8Array {
  need(image);
  if (indices.length === 0) throw new ObjectError("There are no objects to clear.");
  const out = Uint8Array.from(image);
  for (const i of indices) {
    requireCounted(image, i);
    clearHits(out, i);
  }
  return out;
}

// ------------------------------------------------------- search and sweepers

/** A search or sweeper takes the two lowest free indices: the head first, then its continuation. */
function lowestPair(image: Uint8Array): number[] {
  const free = freeIndices(image);
  if (free.length < SEARCH_CHAIN) throw new ObjectError(`A new search object needs ${SEARCH_CHAIN} free object slots; ${free.length} are free.`);
  return free.slice(0, SEARCH_CHAIN);
}

export function addSearchObject(image: Uint8Array, obj: SearchObject): { image: Uint8Array; head: number } {
  need(image);
  const chain = lowestPair(image);
  const out = Uint8Array.from(image);
  writeSearchChain(out, KIND_SEARCH, chain, obj.type === "limit" ? defaultLimitSearchStream() : defaultServiceSearchStream());
  return { image: encodeSearchObject(obj, out, chain[0]!), head: chain[0]! };
}

export function addSweeper(image: Uint8Array, sw: Sweeper): { image: Uint8Array; head: number } {
  need(image);
  const chain = lowestPair(image);
  const out = Uint8Array.from(image);
  writeSearchChain(out, KIND_SWEEPER, chain, defaultSweeperStream());
  return { image: encodeSweeper(sw, out, chain[0]!), head: chain[0]! };
}

function duplicateChain(image: Uint8Array, head: number, kind: number): { image: Uint8Array; head: number } {
  need(image);
  const src = searchChain(image, head, kind);
  const chain = lowestPair(image);
  const out = Uint8Array.from(image);
  writeSearchChain(out, kind, chain, readSearchStream(image, src));
  clearHits(out, chain[0]!);
  return { image: out, head: chain[0]! };
}

/** A copy (hit count 0) in the two lowest free slots; there is no observed behavior to compare with. */
export const duplicateSearchObject = (image: Uint8Array, head: number) => duplicateChain(image, head, KIND_SEARCH);
export const duplicateSweeper = (image: Uint8Array, head: number) => duplicateChain(image, head, KIND_SWEEPER);

function deleteChain(image: Uint8Array, head: number, kind: number): Uint8Array {
  need(image);
  const chain = searchChain(image, head, kind);
  const out = Uint8Array.from(image);
  for (const idx of chain) clearObject(out, idx);
  return out;
}

export const deleteSearchObject = (image: Uint8Array, head: number) => deleteChain(image, head, KIND_SEARCH);
export const deleteSweeper = (image: Uint8Array, head: number) => deleteChain(image, head, KIND_SWEEPER);
