// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The keys that enter a frequency typed into the Remote tab's box: its digits and
 * point, which the scanner takes in Tune mode (docs/radios/psr500/protocol.md,
 * "The cursor"), and then ENT. DOM-free.
 */
import type { KeyName } from "@openpsr/core/psr500";

/** The span a search covers by default (a limit search starts at 25.0 to 1300.0 MHz). The scanner turns away what it does not cover. */
export const MIN_MHZ = 25;
export const MAX_MHZ = 1300;

export type FrequencyEntry = { ok: true; mhz: string; keys: KeyName[] } | { ok: false; error: string };

/**
 * Reads a frequency in MHz such as `146.52`, `146.520 MHz` or `462`. The keys are
 * the digits and the point as typed (a point with nothing after it is left out);
 * ENT is not among them.
 */
export function frequencyEntry(typed: string): FrequencyEntry {
  const text = typed.trim().replace(/\s*mhz$/i, "");
  if (!text) return { ok: false, error: "Type a frequency in MHz, such as 146.520." };
  const found = /^(\d{1,4})(?:\.(\d{0,6}))?$/.exec(text);
  if (!found) return { ok: false, error: `"${typed.trim()}" is not a frequency in MHz. Use digits and one point, with up to six places after it.` };
  const whole = found[1]!;
  const fraction = found[2] ?? "";
  const mhz = Number(`${whole}.${fraction || "0"}`);
  if (mhz < MIN_MHZ || mhz > MAX_MHZ) return { ok: false, error: `${text} MHz is outside ${MIN_MHZ} to ${MAX_MHZ} MHz.` };
  const keys = [...whole, ...(fraction ? [".", ...fraction] : [])] as KeyName[];
  return { ok: true, mhz: fraction ? `${whole}.${fraction}` : whole, keys };
}
