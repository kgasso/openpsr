// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The 65,408-byte scanner memory image (docs/radios/psr500/memory-map.md).
 *
 * `ScannerImage` owns a mutable buffer and only edits the bytes a caller asks
 * it to; everything else is written back exactly as downloaded.
 */
import { concat } from "../../shared/bytes";
import { ImageError } from "../../shared/errors";
import {
  type Conventional,
  RECORD_SIZE,
  decodeConventional,
  encodeConventional,
} from "./conventional";
import { type AdvancedConfig, decodeAdvanced, encodeAdvanced } from "./advanced";
import { decodeLockouts, encodeLockouts } from "./lockouts";
import {
  type SearchObject,
  type Sweeper,
  decodeSearchObject,
  decodeSweeper,
  encodeSearchObject,
  encodeSweeper,
  listSearchObjects,
  listSweepers,
} from "./search";
import {
  addConventional,
  addTalkgroup,
  addTrunkSystem,
  defaultTalkgroup,
  deleteConventional,
  deleteTalkgroup,
  deleteTrunkSystem,
  clearHitCounts,
  copyTalkgroups,
  moveTalkgroups,
  pasteTalkgroups,
  renumberTalkgroups,
  duplicateConventional,
  moveObject,
  duplicateTalkgroup,
  duplicateTrunkSystem,
  addSearchObject,
  addSweeper,
  deleteSearchObject,
  deleteSweeper,
  duplicateSearchObject,
  duplicateSweeper,
} from "./objects";
import {
  type Talkgroup,
  type TrunkSystem,
  decodeTalkgroup,
  decodeTrunkSystem,
  encodeTalkgroup,
  encodeTrunkSystem,
  freeIndices,
  listTalkgroups,
  listTrunkSystems,
} from "./trunking";
import {
  type GeneralConfig,
  decodeGeneral,
  encodeGeneral,
  repairChecksum,
} from "./general";
import {
  BLOCK_LEN,
  EXPECTED_BLOCKS,
  IMAGE_SIZE,
  buildBlocks,
  parseBlocks,
} from "./transport";

/**
 * Bytes 0-1 identify the format. Byte 2 and others hold settings (Digital AGC,
 * Key Repeat, ...) and change with configuration, so they must not be checked.
 */
export const HEADER_MAGIC = Uint8Array.of(0x01, 0x05);

export const IN_USE_TABLE = 0x0980; // 2 bytes per object index
export const OBJECT_BASE = 0x1800; // 32-byte records

/**
 * The table runs 0x980..0x17FF (1856 entries); the record pool runs
 * 0x1800..0xFF7F (1852 records). The real object limit is unconfirmed, so scan
 * only what both regions can describe.
 */
export const MAX_OBJECTS = Math.min(
  (OBJECT_BASE - IN_USE_TABLE) / 2,
  Math.floor((IMAGE_SIZE - OBJECT_BASE) / RECORD_SIZE),
);

export type ObjectState = "used" | "free" | "unknown";

/** Reasons `data` is not a known image (empty array = OK). */
export function validateImage(data: Uint8Array): string[] {
  const problems: string[] = [];
  if (data.length !== IMAGE_SIZE) {
    problems.push(`size is ${data.length} bytes, expected ${IMAGE_SIZE}`);
  }
  if (!HEADER_MAGIC.every((v, i) => data[i] === v)) {
    const got = Array.from(data.subarray(0, 2), (v) => v.toString(16).padStart(2, "0")).join(" ");
    problems.push(`header ${got} does not match the PSR-500-family signature 01 05`);
  }
  return problems;
}

/** Size of a raw-stream `.bin`: the 511 blocks as they cross the wire. */
export const STREAM_FILE_SIZE = EXPECTED_BLOCKS * BLOCK_LEN; // 67,452

/**
 * Accepts a 65,408-byte image or a raw-stream `.bin` and returns the
 * 65,408-byte image either way. Throws ImageError if a raw-stream file has
 * damaged blocks.
 */
export function imageFromFileBytes(raw: Uint8Array): Uint8Array {
  if (raw.length !== STREAM_FILE_SIZE) return raw;
  const { image, good, bad } = parseBlocks(raw);
  if (good !== EXPECTED_BLOCKS || bad) {
    throw new ImageError(`PSREdit500 file is damaged: ${good} good / ${bad} bad blocks`);
  }
  return image;
}

/** The image as a raw-stream `.bin` (the block format used on the wire). */
export function toStreamFile(image: Uint8Array): Uint8Array {
  return concat(...buildBlocks(image));
}

