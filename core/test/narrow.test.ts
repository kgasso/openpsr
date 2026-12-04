// SPDX-License-Identifier: GPL-3.0-or-later
// "EDACS Narrow Invert" is bit 7 of R[1] (the system type byte). Replayed from two
// saved images (local only): a new EDACS Narrow system, then the same file with the box checked.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeTrunkSystem, encodeTrunkSystem, imageFromFileBytes, listTrunkSystems } from "../src/radios/psr500";
import { ROOT } from "./helpers";

const dir = join(ROOT, "research", "images", "narrow");
const have = existsSync(join(dir, "01_narrow_invert.bin"));
const load = (n: string) => imageFromFileBytes(new Uint8Array(readFileSync(join(dir, `${n}.bin`))));

describe.skipIf(!have)("EDACS Narrow Invert matches the saved reference output", () => {
  it("is kept when the type changes, within EDACS and across to P25 (which also resets ROAM to 95/75)", () => {
    const b = load("01_narrow_invert");
    const std = load("02_invert_to_standard");
    const p25 = load("03_standard_to_p25auto");
    const [head] = listTrunkSystems(b);
    expect(encodeTrunkSystem({ ...decodeTrunkSystem(b, head!), systemType: 4 }, b, head!)).toEqual(std);
    expect(encodeTrunkSystem({ ...decodeTrunkSystem(std, head!), systemType: 3 }, std, head!)).toEqual(p25);
    const s = decodeTrunkSystem(p25, head!);
    expect([s.systemType, s.edacsNarrowInvert, s.roamHigh, s.roamLow]).toEqual([3, true, 95, 75]);
  });

  it("is the only thing the checkbox changed", () => {
    const a = load("00_narrow");
    const b = load("01_narrow_invert");
    const [head] = listTrunkSystems(a);
    expect(listTrunkSystems(a)).toHaveLength(1);
    const before = decodeTrunkSystem(a, head!);
    const after = decodeTrunkSystem(b, head!);
    expect(before.systemType).toBe(5);
    expect(before.edacsNarrowInvert).toBe(false);
    expect(after.edacsNarrowInvert).toBe(true);
    expect({ ...after, edacsNarrowInvert: false }).toEqual(before);
    expect(encodeTrunkSystem({ ...before, edacsNarrowInvert: true }, a, head!)).toEqual(b);
    expect(encodeTrunkSystem({ ...after, edacsNarrowInvert: false }, b, head!)).toEqual(a);
  });
});
