// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Search and sweeper objects (docs/radios/psr500/memory-map.md, "Search and sweeper objects").
 *
 * Each object is a chain of two 32-byte objects read as one 64-byte stream R. Table entries are
 * `kind << 12 | head bit | next link` (kind 3 = search, 4 = sweeper). Same contract as the other
 * codecs: fields are written over the original bytes, only when they changed, so everything not
 * understood (hit count, the sweeper's constants, spare bits) survives a decode/encode round trip.
 */
import { FREQ_STEP_HZ } from "./conventional";
import { IMAGE_SIZE } from "./transport";
import { OBJECT_COUNT, OBJECT_SIZE, POOL_OFFSET, setTableEntry, tableEntry } from "./trunking";

export const KIND_SEARCH = 3;
export const KIND_SWEEPER = 4;
/** Objects in one search or sweeper chain. */
export const SEARCH_CHAIN = 2;
export const SEARCH_STREAM = SEARCH_CHAIN * OBJECT_SIZE;

const HEAD_BIT = 0x0800;
const LINK_MASK = 0x07ff;
const LINK_END = 0x07ff;

export const SEARCH_MODES = ["AM", "FM", "AUTO"] as const;
export const SERVICE_TYPES = [
  "Public Safety",
  "Aircraft",
  "Amateur Radio",
  "Citizen's Band",
  "Marine Radio",
  "FRS/GMRS/MURS",
  "Railroad",
] as const;
export const SWEEPER_TYPES = ["All Bands", "Public Safety"] as const;

const PUBLIC_SAFETY = ["33.4-46.5 MHz", "151-170 MHz", "453-467 MHz", "764-806 MHz", "851-869 MHz"];
const channels = (n: number) => Array.from({ length: n }, (_, i) => `Ch ${i + 1}`);

/** Labels of the enable-mask bits for each service type, in bit order (bit 0 first). */
export const SERVICE_GROUPS: readonly (readonly string[])[] = [
  PUBLIC_SAFETY,
  ["108-118 MHz", "118-137 MHz", "138-150 MHz", "225-400 MHz"],
  ["28-29.7 MHz", "50-54 MHz", "144-148 MHz", "222-225 MHz", "420-450 MHz", "902-928 MHz", "1240-1300 MHz"],
  channels(40),
  [
    ...[1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, "20a", 21, 22, 23, 24, "24a", 25, "25a", 26, "26a", 27, "27a", 28, "28a"],
    ...[63, 64, "64a", 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 77, 78, 79, 80, 81, 82, 83, 84, "84a", 85, "85a", 86, "86a", 87, "87a", 88],
  ].map((c) => `Ch ${c}`),
  channels(34),
  [],
];
export const SWEEPER_ALL_BANDS_GROUPS = [
  "25-54 MHz", "108-137 MHz", "137-174 MHz", "216-300 MHz", "300-406 MHz",
  "406-470 MHz", "470-512 MHz", "764-806 MHz", "806-869 MHz", "896-1300 MHz",
] as const;
export const SWEEPER_PUBLIC_SAFETY_GROUPS = PUBLIC_SAFETY;

export class SearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchError";
  }
}

/** Fields every search and sweeper object has (same bits as a conventional channel unless noted). */
export interface SearchCommon {
  tag: string;
  /** 1..20 ascending */
  scanLists: number[];
  favorites: boolean;
  skywarn: boolean;
  priority: boolean;
  /** on by default */
  zeromatic: boolean;
  attenuator: boolean;
  /** 0 Off, 1 On, 2 Flash */
  backlight: number;
  lockout: boolean;
  delayEnabled: boolean;
  /** 0.1 s units */
  delayTenths: number;
  scanDown: boolean;
  alarm: number;
  ledLatch: boolean;
  ledColor: number;
  ledFlash: boolean;
}

export interface LimitSearch extends SearchCommon {
  type: "limit";
  lowHz: number;
  highHz: number;
  /** index into SEARCH_MODES */
  mode: number;
}

export interface ServiceSearch extends SearchCommon {
  type: "service";
  /** index into SERVICE_TYPES */
  serviceType: number;
  /** index into SEARCH_MODES */
  mode: number;
  /** enabled bits 0..63 of the group/channel mask (labels: SERVICE_GROUPS[serviceType]), ascending */
  enabled: number[];
}

