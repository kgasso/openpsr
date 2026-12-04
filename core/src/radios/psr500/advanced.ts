// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Weather/Advanced Configuration codec (docs/radios/psr500/memory-map.md, "Settings").
 *
 * Same contract as `general.ts`: `decodeAdvanced` reads the settings out of an
 * image (or just its first 0x6FD bytes); `encodeAdvanced` writes an
 * `AdvancedConfig` back *over a base image*, touching only the bytes and bits
 * it owns. Values are validated only when they differ from what `base` already
 * holds, so an image with out-of-range values still round-trips. The shared
 * checksum is refreshed if, and only if, the checksummed region changed.
 *
 * Field widths were settled by saving 255, 256 and 65537 typed into number fields:
 * values are truncated silently to the stored width (256 in a one-byte field stores 00).
 */
import { GENERAL_LEN, refreshChecksum } from "./general";

export const TUNE_MODE_TEXTS = ["Off", "RSSI", "ZeroMatic", "DSP"] as const;
export const SAME_ENTRIES = 10;
export const WX_CHANNELS = 7;
export const SIGNAL_BARS = 5;
/** The stated valid range for the signal bar values. */
export const SIGNAL_BAR_MAX = 750;
/** The largest ZeroMatic range value accepted (1024 is refused). */
export const ZEROMATIC_MAX = 1023;

export interface SameEntry {
  /** up to 16 chars; stored NUL-terminated when shorter */
  name: string;
  /** 6 chars, digits or `*` */
  location: string;
  /** 3 chars; `***` = All Messages, otherwise the SAME event code such as FFW */
  event: string;
  enabled: boolean;
  lockedOut: boolean;
  /** 0 None, 1 Default, 2 Siren 1, 3 Siren 2, 4 Siren 3, 5 Siren 4 (bits 1-3 of the flag byte; 0-5 are the known choices, the codec accepts 0-7) */
  alert: number;
}

export interface AdvancedConfig {
  /** WX channels 1-7 (162.400 ... 162.550) attenuator on */
  wxAttenuation: boolean[];
  /** 0 = Disabled, 1-7 */
  wxPriorityChannel: number;
  /** 0.1 s units (displayed as seconds) */
  wxCheckInterval: number;
  /** seconds */
  alarmLength: number;
  alarmListen: number;
  /** 1050 Hz tone detect, 0.01 s units */
  toneDetectThreshold: number;
  toneDetectTimeout: number;

  motorolaDelayTime: number;
  motorolaEndToneThreshold: number;
  /** hex pattern, LE16 (default 0x2B2B) */
  motorolaEndTonePattern: number;
  p25CcHd2Timeout: number;
  p25VcSqTimeout: number;
  p25VcVfTimeout: number;
  hd2QualifyAnalog: number;
  hd2QualifyDigital: number;
  /** LE16 */
  hd2MuteTime: number;
  /** 5 x LE16, 0..750 */
  signalBars: number[];
  /** index into TUNE_MODE_TEXTS */
  tuneModeText: number;
  ledShowsRssi: boolean;
  edacsGcgUnmuteDelay: number;
  edacsEndToneThreshold: number;
  edacsEndToneHoldoff: number;
  /** LE16 */
  hd5FadeDelay: number;
  /** LE16 */
  hd5SearchDelay: number;
  hd5QueryInterval: number;

  squelchTimeoutSameBand: number;
  squelchTimeoutDifferentBand: number;
  rfFadeTime: number;
  digitalDetectTime: number;
  noiseThreshold: number;

  squelchDelayScan: number;
  squelchDelaySearch1: number;
  squelchDelaySearch2: number;
  unmuteDelayAm: number;
  unmuteDelayFm: number;
  resumeDelay: number;
  maxLockoutsPerRange: number;
  maxSearchTunesPerScanCycle: number;

