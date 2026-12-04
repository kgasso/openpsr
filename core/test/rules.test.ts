// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/rules.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { defaultTrunkSystem, extraCopies, findDuplicates, p25OffsetsPreset, rebanded800Preset, setFleetBlock, systemEnables, tableForType, withSystemType } from "../src/radios/psr500";
import { loadVectors } from "./helpers";

const V = loadVectors("rules");

describe("editing rules", () => {
  it("knows what each system type allows", () => {
    V.enables.forEach((e: unknown, t: number) => expect(systemEnables(t)).toEqual(e));
    V.tableKept.forEach((kept: number[], t: number) => expect([0, 1, 2].map((c) => tableForType(t, c))).toEqual(kept));
    expect(withSystemType({ ...defaultTrunkSystem(), trunkingTable: 0 }, 1)).toMatchObject({ systemType: 1, trunkingTable: 2 });
  });

  it.each(V.fleet as any[])("$name", (c) => {
    const before = [...c.before];
    expect(setFleetBlock(before, c.block, c.code)).toEqual(c.after);
    expect(before).toEqual(c.before);
  });

  it("has the same preset tables", () => {
    expect(p25OffsetsPreset()).toEqual(V.presets["p25-offsets"]);
    expect(rebanded800Preset()).toEqual(V.presets["800-rebanded"]);
  });

  it("finds the same duplicates", () => {
    const groups = findDuplicates((V.talkgroups as any[]).map((t) => ({ index: t.index, tg: t })));
    expect(groups.map((g) => g.members.map((m) => m.index))).toEqual(V.duplicateGroups);
    expect(extraCopies(groups)).toEqual(V.extraCopies);
  });
});