export type SearchObject = LimitSearch | ServiceSearch;

export interface Sweeper extends SearchCommon {
  /** index into SWEEPER_TYPES; picks which of the two group lists is used */
  sweeperType: number;
  /** enabled All Bands groups 0..9, ascending */
  allBands: number[];
  /** enabled Public Safety groups 0..4, ascending */
  publicSafety: number[];
  special: boolean;
}

// -------------------------------------------------------------------- layout

const R_LISTS = 1;
const R_TAG = 4;
const R_FLAGS = 0x15;
const R_ALERT = 0x16;
const R_DELAY = 0x17;
const R_TYPE = 0x1a;
const R_LOW = 0x1b;
const R_HIGH = 0x1e;
const R_LOW_COPY = 0x21;
const R_SERVICE_TYPE = 0x24;
const R_SERVICE_MASK = 0x25; // 8 bytes
const R_MODE = 0x2d;
const R_SW_ALL = 0x1b; // LE16
const R_SW_PS = 0x1d;
const R_SW_SPECIAL = 0x1f;
const ALL_BANDS_BITS = 10;
const PUBLIC_SAFETY_BITS = 5;

const objectOffset = (index: number) => POOL_OFFSET + OBJECT_SIZE * index;
const kindOf = (entry: number) => entry >> 12;
const isHead = (entry: number) => (entry & HEAD_BIT) !== 0;

function need(image: Uint8Array): void {
  if (image.length !== IMAGE_SIZE) throw new SearchError(`need a ${IMAGE_SIZE}-byte image, got ${image.length}`);
}

function checkInt(name: string, v: number, lo: number, hiExclusive: number): void {
  if (!Number.isInteger(v) || v < lo || v >= hiExclusive) {
    throw new SearchError(`${name} ${v} out of range ${lo}..${hiExclusive - 1}`);
  }
}

function checkTag(label: string, s: string): void {
  if (s.length > 16) throw new SearchError(`${label} ${JSON.stringify(s)} is longer than 16 characters`);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x80) throw new SearchError(`${label} ${JSON.stringify(s)} must be ASCII`);
    if (c < 0x20 || c === 0x7f) throw new SearchError(`${label} ${JSON.stringify(s)} contains control characters`);
  }
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function tagOf(r: Uint8Array): string {
  let s = "";
  for (let i = 0; i < 16; i++) {
    const c = r[R_TAG + i]!;
    s += c < 0x80 ? String.fromCharCode(c) : "�";
  }
  return s.replace(/ +$/, "");
}

const bitsOf = (value: number, count: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < count; i++) if ((value >> i) & 1) out.push(i);
  return out;
};

function freq24(r: Uint8Array, off: number): number {
  return (r[off]! | (r[off + 1]! << 8) | (r[off + 2]! << 16)) * FREQ_STEP_HZ;
}

function putFreq24(r: Uint8Array, off: number, hz: number, label: string): void {
  if (!Number.isInteger(hz) || hz % FREQ_STEP_HZ !== 0) {
    throw new SearchError(`${label} ${hz} Hz is not a multiple of ${FREQ_STEP_HZ} Hz`);
  }
  const steps = hz / FREQ_STEP_HZ;
  if (steps < 0 || steps >= 1 << 24) throw new SearchError(`${label} out of range`);
  r[off] = steps & 0xff;
  r[off + 1] = (steps >> 8) & 0xff;
  r[off + 2] = (steps >> 16) & 0xff;
}

