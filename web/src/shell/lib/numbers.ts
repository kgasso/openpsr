// SPDX-License-Identifier: GPL-3.0-or-later
/** Parsing and formatting that the shared field widgets use. */

export const STEP_HZ = 625;

/** 146.520, 851.0125: at least three decimals, trailing zeros beyond that dropped. */
export function formatMHz(hz: number, digits = 5): string {
  const [whole = "0", frac = ""] = (hz / 1e6).toFixed(digits).split(".");
  const trimmed = frac.replace(/0+$/, "");
  return `${whole}.${trimmed.padEnd(3, "0")}`;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * What an input box should hold after its value changed. Text that already reads as the new value is
 * left as typed ("14" stays "14" while 147.3 is being entered, not "14.000"); anything else, such as
 * after undo, is replaced by the value's usual form.
 */
export function draftFor<T>(draft: string, value: T, show: (v: T) => string, read?: (text: string) => T | undefined): string {
  return read && read(draft) === value ? draft : show(value);
}

/** "146.52" -> 146520000 Hz. Must land on a 625 Hz grid (the only radio type so far uses it). */
export function parseMHz(text: string): Parsed<number> {
  const t = text.trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d{0,6})?$/.test(t)) return { ok: false, error: "Enter a frequency in MHz, such as 146.52" };
  const hz = Math.round(parseFloat(t) * 1e6);
  if (hz % STEP_HZ !== 0) return { ok: false, error: "Frequencies move in 0.625 kHz steps (146.52, 146.5225 ...)" };
  return { ok: true, value: hz };
}

export function parseIntIn(text: string, min: number, max: number): Parsed<number> {
  const t = text.trim();
  if (!/^-?\d+$/.test(t)) return { ok: false, error: "Enter a whole number" };
  const v = Number(t);
  if (v < min || v > max) return { ok: false, error: `Enter a number from ${min} to ${max}` };
  return { ok: true, value: v };
}
