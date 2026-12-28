// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Conventional object record codec (docs/radios/psr500/memory-map.md).
 *
 * A record is 32 bytes. `decodeConventional` reads one; `encodeConventional`
 * writes the fields back *over a base record*, so every bit and byte that is
 * not understood (+0x14 terminator, +0x18..0x19, spare bits) is preserved.
 * decode -> encode(base = raw) is byte-identical.
 */

export const RECORD_SIZE = 32;
export const FREQ_STEP_HZ = 625;

export const MODES = ["AM", "FM", "NFM", "AUTO"] as const;
/** Values 0..7 in stored order; every one confirmed by diffing a saved object. */
export const ALARMS = ["None", "Chirp", "HiLo", "Alert", "Ring", "2Chirp", "HiLoF", "DTMF"] as const;
export const BACKLIGHT = ["Off", "On", "Flash"] as const;
/** The delay times a channel or talkgroup is offered, in 0.1 s units: 0.5 to 25 s. */
export const DELAY_TENTHS: readonly number[] = Array.from({ length: 50 }, (_, i) => (i + 1) * 5);
export const LED_COLORS = ["Off", "Red", "Yellow", "Green", "Aqua", "Blue", "Magenta", "White"] as const;
export const SQUELCH_TYPES = ["None", "CTCSS", "DCS", "NAC", "Search"] as const;

/**
 * Index 0 is "Srch"; 52 entries, ending 254.1, in stored-index order.
 * The whole list has been validated.
 */
export const CTCSS_TONES: readonly (number | null)[] = [
  null, 67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4,
  100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3,
  146.2, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9,
  183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7,
  229.1, 233.6, 241.8, 250.3, 254.1,
];
/**
 * Index 0 is "Srch", then 112 codes in stored-index order (the list adds 006, 007, 015, 017, 021, 050,
 * 141 and 214 to the usual 104). The whole list has been validated; there are
 * no inverted codes, which these scanners do not support.
 */
export const DCS_CODES: readonly (string | null)[] = [
  null,"006", "007", "015", "017", "021", "023", "025",
  "026", "031", "032", "036", "043", "047", "050", "051", "053", "054", "065", "071", "072", "073", "074",
  "114", "115", "116", "122", "125", "131", "132", "134", "141", "143", "145", "152", "155", "156", "162",
  "165", "172", "174", "205", "212", "214", "223", "225", "226", "243", "244", "245", "246", "251", "252",
  "255", "261", "263", "265", "266", "271", "274", "306", "311", "315", "325", "331", "332", "343", "346",
  "351", "356", "364", "365", "371", "411", "412", "413", "423", "431", "432", "445", "446", "452", "454",
  "455", "462", "464", "465", "466", "503", "506", "516", "523", "526", "532", "546", "565", "606", "612",
  "624", "627", "631", "632", "654", "662", "664", "703", "712", "723", "731", "732", "734", "743", "754",
];

export interface Conventional {
  tag: string;
  frequencyHz: number;
  /** index into MODES */
  mode: number;
  superTrack: boolean;
  /** index into SQUELCH_TYPES (0..7 representable) */
  squelchType: number;
  /** CTCSS/DCS table index, or 12-bit NAC */
  squelchValue: number;
  /** scan lists 1..20, ascending */
  scanLists: number[];
  favorites: boolean;
  skywarn: boolean;
  priority: boolean;
  digitalAgc: boolean;
  attenuator: boolean;
  /** index into BACKLIGHT (3 is not a known setting but survives round trips) */
  backlight: number;
  lockout: boolean;
  delayEnabled: boolean;
  /** 0.1 s units; the UI allows 5..250 */
  delayTenths: number;
  audioBoost: boolean;
  /** index into ALARMS */
  alarm: number;
  ledLatch: boolean;
  /** index into LED_COLORS */
  ledColor: number;
  ledFlash: boolean;
}

export class CodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodecError";
  }
}

const b = (v: boolean): number => (v ? 1 : 0);