function decodeCommon(r: Uint8Array): SearchCommon {
  const w0 = r[R_LISTS]! | (r[R_LISTS + 1]! << 8);
  const w1 = r[R_LISTS + 2]!;
  const fa = r[R_FLAGS]!;
  const al = r[R_ALERT]!;
  const scanLists = [...bitsOf(w0, 16).map((i) => i + 1), ...bitsOf(w1, 4).map((i) => i + 17)];
  return {
    tag: tagOf(r),
    scanLists,
    favorites: !!(w1 & 0x10),
    skywarn: !!(w1 & 0x20),
    priority: !!(fa & 0x01),
    zeromatic: !!(fa & 0x02),
    attenuator: !!(fa & 0x04),
    backlight: (fa >> 3) & 3,
    lockout: !!(fa & 0x20),
    delayEnabled: !!(fa & 0x40),
    delayTenths: r[R_DELAY]!,
    scanDown: !!(fa & 0x80),
    alarm: al & 7,
    ledLatch: !!(al & 0x08),
    ledColor: (al >> 4) & 7,
    ledFlash: !!(al & 0x80),
  };
}

/** Write the shared fields over `r`, only where `now` differs from `before`. */
function encodeCommon(now: SearchCommon, before: SearchCommon, r: Uint8Array, label: string): void {
  if (now.tag !== before.tag) {
    checkTag(`${label} tag`, now.tag);
    const padded = now.tag.padEnd(16, " ");
    for (let i = 0; i < 16; i++) r[R_TAG + i] = padded.charCodeAt(i);
  }
  if (!same(now.scanLists, before.scanLists) || now.favorites !== before.favorites || now.skywarn !== before.skywarn) {
    const bad = now.scanLists.filter((n) => !Number.isInteger(n) || n < 1 || n > 20);
    if (bad.length) throw new SearchError(`${label}: scan lists out of range 1..20: ${bad.join(",")}`);
    let w0 = 0;
    let w1 = r[R_LISTS + 2]! & 0xc0;
    for (const n of now.scanLists) {
      if (n <= 16) w0 |= 1 << (n - 1);
      else w1 |= 1 << (n - 17);
    }
    if (now.favorites) w1 |= 0x10;
    if (now.skywarn) w1 |= 0x20;
    r[R_LISTS] = w0 & 0xff;
    r[R_LISTS + 1] = w0 >> 8;
    r[R_LISTS + 2] = w1;
  }
  const bit = (off: number, mask: number, on: boolean) => {
    r[off] = on ? r[off]! | mask : r[off]! & ~mask & 0xff;
  };
  if (now.priority !== before.priority) bit(R_FLAGS, 0x01, now.priority);
  if (now.zeromatic !== before.zeromatic) bit(R_FLAGS, 0x02, now.zeromatic);
  if (now.attenuator !== before.attenuator) bit(R_FLAGS, 0x04, now.attenuator);
  if (now.lockout !== before.lockout) bit(R_FLAGS, 0x20, now.lockout);
  if (now.delayEnabled !== before.delayEnabled) bit(R_FLAGS, 0x40, now.delayEnabled);
  if (now.scanDown !== before.scanDown) bit(R_FLAGS, 0x80, now.scanDown);
  if (now.backlight !== before.backlight) {
    checkInt(`${label} backlight`, now.backlight, 0, 3);
    r[R_FLAGS] = (r[R_FLAGS]! & ~0x18 & 0xff) | (now.backlight << 3);
  }
  if (now.delayTenths !== before.delayTenths) {
    checkInt(`${label} delayTenths`, now.delayTenths, 0, 256);
    r[R_DELAY] = now.delayTenths;
  }
  if (now.alarm !== before.alarm) {
    checkInt(`${label} alarm`, now.alarm, 0, 8);
    r[R_ALERT] = (r[R_ALERT]! & ~0x07 & 0xff) | now.alarm;
  }
  if (now.ledLatch !== before.ledLatch) bit(R_ALERT, 0x08, now.ledLatch);
  if (now.ledColor !== before.ledColor) {
    checkInt(`${label} ledColor`, now.ledColor, 0, 8);
    r[R_ALERT] = (r[R_ALERT]! & ~0x70 & 0xff) | (now.ledColor << 4);
  }
  if (now.ledFlash !== before.ledFlash) bit(R_ALERT, 0x80, now.ledFlash);
}

const modeOf = (r: Uint8Array) => r[R_MODE]!;

function checkStream(r: Uint8Array): void {
  if (r.length !== SEARCH_STREAM) throw new SearchError(`a search object is ${SEARCH_STREAM} bytes, got ${r.length}`);
}

// ------------------------------------------------------------ stream codecs

