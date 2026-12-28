// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * General Configuration codec (docs/radios/psr500/memory-map.md, "Header / general area").
 *
 * `decodeGeneral` reads the settings out of an image (or just its first 0x6FD
 * bytes). `encodeGeneral` writes a `GeneralConfig` back *over a base image*:
 * only the bits and bytes this module owns are touched, everything else is
 * kept, and the 16-bit checksum at 0x6FB is recomputed if (and only if) the
 * checksummed region changed. decode -> encode(base) is byte-identical.
 *
 * Values are validated only when they differ from what `base` already holds,
 * so an image containing out-of-range values still round-trips.
 */

export const GENERAL_LEN = 0x6fd; // bytes 0x0000..0x06FC, including the checksum
export const CHECKSUM_OFFSET = 0x6fb;
export const CHECKSUM_TARGET = 5;

export const SOUND_MODES = ["On", "Stealth"] as const;
export const ALERTS = ["Both", "Audio", "Visual", "Off"] as const;
export const BACKLIGHT_MODES = ["Normal", "Key Press", "Ignore", "Always On", "Stealth"] as const;
export const BACKLIGHT_AREAS = ["Both", "LCD Only", "Keypad Only"] as const;
export const BACKLIGHT_LEVELS = ["Bright", "Dim", "Off"] as const;
export const DIM_LED = ["Bright", "Dim"] as const;
export const BATTERY_TYPES = ["NiMH", "Alkaline", "NiCad"] as const;
/** The eight LED color presets of a factory image (RGB), in LED color order: Off, Red, Yellow, Green, Aqua, Blue, Magenta, White. */
export const LED_PRESET_DEFAULTS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [255, 0, 0],
  [255, 255, 0],
  [0, 255, 0],
  [0, 255, 255],
  [0, 0, 255],
  [255, 0, 255],
  [255, 255, 255],
];

export interface GeneralConfig {
  /** 4 lines, up to 16 chars each. Justification is not stored; the text is the padded text. */
  welcome: string[];
  digitalAgc: boolean;
  keyRepeat: boolean;
  superTrack: boolean;
  keyBeeps: boolean;
  /** 1..31 */
  displayContrast: number;
  priorityOnWhenScanning: boolean;
  priorityInterruptsTalkgroup: boolean;
  ignoreToneSettings: boolean;
  /** 0 = all */
  channelsPerCheck: number;
  /** 0.1 s units */
  checkInterval: number;
  /** index into SOUND_MODES */
  soundMode: number;
  /** index into ALERTS */
  alerts: number;
  enableHitCounts: boolean;
  tempLockoutRequiresFunc: boolean;
  showTrunkingChannel: boolean;
  dupeCheckChecksTone: boolean;
  wildcardIgnoresStoredTalkgroups: boolean;
  useRadioIdAlertValues: boolean;
  enableFlexStep: boolean;
  showCcInformation: boolean;
  enableCcDump: boolean;
  enableDspDump: boolean;
  enableRadioIdDisplay: boolean;
  useCanadianBandPlan: boolean;
  /** 1..250 */
  lcdBlinkOn: number;
  lcdBlinkOff: number;
  ledBlinkOn: number;
  ledBlinkOff: number;
  /** index into BACKLIGHT_MODES */
  backlightMode: number;
  /** index into BACKLIGHT_AREAS (3 is representable but unknown) */
  backlightArea: number;
  /** index into BACKLIGHT_LEVELS (3 is representable but unknown) */
  backlightLevel: number;
  /** index into DIM_LED */
  dimLed: number;
  /** seconds */
  backlightTimeout: number;
  /** index into BATTERY_TYPES */
  batteryType: number;
  /** seconds; 0 = off */
  lowBatteryAlert: number;
  /** hours; 0 = no charge, 99 = default */
  batteryChargeTime: number;
  /** 0 = none, 1-20, 21 Favorites, 22 Skywarn */
  defaultScanList: number;
  /** 20 entries */
  scanListEnabled: boolean[];
  /** 20 names, up to 16 chars */
  scanListNames: string[];
  /** 10 strings (QTEXT1..QTEXT0), up to 16 chars */
  quickText: string[];
  /** 8 x [r, g, b] */
  ledPresets: number[][];
  /** Read-only: 12 LE16 counts (NiMH, Alkaline, NiCad x Icon Off/On, Blink Off/On). Ignored by encode. */
  batteryThresholds: number[];
}

export class GeneralError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeneralError";
  }
}

type BoolKey = {
  [K in keyof GeneralConfig]: GeneralConfig[K] extends boolean ? K : never;
}[keyof GeneralConfig];
type NumKey = {
  [K in keyof GeneralConfig]: GeneralConfig[K] extends number ? K : never;
}[keyof GeneralConfig];