function decodeTag(r: Uint8Array): string {
  let s = "";
  for (let i = 4; i < 0x14; i++) {
    const c = r[i]!;
    s += c < 0x80 ? String.fromCharCode(c) : "�";
  }
  return s.replace(/ +$/, "");
}

export function decodeConventional(r: Uint8Array): Conventional {
  if (r.length !== RECORD_SIZE) {
    throw new CodecError(`record must be ${RECORD_SIZE} bytes, got ${r.length}`);
  }
  // Bytes 1-2 are a little-endian mask of lists 1-16 (byte 1 = lists 1-8, byte 2 = lists 9-16);
  // byte 3 holds lists 17-20, Favorites (0x10) and Skywarn (0x20). Byte 0 is the object kind.
  const w0 = r[1]! | (r[2]! << 8);
  const w1 = r[3]!;
  const fa = r[0x15]!;
  const al = r[0x16]!;
  const mb = r[0x1d]!;
  const scanLists: number[] = [];
  for (let i = 0; i < 16; i++) if ((w0 >> i) & 1) scanLists.push(i + 1);
  for (let i = 0; i < 4; i++) if ((w1 >> i) & 1) scanLists.push(17 + i);
  const raw24 = r[0x1a]! | (r[0x1b]! << 8) | (r[0x1c]! << 16);
  return {
    tag: decodeTag(r),
    frequencyHz: raw24 * FREQ_STEP_HZ,
    mode: mb & 3,
    superTrack: !!(mb & 0x80),
    squelchType: (mb >> 4) & 7,
    squelchValue: r[0x1e]! | (r[0x1f]! << 8),
    scanLists,
    favorites: !!(w1 & 0x10),
    skywarn: !!(w1 & 0x20),
    priority: !!(fa & 0x01),
    digitalAgc: !!(fa & 0x02),
    attenuator: !!(fa & 0x04),
    backlight: (fa >> 3) & 3,
    lockout: !!(fa & 0x20),
    delayEnabled: !!(fa & 0x40),
    delayTenths: r[0x17]!,
    audioBoost: !!(fa & 0x80),
    alarm: al & 7,
    ledLatch: !!(al & 0x08),
    ledColor: (al >> 4) & 7,
    ledFlash: !!(al & 0x80),
  };
}

function checkInt(name: string, v: number, lo: number, hiExclusive: number): void {
  if (!Number.isInteger(v) || v < lo || v >= hiExclusive) {
    throw new CodecError(`${name} ${v} out of range ${lo}..${hiExclusive - 1}`);
  }
}

function validate(rec: Conventional): void {
  if (!Number.isInteger(rec.frequencyHz) || rec.frequencyHz % FREQ_STEP_HZ !== 0) {
    throw new CodecError(`frequency ${rec.frequencyHz} Hz is not a multiple of ${FREQ_STEP_HZ} Hz`);
  }
  const steps = rec.frequencyHz / FREQ_STEP_HZ;
  if (steps < 0 || steps >= 1 << 24) throw new CodecError("frequency out of range");
  checkInt("mode", rec.mode, 0, MODES.length);
  checkInt("alarm", rec.alarm, 0, ALARMS.length);
  // backlight 3 is representable in the 2-bit field, so allow it to round-trip.
  checkInt("backlight", rec.backlight, 0, 4);
  checkInt("ledColor", rec.ledColor, 0, LED_COLORS.length);
  checkInt("squelchType", rec.squelchType, 0, 8);
  checkInt("delayTenths", rec.delayTenths, 0, 256);
  checkInt("squelchValue", rec.squelchValue, 0, 0x10000);
  const bad = rec.scanLists.filter((n) => !Number.isInteger(n) || n < 1 || n > 20);
  if (bad.length) throw new CodecError(`scan lists out of range 1..20: ${bad.join(",")}`);
}