/** Decode a search object's 64 logical bytes. */
export function decodeSearchStream(r: Uint8Array): SearchObject {
  checkStream(r);
  if (r[0] !== KIND_SEARCH) throw new SearchError(`not a search object (kind byte ${r[0]})`);
  const common = decodeCommon(r);
  if (r[R_TYPE] === 0) {
    return { ...common, type: "limit", lowHz: freq24(r, R_LOW), highHz: freq24(r, R_HIGH), mode: modeOf(r) };
  }
  if (r[R_TYPE] === 1) {
    const mask: number[] = [];
    for (let k = 0; k < 8; k++) for (const i of bitsOf(r[R_SERVICE_MASK + k]!, 8)) mask.push(8 * k + i);
    return { ...common, type: "service", serviceType: r[R_SERVICE_TYPE]!, mode: modeOf(r), enabled: mask };
  }
  throw new SearchError(`unknown search type ${r[R_TYPE]}`);
}

/** Return the 64 bytes with `obj` written over `base`. `base` is not modified. */
export function encodeSearchStream(obj: SearchObject, base: Uint8Array, label = "search"): Uint8Array {
  checkStream(base);
  const before = decodeSearchStream(base);
  if (obj.type !== before.type) {
    throw new SearchError(`${label}: a ${before.type} search cannot become a ${obj.type} search`);
  }
  const r = Uint8Array.from(base);
  encodeCommon(obj, before, r, label);
  if (obj.mode !== modeOf(base)) {
    checkInt(`${label} mode`, obj.mode, 0, SEARCH_MODES.length);
    r[R_MODE] = obj.mode;
  }
  if (obj.type === "limit") {
    const b = before as LimitSearch;
    if (obj.lowHz !== b.lowHz) {
      putFreq24(r, R_LOW, obj.lowHz, `${label} low frequency`);
      r.copyWithin(R_LOW_COPY, R_LOW, R_LOW + 3); // a second copy of the low limit is stored
    }
    if (obj.highHz !== b.highHz) putFreq24(r, R_HIGH, obj.highHz, `${label} high frequency`);
  } else {
    const b = before as ServiceSearch;
    const typeChanged = obj.serviceType !== b.serviceType;
    if (typeChanged) {
      checkInt(`${label} service type`, obj.serviceType, 0, SERVICE_TYPES.length);
      r[R_SERVICE_TYPE] = obj.serviceType;
    }
    const mask = [...obj.enabled];
    if (!same(mask, b.enabled)) {
      const bad = mask.filter((n) => !Number.isInteger(n) || n < 0 || n > 63);
      if (bad.length) throw new SearchError(`${label}: enabled bits out of range 0..63: ${bad.join(",")}`);
      r.fill(0, R_SERVICE_MASK, R_SERVICE_MASK + 8);
      for (const n of mask) r[R_SERVICE_MASK + (n >> 3)]! |= 1 << (n & 7);
    } else if (typeChanged) {
      // Changing the service type re-enables every group.
      r.fill(0xff, R_SERVICE_MASK, R_SERVICE_MASK + 8);
    }
  }
  return r;
}

/** Decode a sweeper's 64 logical bytes. */
export function decodeSweeperStream(r: Uint8Array): Sweeper {
  checkStream(r);
  if (r[0] !== KIND_SWEEPER) throw new SearchError(`not a sweeper (kind byte ${r[0]})`);
  return {
    ...decodeCommon(r),
    sweeperType: r[R_TYPE]!,
    allBands: bitsOf(r[R_SW_ALL]! | (r[R_SW_ALL + 1]! << 8), ALL_BANDS_BITS),
    publicSafety: bitsOf(r[R_SW_PS]!, PUBLIC_SAFETY_BITS),
    special: !!(r[R_SW_SPECIAL]! & 1),
  };
}

