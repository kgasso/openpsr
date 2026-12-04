// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Welcome text justification.
 *
 * The scanner stores only the 16-character lines, padded with spaces; "Left / Center / Right" is
 * only a matter of padding (docs/radios/psr500/memory-map.md, 0x000A). So alignment lives here, in the
 * web app: it pads a line when it is written to the image and is guessed back from the padding when
 * an image is loaded.
 *
 * Centering puts the spare space on the right when it is odd, which is what the factory text shows
 * ("Object Oriented" is 15 characters and has no leading space).
 */

export type Align = "left" | "center" | "right";
export const ALIGNS: readonly Align[] = ["left", "center", "right"];
export const WELCOME_WIDTH = 16;

/** The text of a line without its padding. */
export const lineContent = (line: string): string => line.trim();

/** A line padded for the given alignment. Trailing spaces are not kept: the codec pads the rest. */
export function alignLine(line: string, align: Align): string {
  const text = lineContent(line);
  if (text === "") return "";
  const spare = Math.max(0, WELCOME_WIDTH - text.length);
  const lead = align === "left" ? 0 : align === "center" ? Math.floor(spare / 2) : spare;
  return " ".repeat(lead) + text;
}

/**
 * Which alignments every non-empty line is consistent with. A 16-character line fits all three and
 * an empty line is no evidence, so this can be several; it is empty when someone padded by hand.
 */
export function matchingAligns(lines: readonly string[]): Align[] {
  const used = lines.map((l) => l.replace(/ +$/, "")).filter((l) => lineContent(l) !== "");
  return ALIGNS.filter((a) => used.every((l) => alignLine(l, a) === l));
}

/**
 * The alignment to show for these lines: the one they fit, `preferred` if several fit, or
 * "custom" when the padding was done by hand (the lines are then shown and edited as they are).
 */
export function detectAlign(lines: readonly string[], preferred: Align): Align | "custom" {
  const fits = matchingAligns(lines);
  if (fits.length === 0) return "custom";
  return fits.includes(preferred) ? preferred : fits[0]!;
}

/** All four lines re-padded for one alignment. */
export const alignAll = (lines: readonly string[], align: Align): string[] => lines.map((l) => alignLine(l, align));
