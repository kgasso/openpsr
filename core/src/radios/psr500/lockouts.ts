// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The search/sweeper lockout frequency list (docs/radios/psr500/memory-map.md, 0x029B-0x0588).
 *
 * A packed, ascending list of 3-byte little-endian entries in 625 Hz units; unused space is zero
 * and a zero entry ends the list. The region is inside the checksummed General Configuration
 * area, so every change refreshes the checksum.
 */
import { FREQ_STEP_HZ } from "./conventional";
import { refreshChecksum } from "./general";

export const LOCKOUT_OFFSET = 0x029b;
export const LOCKOUT_END = 0x0589; // exclusive
/** 750 bytes = 250 entries. */
export const LOCKOUT_CAPACITY = (LOCKOUT_END - LOCKOUT_OFFSET) / 3;

export class LockoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LockoutError";
  }
}

function need(image: Uint8Array): void {
  if (image.length < LOCKOUT_END) throw new LockoutError(`need at least ${LOCKOUT_END} bytes, got ${image.length}`);
}

/** The locked-out frequencies in Hz, in stored order (kept ascending). */
export function decodeLockouts(image: Uint8Array): number[] {
  need(image);
  const out: number[] = [];
  for (let o = LOCKOUT_OFFSET; o + 3 <= LOCKOUT_END; o += 3) {
    const steps = image[o]! | (image[o + 1]! << 8) | (image[o + 2]! << 16);
    if (steps === 0) break;
    out.push(steps * FREQ_STEP_HZ);
  }
  return out;
}

/**
 * Return a copy of `base` with the lockout list replaced by `hz` (sorted ascending, the
 * observed order). An unchanged list returns the bytes untouched.
 */
export function encodeLockouts(hz: number[], base: Uint8Array): Uint8Array {
  need(base);
  const now = [...hz].sort((a, b) => a - b);
  const before = decodeLockouts(base);
  if (hz.length === before.length && hz.every((v, i) => v === before[i])) return Uint8Array.from(base);
  if (now.length > LOCKOUT_CAPACITY) {
    throw new LockoutError(`the lockout list holds at most ${LOCKOUT_CAPACITY} frequencies, got ${now.length}`);
  }
  for (let i = 0; i < now.length; i++) {
    const f = now[i]!;
    if (!Number.isInteger(f) || f <= 0 || f % FREQ_STEP_HZ !== 0) {
      throw new LockoutError(`lockout frequency ${f} Hz must be a positive multiple of ${FREQ_STEP_HZ} Hz`);
    }
    if (f / FREQ_STEP_HZ >= 1 << 24) throw new LockoutError(`lockout frequency ${f} Hz is out of range`);
    if (i > 0 && f === now[i - 1]) throw new LockoutError(`lockout frequency ${f} Hz is listed twice`);
  }
  const out = Uint8Array.from(base);
  out.fill(0, LOCKOUT_OFFSET, LOCKOUT_END);
  now.forEach((f, i) => {
    const steps = f / FREQ_STEP_HZ;
    const o = LOCKOUT_OFFSET + 3 * i;
    out[o] = steps & 0xff;
    out[o + 1] = (steps >> 8) & 0xff;
    out[o + 2] = (steps >> 16) & 0xff;
  });
  refreshChecksum(out, base);
  return out;
}
