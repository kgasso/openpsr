// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The scanner's 4 by 16 character screen as dots. The 5 by 7 patterns were drawn for
 * OpenPSR from photos of the display; they are not read from the scanner. DOM-free.
 */

/** Seven rows per character, one base-32 digit each; bit 16 is the leftmost dot. */
const PACKED: Readonly<Record<number, string>> = {
  0x20: "0000000", 0x21: "4444404", 0x22: "aaa0000", 0x23: "aavavaa", 0x24: "4fke5u4", 0x25: "op248j3",
  0x26: "cik8lid", 0x27: "c480000", 0x28: "2488842", 0x29: "8422248", 0x2a: "04lel40", 0x2b: "044v440",
  0x2c: "0000c48", 0x2d: "000v000", 0x2e: "00000cc", 0x2f: "01248g0", 0x30: "ehjlphe", 0x31: "4c4444e",
  0x32: "eh1248v", 0x33: "v2421he", 0x34: "26aiv22", 0x35: "vgu11he", 0x36: "68guhhe", 0x37: "v124888",
  0x38: "ehhehhe", 0x39: "ehhf12c", 0x3a: "0cc0cc0", 0x3b: "0cc0c48", 0x3c: "248g842", 0x3d: "00v0v00",
  0x3e: "8421248", 0x3f: "eh12404", 0x40: "eh1dlle", 0x41: "ehhvhhh", 0x42: "uhhuhhu", 0x43: "ehggghe",
  0x44: "sihhhis", 0x45: "vgguggv", 0x46: "vgguggg", 0x47: "ehgnhhf", 0x48: "hhhvhhh", 0x49: "e44444e",
  0x4a: "72222ic", 0x4b: "hikokih", 0x4c: "ggggggv", 0x4d: "hrllhhh", 0x4e: "hhpljhh", 0x4f: "ehhhhhe",
  0x50: "uhhuggg", 0x51: "ehhhlid", 0x52: "uhhukih", 0x53: "fgge11u", 0x54: "v444444", 0x55: "hhhhhhe",
  0x56: "hhhhha4", 0x57: "hhhllla", 0x58: "hha4ahh", 0x59: "hhha444", 0x5a: "v1248gv", 0x5b: "e88888e",
  0x5c: "0g84210", 0x5d: "e22222e", 0x5e: "4ah0000", 0x5f: "000000v", 0x60: "8420000", 0x61: "00e1fhf",
  0x62: "ggmphhu", 0x63: "00egghe", 0x64: "11djhhf", 0x65: "00ehvge", 0x66: "698s888", 0x67: "00fhf1e",
  0x68: "ggmphhh", 0x69: "40c444e", 0x6a: "20622ic", 0x6b: "ggikoki", 0x6c: "c44444e", 0x6d: "00qllhh",
  0x6e: "00mphhh", 0x6f: "00ehhhe", 0x70: "00uhugg", 0x71: "00djf11", 0x72: "00mpggg", 0x73: "00ege1u",
  0x74: "88s8896", 0x75: "00hhhjd", 0x76: "00hhha4", 0x77: "00hhlla", 0x78: "00ha4ah", 0x79: "00hhf1e",
  0x7a: "00v248v", 0x7b: "2448442", 0x7c: "4444444", 0x7d: "8442448", 0x7e: "008l200", 0xcd: "000cc00",
  0xf6: "gosusog", 0xf7: "137f731",
};

/** Character code to its seven rows. F6, F7 and CD are the scanner's own marks. */
export const GLYPHS: Readonly<Record<number, readonly number[]>> = Object.fromEntries(
  Object.entries(PACKED).map(([code, rows]) => [code, [...rows].map((d) => parseInt(d, 32))]),
);

export const LCD_UNKNOWN = GLYPHS[0x3f]!; // "?"

export const glyphFor = (code: number): readonly number[] => GLYPHS[code] ?? LCD_UNKNOWN;

export const LCD_ROWS = 4;
export const LCD_COLUMNS = 16;

export interface Dot {
  row: number;
  col: number;
  /** 0-4 across and 0-6 down within the cell */
  x: number;
  y: number;
}

/** The lit dots of a screen's 64 bytes. */
export function lcdDots(bytes: ArrayLike<number>): Dot[] {
  const out: Dot[] = [];
  for (let i = 0; i < LCD_ROWS * LCD_COLUMNS; i++) {
    const rows = glyphFor(bytes[i] ?? 0x20);
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 5; x++) if (rows[y]! & (16 >> x)) out.push({ row: Math.floor(i / LCD_COLUMNS), col: i % LCD_COLUMNS, x, y });
  }
  return out;
}

/** Screen bytes for up to four lines of plain text, for what OpenPSR itself shows. */
export function textBytes(lines: readonly string[]): Uint8Array {
  const text = Array.from({ length: LCD_ROWS }, (_, i) => (lines[i] ?? "").padEnd(LCD_COLUMNS).slice(0, LCD_COLUMNS)).join("");
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}