  /** 5K ranges: In Low, In High, Out Low, Out High (LE16 each) */
  zeromaticFiveKRanges: number[];
  /** Other ranges: In Low, In High, Out Low, Out High (LE16 each) */
  zeromaticOtherRanges: number[];
  /** ms */
  zeromaticCheckDelay: number;

  /** 10 entries */
  sameEntries: SameEntry[];
}

export class AdvancedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdvancedError";
  }
}

type NumKey = {
  [K in keyof AdvancedConfig]: AdvancedConfig[K] extends number ? K : never;
}[keyof AdvancedConfig];

/** [field, offset, min, max]: one byte */
const BYTES: ReadonlyArray<readonly [NumKey, number, number, number]> = [
  ["wxPriorityChannel", 0x59f, 0, WX_CHANNELS],
  ["wxCheckInterval", 0x5a0, 0, 255],
  ["toneDetectTimeout", 0x5a3, 0, 255],
  ["toneDetectThreshold", 0x5a4, 0, 255],
  ["tuneModeText", 0x6d6, 0, TUNE_MODE_TEXTS.length - 1],
  ["squelchTimeoutSameBand", 0x6c7, 0, 255],
  ["squelchTimeoutDifferentBand", 0x6c8, 0, 255],
  ["rfFadeTime", 0x6cb, 0, 255],
  ["squelchDelayScan", 0x6cc, 0, 255],
  ["squelchDelaySearch2", 0x6cd, 0, 255],
  ["squelchDelaySearch1", 0x6ce, 0, 255],
  ["unmuteDelayAm", 0x6cf, 0, 255],
  ["unmuteDelayFm", 0x6d0, 0, 255],
  ["maxLockoutsPerRange", 0x6d1, 0, 255],
  ["resumeDelay", 0x6d4, 0, 255],
  ["digitalDetectTime", 0x6e5, 0, 255],
  ["noiseThreshold", 0x6f5, 0, 255],
  ["motorolaEndToneThreshold", 0x6e8, 0, 255],
  ["edacsEndToneThreshold", 0x6e9, 0, 255],
  ["edacsGcgUnmuteDelay", 0x6ea, 0, 255],
  ["edacsEndToneHoldoff", 0x6eb, 0, 255],
  ["p25CcHd2Timeout", 0x6ec, 0, 255],
  ["p25VcSqTimeout", 0x6ed, 0, 255],
  ["p25VcVfTimeout", 0x6ee, 0, 255],
  // the one range-checked field: 256 is refused, so 0x059A is not its high byte
  ["zeromaticCheckDelay", 0x599, 0, 255],
];

/** [field, offset, min, max]: little-endian 16-bit */
const WORDS: ReadonlyArray<readonly [NumKey, number, number, number]> = [
  ["hd5FadeDelay", 0x6db, 0, 0xffff],
  ["hd2MuteTime", 0x6dd, 0, 0xffff],
  ["hd5SearchDelay", 0x6e1, 0, 0xffff],
  ["motorolaEndTonePattern", 0x6f9, 0, 0xffff],
  ["alarmLength", 0x5a1, 0, 0xffff],
  ["alarmListen", 0x6f7, 0, 0xffff],
  ["maxSearchTunesPerScanCycle", 0x6c9, 0, 0xffff],
  ["hd2QualifyAnalog", 0x6df, 0, 0xffff],
  ["hd5QueryInterval", 0x6e3, 0, 0xffff],
  ["motorolaDelayTime", 0x6e6, 0, 0xffff],
  ["hd2QualifyDigital", 0x6f3, 0, 0xffff],
];

type ArrKey = "signalBars" | "zeromaticFiveKRanges" | "zeromaticOtherRanges";
/** [field, offset, count, min, max]: consecutive LE16 values */
const WORD_ARRAYS: ReadonlyArray<readonly [ArrKey, number, number, number, number]> = [
  ["signalBars", 0x4d, SIGNAL_BARS, 0, SIGNAL_BAR_MAX],
  ["zeromaticFiveKRanges", 0x589, 4, 0, ZEROMATIC_MAX],
  ["zeromaticOtherRanges", 0x591, 4, 0, ZEROMATIC_MAX],
];