export class ScannerImage {
  readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    const problems = validateImage(data);
    if (problems.length) throw new ImageError(problems.join("; "));
    this.data = Uint8Array.from(data); // private copy
  }

  toBytes(): Uint8Array {
    return Uint8Array.from(this.data);
  }

  private static check(n: number): void {
    if (!Number.isInteger(n) || n < 0 || n >= MAX_OBJECTS) {
      throw new RangeError(`object index ${n} out of range 0..${MAX_OBJECTS - 1}`);
    }
  }

  objectState(n: number): ObjectState {
    ScannerImage.check(n);
    const a = this.data[IN_USE_TABLE + 2 * n]!;
    const c = this.data[IN_USE_TABLE + 2 * n + 1]!;
    if (a === 0xff && c === 0x0f) return "used";
    if (a === 0xff && c === 0xff) return "free";
    return "unknown";
  }

  inUse(n: number): boolean {
    return this.objectState(n) === "used";
  }

  usedIndices(): number[] {
    const out: number[] = [];
    for (let n = 0; n < MAX_OBJECTS; n++) if (this.inUse(n)) out.push(n);
    return out;
  }

  /** Indices whose table entry is neither FF 0F nor FF FF (left untouched). */
  unknownIndices(): number[] {
    const out: number[] = [];
    for (let n = 0; n < MAX_OBJECTS; n++) if (this.objectState(n) === "unknown") out.push(n);
    return out;
  }

  static recordOffset(n: number): number {
    return OBJECT_BASE + RECORD_SIZE * n;
  }

  rawRecord(n: number): Uint8Array {
    const off = ScannerImage.recordOffset(n);
    return this.data.slice(off, off + RECORD_SIZE);
  }

  /**
   * Decode object n. Only meaningful for conventional objects; the other
   * kinds have their own accessors.
   */
  getConventional(n: number): Conventional {
    ScannerImage.check(n);
    if (!this.inUse(n)) throw new ImageError(`object ${n} is not in use`);
    return decodeConventional(this.rawRecord(n));
  }

  /** Re-encode `rec` over the existing record, preserving unknown bytes. */
  setConventional(n: number, rec: Conventional): void {
    ScannerImage.check(n);
    if (!this.inUse(n)) {
      throw new ImageError(`object ${n} is not in use; use addConventional for a new one`);
    }
    this.data.set(encodeConventional(rec, this.rawRecord(n)), ScannerImage.recordOffset(n));
  }

  /** The General Configuration settings (welcome text, flags, blink times, ...). */
  getGeneral(): GeneralConfig {
    return decodeGeneral(this.data);
  }

  /** Write settings back, preserving unmapped bytes; fixes the checksum. */
  setGeneral(cfg: GeneralConfig): void {
    this.data.set(encodeGeneral(cfg, this.data));
  }

  /** Make the settings checksum match the settings as they are (see `imageFaults`). */
  repairChecksum(): void {
    repairChecksum(this.data);
  }

  // Adding, duplicating and deleting objects. Each changes this image in place and returns the
  // index of the new object (or nothing for a delete). They throw when the codec refuses.

  addConventional(rec: Conventional): number {
    const r = addConventional(this.data, rec);
    this.data.set(r.image);
    return r.index;
  }
  duplicateConventional(n: number): number {
    const r = duplicateConventional(this.data, n);
    this.data.set(r.image);
    return r.index;
  }
  deleteConventional(n: number): void {
    this.data.set(deleteConventional(this.data, n));
  }
  /** Moves a channel or talkgroup one place earlier (-1) or later (1) in object order; returns its new index, or null at the end. */
  moveObject(index: number, direction: -1 | 1): number | null {
    const r = moveObject(this.data, index, direction);
    if (!r) return null;
    this.data.set(r.image);
    return r.index;
  }

  /** A talkgroup with the default settings for the system whose head object is `systemIndex`. */
  defaultTalkgroup(systemIndex: number): Talkgroup {
    return defaultTalkgroup(this.data, systemIndex);
  }
  addTalkgroup(tg: Talkgroup): number {
    const r = addTalkgroup(this.data, tg);
    this.data.set(r.image);
    return r.index;
  }
  duplicateTalkgroup(i: number): number {
    const r = duplicateTalkgroup(this.data, i);
    this.data.set(r.image);
    return r.index;
  }
  deleteTalkgroup(i: number): void {
    this.data.set(deleteTalkgroup(this.data, i));
  }
  /** Object indexes whose table entry is free, ascending. */
  freeObjectIndexes(): number[] {
    return freeIndices(this.data);
  }
  /** The scanner-maintained hit count of a channel, talkgroup, search object or sweeper (head index). */
  hitCount(index: number): number {
    const r = this.rawRecord(index);
    return r[0x18]! | (r[0x19]! << 8);
  }
  /** Resets those counts to 0. */
  clearHitCounts(indices: readonly number[]): void {
    this.data.set(clearHitCounts(this.data, indices));
  }
  /** Writes copied talkgroup records (see `rawRecord`) into a system; returns the new object indexes. */
  pasteTalkgroups(records: readonly Uint8Array[], systemIndex: number): number[] {
    const r = pasteTalkgroups(this.data, records, systemIndex);
    this.data.set(r.image);
    return r.indices;
  }
  /** Copies talkgroups into another system; returns the new object indexes in order. */
  copyTalkgroups(indices: readonly number[], systemIndex: number): number[] {
    const r = copyTalkgroups(this.data, indices, systemIndex);
    this.data.set(r.image);
    return r.indices;
  }
  moveTalkgroups(indices: readonly number[], systemIndex: number): void {
    this.data.set(moveTalkgroups(this.data, indices, systemIndex));
  }
  /** Moves talkgroups to consecutive free object indexes from `first`; returns the new indexes. */
  renumberTalkgroups(indices: readonly number[], first: number): number[] {
    const r = renumberTalkgroups(this.data, indices, first);
    this.data.set(r.image);
    return r.indices;
  }

  /** Returns the head index of the new system. */
  addTrunkSystem(sys: TrunkSystem): number {
    const r = addTrunkSystem(this.data, sys);
    this.data.set(r.image);
    return r.head;
  }
  duplicateTrunkSystem(head: number): number {
    const r = duplicateTrunkSystem(this.data, head);
    this.data.set(r.image);
    return r.head;
  }
  /** Also deletes the system's talkgroups. */
  deleteTrunkSystem(head: number): void {
    this.data.set(deleteTrunkSystem(this.data, head));
  }

  /** Head object indices of the trunking systems. */
  trunkSystems(): number[] {
    return listTrunkSystems(this.data);
  }

  getTrunkSystem(head: number): TrunkSystem {
    return decodeTrunkSystem(this.data, head);
  }

  /** Edits the system in place (refuses type changes that need reallocation). */
  setTrunkSystem(head: number, cfg: TrunkSystem): void {
    this.data.set(encodeTrunkSystem(cfg, this.data, head));
  }

  /** Object indices of the trunking talkgroups. */
  talkgroups(): number[] {
    return listTalkgroups(this.data);
  }

  getTalkgroup(index: number): Talkgroup {
    return decodeTalkgroup(this.data, index);
  }

  setTalkgroup(index: number, tg: Talkgroup): void {
    this.data.set(encodeTalkgroup(tg, this.data, index));
  }

  /** The Weather/Advanced settings (WX, timers, ZeroMatic, SAME entries, ...). */
  getAdvanced(): AdvancedConfig {
    return decodeAdvanced(this.data);
  }

  /** Write them back, preserving unmapped bytes; fixes the checksum. */
  setAdvanced(cfg: AdvancedConfig): void {
    this.data.set(encodeAdvanced(cfg, this.data));
  }

  /** Head object indices of the search objects (limit and service). */
  searchObjects(): number[] {
    return listSearchObjects(this.data);
  }
  getSearchObject(head: number): SearchObject {
    return decodeSearchObject(this.data, head);
  }
  setSearchObject(head: number, obj: SearchObject): void {
    this.data.set(encodeSearchObject(obj, this.data, head));
  }
  addSearchObject(obj: SearchObject): number {
    const r = addSearchObject(this.data, obj);
    this.data.set(r.image);
    return r.head;
  }
  duplicateSearchObject(head: number): number {
    const r = duplicateSearchObject(this.data, head);
    this.data.set(r.image);
    return r.head;
  }
  deleteSearchObject(head: number): void {
    this.data.set(deleteSearchObject(this.data, head));
  }

  /** Head object indices of the sweepers. */
  sweepers(): number[] {
    return listSweepers(this.data);
  }
  getSweeper(head: number): Sweeper {
    return decodeSweeper(this.data, head);
  }
  setSweeper(head: number, sw: Sweeper): void {
    this.data.set(encodeSweeper(sw, this.data, head));
  }
  addSweeper(sw: Sweeper): number {
    const r = addSweeper(this.data, sw);
    this.data.set(r.image);
    return r.head;
  }
  duplicateSweeper(head: number): number {
    const r = duplicateSweeper(this.data, head);
    this.data.set(r.image);
    return r.head;
  }
  deleteSweeper(head: number): void {
    this.data.set(deleteSweeper(this.data, head));
  }

  /** The search/sweeper lockout frequencies in Hz, ascending. */
  getLockouts(): number[] {
    return decodeLockouts(this.data);
  }
  /** Replace the lockout list (sorted for you); fixes the checksum. */
  setLockouts(hz: number[]): void {
    this.data.set(encodeLockouts(hz, this.data));
  }

  conventionalObjects(): Array<[number, Conventional]> {
    return this.usedIndices().map((n) => [n, this.getConventional(n)]);
  }
}