export function encodeSweeperStream(sw: Sweeper, base: Uint8Array, label = "sweeper"): Uint8Array {
  checkStream(base);
  const before = decodeSweeperStream(base);
  const r = Uint8Array.from(base);
  encodeCommon(sw, before, r, label);
  if (sw.sweeperType !== before.sweeperType) {
    checkInt(`${label} type`, sw.sweeperType, 0, SWEEPER_TYPES.length);
    r[R_TYPE] = sw.sweeperType;
  }
  const groups = (label2: string, now: number[], old: number[], count: number, off: number, wide: boolean) => {
    if (same(now, old)) return;
    const bad = now.filter((n) => !Number.isInteger(n) || n < 0 || n >= count);
    if (bad.length) throw new SearchError(`${label} ${label2} groups out of range 0..${count - 1}: ${bad.join(",")}`);
    let mask = 0;
    for (const n of now) mask |= 1 << n;
    const keep = (r[off]! | (wide ? r[off + 1]! << 8 : 0)) & ~((1 << count) - 1);
    const v = keep | mask;
    r[off] = v & 0xff;
    if (wide) r[off + 1] = v >> 8;
  };
  groups("All Bands", sw.allBands, before.allBands, ALL_BANDS_BITS, R_SW_ALL, true);
  groups("Public Safety", sw.publicSafety, before.publicSafety, PUBLIC_SAFETY_BITS, R_SW_PS, false);
  if (sw.special !== before.special) r[R_SW_SPECIAL] = (r[R_SW_SPECIAL]! & ~1 & 0xff) | (sw.special ? 1 : 0);
  return r;
}

// -------------------------------------------------------------------- defaults

const spaces = (s: string) => s.padEnd(16, " ");

function newStream(kind: number, tag: string): Uint8Array {
  const r = new Uint8Array(SEARCH_STREAM);
  r[0] = kind;
  r[R_LISTS] = 0x01;
  for (let i = 0; i < 16; i++) r[R_TAG + i] = spaces(tag).charCodeAt(i);
  r[R_FLAGS] = 0x42; // delay on, Zeromatic on
  r[R_DELAY] = 0x14; // 2.0 s
  return r;
}

/** A new limit search, as observed (low 25.0, high 1300.0 MHz, AUTO). */
export function defaultLimitSearchStream(): Uint8Array {
  const r = newStream(KIND_SEARCH, "Limit Search");
  putFreq24(r, R_LOW, 25_000_000, "low");
  putFreq24(r, R_HIGH, 1_300_000_000, "high");
  r.copyWithin(R_LOW_COPY, R_LOW, R_LOW + 3);
  r[0x24] = r[0x26] = r[0x28] = 0x20;
  r[R_MODE] = 2;
  return r;
}

/** A new service search, as observed (Public Safety, every group on, AUTO). */
export function defaultServiceSearchStream(): Uint8Array {
  const r = newStream(KIND_SEARCH, "Service Search");
  r[R_TYPE] = 1;
  r.fill(0xff, R_SERVICE_MASK, R_SERVICE_MASK + 8);
  r[R_MODE] = 2;
  return r;
}

/** A new sweeper, as observed (All Bands, every group on). */
export function defaultSweeperStream(): Uint8Array {
  const r = newStream(KIND_SWEEPER, "Spectrum Sweeper");
  r[R_SW_ALL] = 0xff;
  r[R_SW_ALL + 1] = 0x03;
  r[R_SW_PS] = 0x1f;
  r[0x1e] = 0x02;
  r[0x20] = 0x6f;
  r[0x22] = 0x64;
  r[0x24] = 0x65;
  return r;
}

export const defaultLimitSearch = (): LimitSearch => decodeSearchStream(defaultLimitSearchStream()) as LimitSearch;
export const defaultServiceSearch = (): ServiceSearch => decodeSearchStream(defaultServiceSearchStream()) as ServiceSearch;
export const defaultSweeper = (): Sweeper => decodeSweeperStream(defaultSweeperStream());

// --------------------------------------------------------------- on an image

function heads(image: Uint8Array, kind: number): number[] {
  need(image);
  const out: number[] = [];
  for (let i = 0; i < OBJECT_COUNT; i++) {
    const e = tableEntry(image, i);
    if (kindOf(e) === kind && isHead(e)) out.push(i);
  }
  return out;
}

/** Head object indices of every search object (limit and service). */
export const listSearchObjects = (image: Uint8Array): number[] => heads(image, KIND_SEARCH);
/** Head object indices of every sweeper. */
export const listSweepers = (image: Uint8Array): number[] => heads(image, KIND_SWEEPER);