/** Write `rec` over `base` and return the new 32 bytes. `base` is not modified. */
export function encodeConventional(rec: Conventional, base: Uint8Array): Uint8Array {
  if (base.length !== RECORD_SIZE) {
    throw new CodecError(`base record must be ${RECORD_SIZE} bytes, got ${base.length}`);
  }
  validate(rec);
  const r = Uint8Array.from(base);

  // Scan lists: own bytes 1 and 2 and bits 0..5 of byte 3; byte 0 (object kind) and
  // the top two bits of byte 3 are kept as they were.
  let w0 = 0;
  let w1 = base[3]! & 0xc0;
  for (const n of rec.scanLists) {
    if (n <= 16) w0 |= 1 << (n - 1);
    else w1 |= 1 << (n - 17);
  }
  if (rec.favorites) w1 |= 0x10;
  if (rec.skywarn) w1 |= 0x20;
  r[1] = w0 & 0xff;
  r[2] = w0 >> 8;
  r[3] = w1;

  // Tag: only rewrite when it changed, so odd padding in the original survives.
  if (rec.tag !== decodeTag(r)) {
    if (rec.tag.length > 16) throw new CodecError(`tag ${JSON.stringify(rec.tag)} is longer than 16 characters`);
    const padded = rec.tag.padEnd(16, " ");
    for (let i = 0; i < 16; i++) {
      const c = padded.charCodeAt(i);
      if (c >= 0x80) throw new CodecError(`tag ${JSON.stringify(rec.tag)} must be ASCII`);
      if (c < 0x20 || c === 0x7f) throw new CodecError(`tag ${JSON.stringify(rec.tag)} contains control characters`);
      r[4 + i] = c;
    }
  }

  // Flags A (+0x15): all 8 bits owned.
  r[0x15] =
    b(rec.priority) | (b(rec.digitalAgc) << 1) | (b(rec.attenuator) << 2) |
    (rec.backlight << 3) | (b(rec.lockout) << 5) | (b(rec.delayEnabled) << 6) |
    (b(rec.audioBoost) << 7);
  // Alert (+0x16): bits0-2 alarm, bit3 latch, bits4-6 color, bit7 flash.
  r[0x16] = rec.alarm | (b(rec.ledLatch) << 3) | (rec.ledColor << 4) | (b(rec.ledFlash) << 7);
  r[0x17] = rec.delayTenths;
  // +0x18..0x19 hit count, written by the scanner: untouched.
  const steps = rec.frequencyHz / FREQ_STEP_HZ;
  r[0x1a] = steps & 0xff;
  r[0x1b] = (steps >> 8) & 0xff;
  r[0x1c] = (steps >> 16) & 0xff;
  // Mode/squelch (+0x1D): bits 2-3 unowned, keep from base.
  r[0x1d] = rec.mode | (base[0x1d]! & 0x0c) | (rec.squelchType << 4) | (b(rec.superTrack) << 7);
  r[0x1e] = rec.squelchValue & 0xff;
  r[0x1f] = rec.squelchValue >> 8;
  return r;
}

// ------------------------------------------------------------------ display

export function describeSquelch(rec: Conventional): string {
  const t = rec.squelchType;
  const v = rec.squelchValue;
  switch (t) {
    case 0: return "None";
    case 1:
      if (v === 0) return "CTCSS Srch";
      return v < CTCSS_TONES.length ? `CTCSS ${CTCSS_TONES[v]!.toFixed(1)}` : `CTCSS #${v}`;
    case 2: return v === 0 ? "DCS Srch" : v < DCS_CODES.length ? `DCS ${DCS_CODES[v]}` : `DCS #${v}`;
    case 3: return `NAC ${v.toString(16).toUpperCase().padStart(3, "0")}`;
    case 4: return "Search";
    default: return `?${t}`;
  }
}

export function describeLists(rec: Conventional): string {
  const names = [...rec.scanLists].sort((a, c) => a - c).map((n) => String(n).padStart(2, "0"));
  if (rec.favorites) names.push("Fav");
  if (rec.skywarn) names.push("Sky");
  return names.join(" ");
}

/** Delay in seconds, or null when delay is disabled. */
export function delaySeconds(rec: Conventional): number | null {
  return rec.delayEnabled ? rec.delayTenths / 10 : null;
}