/** [field, offset, mask, inverted]: a checkbox stored as one bit */
const FLAGS: ReadonlyArray<readonly [BoolKey, number, number, boolean]> = [
  ["digitalAgc", 0x02, 0x02, false],
  ["keyRepeat", 0x02, 0x04, false],
  ["superTrack", 0x02, 0x20, false],
  ["keyBeeps", 0x4c, 0x04, false],
  ["priorityOnWhenScanning", 0x6f0, 0x01, false],
  ["priorityInterruptsTalkgroup", 0x6f0, 0x02, false],
  ["ignoreToneSettings", 0x6f0, 0x04, false],
  ["tempLockoutRequiresFunc", 0x6f0, 0x10, false],
  ["dupeCheckChecksTone", 0x6f0, 0x20, false],
  ["showCcInformation", 0x6f0, 0x40, false],
  ["wildcardIgnoresStoredTalkgroups", 0x6f0, 0x80, false],
  ["enableHitCounts", 0x6d5, 0x02, true], // bit clear = enabled
  ["enableCcDump", 0x6d5, 0x04, false],
  ["showTrunkingChannel", 0x6d5, 0x20, false],
  ["enableDspDump", 0x6d5, 0x40, false],
  ["enableFlexStep", 0x6d5, 0x80, false],
  ["enableRadioIdDisplay", 0x07, 0x20, false],
  ["useCanadianBandPlan", 0x07, 0x40, false],
  ["useRadioIdAlertValues", 0x07, 0x80, false],
];

/** [field, offset, mask, shift, count]: an index stored in some bits of a byte */
const BITFIELDS: ReadonlyArray<readonly [NumKey, number, number, number, number]> = [
  ["soundMode", 0x4c, 0x01, 0, 2],
  ["alerts", 0x4b, 0x03, 0, 4],
  ["backlightArea", 0x07, 0x03, 0, 3],
  ["backlightLevel", 0x07, 0x0c, 2, 3],
  ["dimLed", 0x07, 0x10, 4, 2],
];

/** [field, offset, min, max]: a whole byte */
const BYTES: ReadonlyArray<readonly [NumKey, number, number, number]> = [
  ["displayContrast", 0x09, 1, 31],
  ["backlightMode", 0x06, 0, 4],
  ["backlightTimeout", 0x08, 0, 255],
  ["batteryType", 0x57, 0, 2],
  ["channelsPerCheck", 0x6f1, 0, 255],
  ["checkInterval", 0x6f2, 0, 255],
  ["lcdBlinkOn", 0x6d7, 1, 250],
  ["lcdBlinkOff", 0x6d8, 1, 250],
  ["ledBlinkOn", 0x6d9, 1, 250],
  ["ledBlinkOff", 0x6da, 1, 250],
  ["batteryChargeTime", 0x6ef, 0, 99],
  ["lowBatteryAlert", 0x6f6, 0, 255],
  ["defaultScanList", 0x29a, 0, 22],
];

const WELCOME = 0x0a; // 4 x 16
const QUICK_TEXT = 0x70; // 10 x (16 + 00), stride 17
const LED_PRESETS = 0x11a; // 8 x RGB
const SCAN_LISTS = 0x132; // 20 x (16 name + 00 + enable), stride 18
const THRESHOLDS = 0x58; // 12 x LE16

// ---------------------------------------------------------------- checksum

function need(image: Uint8Array): void {
  if (image.length < GENERAL_LEN) {
    throw new GeneralError(`need at least ${GENERAL_LEN} bytes, got ${image.length}`);
  }
}

/** The value that makes sum(image[0..0x6FB)) + checksum equal 5 (mod 65536). */
export function generalChecksum(image: Uint8Array): number {
  need(image);
  let sum = 0;
  for (let i = 0; i < CHECKSUM_OFFSET; i++) sum += image[i]!;
  return (CHECKSUM_TARGET - sum) & 0xffff;
}

export function generalChecksumOk(image: Uint8Array): boolean {
  need(image);
  const stored = image[CHECKSUM_OFFSET]! | (image[CHECKSUM_OFFSET + 1]! << 8);
  return stored === generalChecksum(image);
}

// ------------------------------------------------------------------ decode

function text(image: Uint8Array, off: number): string {
  let s = "";
  for (let i = 0; i < 16; i++) {
    const c = image[off + i]!;
    s += c < 0x80 ? String.fromCharCode(c) : "�";
  }
  return s.replace(/ +$/, "");
}

export function decodeGeneral(image: Uint8Array): GeneralConfig {
  need(image);
  const g = {} as Record<string, unknown>;
  g.welcome = [0, 1, 2, 3].map((i) => text(image, WELCOME + 16 * i));
  for (const [name, off, mask, inv] of FLAGS) g[name] = !!(image[off]! & mask) !== inv;
  for (const [name, off, mask, shift] of BITFIELDS) g[name] = (image[off]! & mask) >> shift;
  for (const [name, off] of BYTES) g[name] = image[off]!;
  g.scanListNames = Array.from({ length: 20 }, (_, i) => text(image, SCAN_LISTS + 18 * i));
  g.scanListEnabled = Array.from({ length: 20 }, (_, i) => image[SCAN_LISTS + 18 * i + 17]! !== 0);
  g.quickText = Array.from({ length: 10 }, (_, i) => text(image, QUICK_TEXT + 17 * i));
  g.ledPresets = Array.from({ length: 8 }, (_, i) => Array.from(image.subarray(LED_PRESETS + 3 * i, LED_PRESETS + 3 * i + 3)));
  g.batteryThresholds = Array.from({ length: 12 }, (_, i) => image[THRESHOLDS + 2 * i]! | (image[THRESHOLDS + 2 * i + 1]! << 8));
  return g as unknown as GeneralConfig;
}

