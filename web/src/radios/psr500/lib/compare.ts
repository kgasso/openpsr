// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The pieces of "Compare with another file" that need no DOM: reading the other file and counting what
 * differs. The listing itself is `describeChanges` (changes.ts), the one the Write dialog shows.
 */
import { imageFromFileBytes, isGr5, validateImage } from "@openpsr/core/psr500";

/** The bytes of an image file to compare with. Throws a message fit to show when it is not one. */
export function readComparisonFile(name: string, raw: Uint8Array): Uint8Array {
  if (isGr5(raw)) {
    throw new Error(`${name} is an ARC500 file. It holds no settings to compare; "Copy from file" shows what it holds.`);
  }
  const bytes = imageFromFileBytes(raw);
  const problems = validateImage(bytes);
  if (problems.length) throw new Error(`${name}: ${problems.join("; ")}`);
  return bytes;
}

/** How many bytes differ; a length difference counts each byte of the longer one that the shorter lacks. */
export function differingBytes(a: Uint8Array, b: Uint8Array): number {
  let n = Math.abs(a.length - b.length);
  const common = Math.min(a.length, b.length);
  for (let i = 0; i < common; i++) if (a[i] !== b[i]) n++;
  return n;
}

/** Which way a comparison reads: from the other file to this image, or the reverse. */
export type CompareDirection = "to-this" | "to-other";