const WX_ATTEN = 0x59e; // bit0 = channel 1 ... bit6 = channel 7; bit7 is left alone
const LED_RSSI: readonly [number, number] = [0x6f0, 0x08];

const SAME_BASE = 0x5a5;
const SAME_STRIDE = 29;
// within an entry
const S_NAME = 0;
const S_LOCATION = 0x11;
const S_EVENT = 0x18;
const S_FLAGS = 0x1c;
const F_LOCKED = 0x01;
const F_ALERT_SHIFT = 1;
const F_ALERT_MASK = 0x0e;
const F_ENABLED = 0x10;

function need(image: Uint8Array): void {
  if (image.length < GENERAL_LEN) {
    throw new AdvancedError(`need at least ${GENERAL_LEN} bytes, got ${image.length}`);
  }
}

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);

function ascii(image: Uint8Array, off: number, n: number, stopAtNul: boolean): string {
  let s = "";
  for (let i = 0; i < n; i++) {
    const c = image[off + i]!;
    if (stopAtNul && c === 0) break;
    s += c < 0x80 ? String.fromCharCode(c) : "�";
  }
  return s;
}

// ------------------------------------------------------------------ decode

export function decodeAdvanced(image: Uint8Array): AdvancedConfig {
  need(image);
  const a = {} as Record<string, unknown>;
  a.wxAttenuation = Array.from({ length: WX_CHANNELS }, (_, i) => !!(image[WX_ATTEN]! & (1 << i)));
  for (const [name, off] of BYTES) a[name] = image[off]!;
  for (const [name, off] of WORDS) a[name] = u16(image, off);
  for (const [name, off, count] of WORD_ARRAYS) {
    a[name] = Array.from({ length: count }, (_, i) => u16(image, off + 2 * i));
  }
  a.ledShowsRssi = !!(image[LED_RSSI[0]]! & LED_RSSI[1]);
  a.sameEntries = Array.from({ length: SAME_ENTRIES }, (_, i) => {
    const o = SAME_BASE + SAME_STRIDE * i;
    const f = image[o + S_FLAGS]!;
    return {
      name: ascii(image, o + S_NAME, 16, true).replace(/ +$/, ""),
      location: ascii(image, o + S_LOCATION, 6, false),
      event: ascii(image, o + S_EVENT, 3, false),
      enabled: !!(f & F_ENABLED),
      lockedOut: !!(f & F_LOCKED),
      alert: (f & F_ALERT_MASK) >> F_ALERT_SHIFT,
    };
  });
  return a as unknown as AdvancedConfig;
}

// ------------------------------------------------------------------ encode

function checkLen(label: string, seq: unknown[], n: number): void {
  if (!Array.isArray(seq) || seq.length !== n) {
    throw new AdvancedError(`${label} needs ${n} entries, got ${Array.isArray(seq) ? seq.length : "none"}`);
  }
}

function checkName(label: string, s: string): void {
  if (s.length > 16) throw new AdvancedError(`${label} ${JSON.stringify(s)} is longer than 16 characters`);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x80) throw new AdvancedError(`${label} ${JSON.stringify(s)} must be ASCII`);
    if (c < 0x20 || c === 0x7f) throw new AdvancedError(`${label} ${JSON.stringify(s)} contains control characters`);
  }
}

function checkInt(label: string, v: unknown, lo: number, hi: number): asserts v is number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) {
    throw new AdvancedError(`${label} ${String(v)} out of range ${lo}..${hi}`);
  }
}