/** The object indices of a search object or sweeper, head first, following the table links. */
export function searchChain(image: Uint8Array, head: number, kind: number): number[] {
  need(image);
  if (!Number.isInteger(head) || head < 0 || head >= OBJECT_COUNT) {
    throw new SearchError(`object index ${head} out of range 0..${OBJECT_COUNT - 1}`);
  }
  const first = tableEntry(image, head);
  const what = kind === KIND_SWEEPER ? "sweeper" : "search object";
  if (kindOf(first) !== kind || !isHead(first)) throw new SearchError(`object ${head} is not the head of a ${what}`);
  const chain = [head];
  let link = first & LINK_MASK;
  while (link !== LINK_END) {
    if (link >= OBJECT_COUNT || chain.includes(link)) throw new SearchError(`${what} ${head}: bad link to object ${link}`);
    const e = tableEntry(image, link);
    if (kindOf(e) !== kind || isHead(e)) throw new SearchError(`${what} ${head}: object ${link} is not its continuation`);
    chain.push(link);
    if (chain.length > SEARCH_CHAIN) break;
    link = e & LINK_MASK;
  }
  if (chain.length !== SEARCH_CHAIN) {
    throw new SearchError(`${what} ${head}: expected ${SEARCH_CHAIN} objects, found ${chain.length > SEARCH_CHAIN ? "more" : chain.length}`);
  }
  return chain;
}

export function readSearchStream(image: Uint8Array, chain: number[]): Uint8Array {
  const out = new Uint8Array(chain.length * OBJECT_SIZE);
  chain.forEach((idx, k) => out.set(image.subarray(objectOffset(idx), objectOffset(idx) + OBJECT_SIZE), k * OBJECT_SIZE));
  return out;
}

/** Table entries for a chain: head (head bit) linking to the next object, the last ending 7FF. */
export function searchEntries(kind: number, chain: number[]): number[] {
  return chain.map((_, k) => (kind << 12) | (k === 0 ? HEAD_BIT : 0) | (chain[k + 1] ?? LINK_END));
}

/** Write a stream across a chain and set its table entries (in place). */
export function writeSearchChain(image: Uint8Array, kind: number, chain: number[], stream: Uint8Array): void {
  const entries = searchEntries(kind, chain);
  chain.forEach((idx, k) => {
    setTableEntry(image, idx, entries[k]!);
    image.set(stream.subarray(k * OBJECT_SIZE, (k + 1) * OBJECT_SIZE), objectOffset(idx));
  });
}

export function decodeSearchObject(image: Uint8Array, head: number): SearchObject {
  return decodeSearchStream(readSearchStream(image, searchChain(image, head, KIND_SEARCH)));
}

export function decodeSweeper(image: Uint8Array, head: number): Sweeper {
  return decodeSweeperStream(readSearchStream(image, searchChain(image, head, KIND_SWEEPER)));
}

function writeChanged(image: Uint8Array, chain: number[], before: Uint8Array, after: Uint8Array): Uint8Array {
  const out = Uint8Array.from(image);
  chain.forEach((idx, k) => {
    for (let i = 0; i < OBJECT_SIZE; i++) {
      const v = after[k * OBJECT_SIZE + i]!;
      if (v !== before[k * OBJECT_SIZE + i]) out[objectOffset(idx) + i] = v;
    }
  });
  return out;
}

/** Return a copy of `image` with `obj` written over the search object whose head is `head`. */
export function encodeSearchObject(obj: SearchObject, image: Uint8Array, head: number): Uint8Array {
  const chain = searchChain(image, head, KIND_SEARCH);
  const before = readSearchStream(image, chain);
  return writeChanged(image, chain, before, encodeSearchStream(obj, before, `search ${head}`));
}

export function encodeSweeper(sw: Sweeper, image: Uint8Array, head: number): Uint8Array {
  const chain = searchChain(image, head, KIND_SWEEPER);
  const before = readSearchStream(image, chain);
  return writeChanged(image, chain, before, encodeSweeperStream(sw, before, `sweeper ${head}`));
}
