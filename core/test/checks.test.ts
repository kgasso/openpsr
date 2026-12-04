// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/checks.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { ImageError, fromHex, safeUpload } from "../src";
import { IMAGE_SIZE, PSR500, POOL_OFFSET, TABLE_OFFSET, imageFaults } from "../src/radios/psr500";
import { FakeScanner, buildImage, fastTiming, loadVectors, rawRecord } from "./helpers";

type Case = { name: string; header: string; table: Record<string, string>; objects: Record<string, string>; faults: unknown[] };
const cases: Case[] = loadVectors("checks").cases;

function image(c: Case): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.set(fromHex(c.header), 0);
  img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  for (const [i, hex] of Object.entries(c.table)) img.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
  for (const [i, hex] of Object.entries(c.objects)) img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
  return img;
}

describe("image faults", () => {
  it.each(cases)("$name", (c) => {
    expect(imageFaults(image(c))).toEqual(c.faults);
    expect(PSR500.writeBlockers(image(c))).toHaveLength(c.faults.length);
  });

  it("safeUpload refuses a faulty image without talking to the scanner", async () => {
    const scanner = new FakeScanner(buildImage([rawRecord()]));
    const broken = image(cases.find((c) => c.name === "talkgroup whose system does not exist")!);
    await expect(safeUpload(PSR500, scanner, broken, { onBackup: () => {}, timing: fastTiming() })).rejects.toThrow(ImageError);
    await expect(safeUpload(PSR500, scanner, broken, { skipBackup: true, timing: fastTiming() })).rejects.toThrow(/does not exist/);
    expect(scanner.writes).toEqual([]);
  });
});
