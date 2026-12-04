// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/tgcsv.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { type Talkgroup, buildTalkgroupRows, initialMapping, planTalkgroupImport, talkgroupCsvHeader, talkgroupRow } from "../src/radios/psr500";
import { loadVectors } from "./helpers";

const V = loadVectors("tgcsv");

describe("talkgroup csv", () => {
  it("writes the same header and rows", () => {
    expect(talkgroupCsvHeader()).toEqual(V.header);
    for (const c of V.export) expect(talkgroupRow(c.talkgroup as Talkgroup)).toEqual(c.row);
  });

  it.each(V.imports as any[])("reads $name", (c) => {
    const start = initialMapping(c.rows);
    expect([start.header, start.mapping]).toEqual([c.header, c.mapping]);
    const built = buildTalkgroupRows(c.header ? c.rows.slice(1) : c.rows, c.mapping, { systemType: c.systemType }, c.header ? 2 : 1);
    expect(built.map((r) => (r.errors.length ? r.errors.length : r.patch))).toEqual(c.expected);
    expect(built.map((r) => r.warnings.length)).toEqual(c.warnings);
  });

  it("plans the same rows to add, skip and leave out", () => {
    for (const c of V.plans) {
      const built = buildTalkgroupRows((c.ids as string[]).map((i) => [i]), ["id"], { systemType: 0 });
      expect(planTalkgroupImport(built, c.existing as Talkgroup[], c.skipRepeats)).toEqual(c.plan);
    }
  });
});