// ------------------------------------------------------------------ encode

function checkText(label: string, s: string): void {
  if (s.length > 16) throw new GeneralError(`${label} ${JSON.stringify(s)} is longer than 16 characters`);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x80) throw new GeneralError(`${label} ${JSON.stringify(s)} must be ASCII`);
    if (c < 0x20 || c === 0x7f) throw new GeneralError(`${label} ${JSON.stringify(s)} contains control characters`);
  }
}

function checkLen(label: string, seq: unknown[], n: number): void {
  if (!Array.isArray(seq) || seq.length !== n) {
    throw new GeneralError(`${label} needs ${n} entries, got ${Array.isArray(seq) ? seq.length : "none"}`);
  }
}

const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Return a copy of `base` with `cfg` written over it (same length as `base`). */
export function encodeGeneral(cfg: GeneralConfig, base: Uint8Array): Uint8Array {
  need(base);
  const before = decodeGeneral(base);
  const out = Uint8Array.from(base);

  checkLen("welcome", cfg.welcome, 4);
  checkLen("scanListEnabled", cfg.scanListEnabled, 20);
  checkLen("scanListNames", cfg.scanListNames, 20);
  checkLen("quickText", cfg.quickText, 10);
  checkLen("ledPresets", cfg.ledPresets, 8);

  const textField = (label: string, now: string, old: string, off: number) => {
    if (now === old) return;
    checkText(label, now);
    const padded = now.padEnd(16, " ");
    for (let i = 0; i < 16; i++) out[off + i] = padded.charCodeAt(i);
  };

  for (let i = 0; i < 4; i++) textField(`welcome line ${i + 1}`, cfg.welcome[i]!, before.welcome[i]!, WELCOME + 16 * i);
  for (let i = 0; i < 20; i++) {
    textField(`scan list ${i + 1} name`, cfg.scanListNames[i]!, before.scanListNames[i]!, SCAN_LISTS + 18 * i);
    if (cfg.scanListEnabled[i] !== before.scanListEnabled[i]) {
      out[SCAN_LISTS + 18 * i + 17] = cfg.scanListEnabled[i] ? 1 : 0;
    }
  }
  for (let i = 0; i < 10; i++) textField(`quick text ${i + 1}`, cfg.quickText[i]!, before.quickText[i]!, QUICK_TEXT + 17 * i);
  for (let i = 0; i < 8; i++) {
    const rgb = cfg.ledPresets[i]!;
    if (sameList(rgb, before.ledPresets[i]!)) continue;
    if (rgb.length !== 3 || rgb.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) {
      throw new GeneralError(`LED preset ${i} must be three values 0..255`);
    }
    out.set(rgb, LED_PRESETS + 3 * i);
  }

  for (const [name, off, mask, inv] of FLAGS) {
    if (cfg[name] === before[name]) continue;
    const on = !!cfg[name] !== inv;
    out[off] = on ? out[off]! | mask : out[off]! & ~mask & 0xff;
  }
  for (const [name, off, mask, shift, count] of BITFIELDS) {
    const now = cfg[name];
    if (now === before[name]) continue;
    if (!Number.isInteger(now) || now < 0 || now >= count) {
      throw new GeneralError(`${name} ${now} out of range 0..${count - 1}`);
    }
    out[off] = (out[off]! & ~mask & 0xff) | (now << shift);
  }
  for (const [name, off, lo, hi] of BYTES) {
    const now = cfg[name];
    if (now === before[name]) continue;
    if (!Number.isInteger(now) || now < lo || now > hi) {
      throw new GeneralError(`${name} ${now} out of range ${lo}..${hi}`);
    }
    out[off] = now;
  }

  refreshChecksum(out, base);
  return out;
}

/**
 * Recompute the checksum in `out` if (and only if) the checksummed bytes differ
 * from `base`. Shared by every codec that writes inside 0x0000-0x06FA.
 */
export function refreshChecksum(out: Uint8Array, base: Uint8Array): void {
  for (let i = 0; i < CHECKSUM_OFFSET; i++) {
    if (out[i] !== base[i]) return repairChecksum(out);
  }
}

/** Make the checksum in `image` match its settings, as they are. It cannot tell whether a setting is damaged. */
export function repairChecksum(image: Uint8Array): void {
  const cs = generalChecksum(image);
  image[CHECKSUM_OFFSET] = cs & 0xff;
  image[CHECKSUM_OFFSET + 1] = cs >> 8;
}