/** Return a copy of `base` with `cfg` written over it (same length as `base`). */
export function encodeAdvanced(cfg: AdvancedConfig, base: Uint8Array): Uint8Array {
  need(base);
  const before = decodeAdvanced(base);
  const out = Uint8Array.from(base);

  checkLen("wxAttenuation", cfg.wxAttenuation, WX_CHANNELS);
  checkLen("sameEntries", cfg.sameEntries, SAME_ENTRIES);
  for (const [name, , count] of WORD_ARRAYS) checkLen(name, cfg[name], count);

  for (let i = 0; i < WX_CHANNELS; i++) {
    if (cfg.wxAttenuation[i] === before.wxAttenuation[i]) continue;
    const bit = 1 << i;
    out[WX_ATTEN] = cfg.wxAttenuation[i] ? out[WX_ATTEN]! | bit : out[WX_ATTEN]! & ~bit & 0xff;
  }

  for (const [name, off, lo, hi] of BYTES) {
    const now = cfg[name];
    if (now === before[name]) continue;
    checkInt(name, now, lo, hi);
    out[off] = now;
  }
  for (const [name, off, lo, hi] of WORDS) {
    const now = cfg[name];
    if (now === before[name]) continue;
    checkInt(name, now, lo, hi);
    out[off] = now & 0xff;
    out[off + 1] = now >> 8;
  }
  for (const [name, off, count, lo, hi] of WORD_ARRAYS) {
    const now = cfg[name];
    for (let i = 0; i < count; i++) {
      if (now[i] === before[name][i]) continue;
      checkInt(`${name}[${i}]`, now[i], lo, hi);
      out[off + 2 * i] = now[i]! & 0xff;
      out[off + 2 * i + 1] = now[i]! >> 8;
    }
  }
  if (cfg.ledShowsRssi !== before.ledShowsRssi) {
    const [off, mask] = LED_RSSI;
    out[off] = cfg.ledShowsRssi ? out[off]! | mask : out[off]! & ~mask & 0xff;
  }

  for (let i = 0; i < SAME_ENTRIES; i++) {
    const now = cfg.sameEntries[i]!;
    const old = before.sameEntries[i]!;
    const o = SAME_BASE + SAME_STRIDE * i;
    const label = `SAME entry ${i + 1}`;
    if (now.name !== old.name) {
      checkName(`${label} name`, now.name);
      // text, a NUL if it is shorter than the field, then spaces (the observed padding)
      for (let k = 0; k < 16; k++) {
        out[o + S_NAME + k] = k < now.name.length ? now.name.charCodeAt(k) : k === now.name.length ? 0 : 0x20;
      }
    }
    if (now.location !== old.location) {
      if (typeof now.location !== "string" || !/^[0-9*]{6}$/.test(now.location)) {
        throw new AdvancedError(`${label} location ${JSON.stringify(now.location)} must be 6 digits or *`);
      }
      for (let k = 0; k < 6; k++) out[o + S_LOCATION + k] = now.location.charCodeAt(k);
    }
    if (now.event !== old.event) {
      if (typeof now.event !== "string" || !/^[A-Z0-9*]{3}$/.test(now.event)) {
        throw new AdvancedError(`${label} event ${JSON.stringify(now.event)} must be 3 characters A-Z, 0-9 or *`);
      }
      for (let k = 0; k < 3; k++) out[o + S_EVENT + k] = now.event.charCodeAt(k);
    }
    if (now.enabled !== old.enabled) {
      out[o + S_FLAGS] = now.enabled ? out[o + S_FLAGS]! | F_ENABLED : out[o + S_FLAGS]! & ~F_ENABLED & 0xff;
    }
    if (now.lockedOut !== old.lockedOut) {
      out[o + S_FLAGS] = now.lockedOut ? out[o + S_FLAGS]! | F_LOCKED : out[o + S_FLAGS]! & ~F_LOCKED & 0xff;
    }
    if (now.alert !== old.alert) {
      checkInt(`${label} alert`, now.alert, 0, F_ALERT_MASK >> F_ALERT_SHIFT);
      out[o + S_FLAGS] = (out[o + S_FLAGS]! & ~F_ALERT_MASK & 0xff) | (now.alert << F_ALERT_SHIFT);
    }
  }

  refreshChecksum(out, base);
  return out;
}
