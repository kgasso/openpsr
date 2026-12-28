// SPDX-License-Identifier: GPL-3.0-or-later
import { ScannerImage, defaultConventional, defaultLimitSearch, defaultSweeper, defaultTrunkSystem } from "@openpsr/core/psr500";
import { describe, expect, it } from "vitest";
import { describeChanges, fieldChanges, summaryLine } from "../src/radios/psr500/lib/changes";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** Made-up programming: two channels, a system with two talkgroups, a limit search and a sweeper. */
function scene() {
  const img = new ScannerImage(blank());
  const c1 = img.addConventional({ ...defaultConventional(), tag: "CH ONE", frequencyHz: 151_000_000 });
  const c2 = img.addConventional({ ...defaultConventional(), tag: "CH TWO", frequencyHz: 152_000_000 });
  const sys = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS A", systemType: 3 });
  const t1 = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "ALPHA", talkgroupId: 100 });
  const t2 = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "BRAVO", talkgroupId: 200 });
  const s = img.addSearchObject({ ...defaultLimitSearch(), tag: "LIMIT A" });
  const w = img.addSweeper({ ...defaultSweeper(), tag: "SWEEP A" });
  return { img, c1, c2, sys, t1, t2, s, w };
}

const find = (c: ReturnType<typeof describeChanges>, title: string) => c.groups.find((g) => g.title === title);

describe("what a write changes", () => {
  it("finds nothing when the images are the same", () => {
    const x = scene();
    const c = describeChanges(x.img.toBytes(), x.img.toBytes());
    expect(c.groups).toEqual([]);
    expect(c.hitCounts).toBe(0);
    expect(c.notes).toEqual([]);
    expect(summaryLine(c)).toMatch(/No settings or objects differ/);
  });

  it("names a changed channel with the old and new values", () => {
    const x = scene();
    const before = x.img.toBytes();
    x.img.setConventional(x.c1, { ...x.img.getConventional(x.c1), frequencyHz: 151_500_000, lockout: true, mode: 2, scanLists: [1, 3] });
    const g = find(describeChanges(before, x.img.toBytes()), "Channels")!;
    expect(g.added).toEqual([]);
    expect(g.changed).toHaveLength(1);
    expect(g.changed[0]).toContain("151.500 CH ONE");
    expect(g.changed[0]).toContain("Frequency: 151.000 → 151.500");
    expect(g.changed[0]).toContain("Lockout: No → Yes");
    expect(g.changed[0]).toContain("Mode: AUTO → NFM");
    expect(g.changed[0]).toContain("Scan Lists: 1 → 1, 3");
  });

  it("lists added and removed channels, talkgroups, systems, searches and sweepers", () => {
    const x = scene();
    const before = x.img.toBytes();
    x.img.deleteConventional(x.c2);
    x.img.addConventional({ ...defaultConventional(), tag: "NEW CH", frequencyHz: 460_000_000 });
    x.img.deleteTalkgroup(x.t2);
    x.img.addTalkgroup({ ...x.img.defaultTalkgroup(x.sys), tag: "CHARLIE", talkgroupId: 300 });
    x.img.deleteSearchObject(x.s);
    x.img.deleteSweeper(x.w);
    x.img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS B" });
    const c = describeChanges(before, x.img.toBytes());
    expect(find(c, "Channels")).toMatchObject({ added: ["460.000 NEW CH"], removed: ["152.000 CH TWO"] });
    expect(find(c, "Talkgroups")).toMatchObject({ added: ["300 CHARLIE (SYS A)"], removed: ["200 BRAVO (SYS A)"] });
    expect(find(c, "Trunking systems")).toMatchObject({ added: ["SYS B"] });
    expect(find(c, "Search objects")?.removed).toEqual(["LIMIT A"]);
    expect(find(c, "Sweepers")?.removed).toEqual(["SWEEP A"]);
    const line = summaryLine(c);
    expect(line).toContain("1 channel added");
    expect(line).toContain("1 talkgroup removed");
    expect(line).toContain("1 sweeper removed");
  });

  it("describes setting changes under Settings", () => {
    const x = scene();
    const before = x.img.toBytes();
    x.img.setGeneral({ ...x.img.getGeneral(), welcome: ["A", "B", "C", "D"] } as never);
    const c = describeChanges(before, x.img.toBytes());
    expect(find(c, "Settings")!.changed.some((l) => l.startsWith("General:"))).toBe(true);
    expect(summaryLine(c)).toMatch(/setting/);
  });

  it("counts objects whose hit counts differ", () => {
    const x = scene();
    const before = x.img.toBytes();
    const raw = x.img.toBytes();
    const at = ScannerImage.recordOffset(x.c1);
    raw[at + 0x18] = 7;
    const c = describeChanges(before, raw);
    expect(c.hitCounts).toBe(1);
    expect(summaryLine(c)).toContain("1 hit count changed");
  });

  it("says when the images cannot be compared", () => {
    const c = describeChanges(new Uint8Array(10), new Uint8Array(10));
    expect(c.groups).toEqual([]);
    expect(c.notes[0]).toMatch(/could not be compared/);
  });
});

describe("field changes", () => {
  it("shows booleans, numbers, lists and text in plain words, and caps the list", () => {
    expect(fieldChanges({ a: true, b: [1, 2], c: "x " }, { a: false, b: [], c: "y" })).toEqual(["A: Yes → No", "B: 1, 2 → none", 'C: "x" → "y"']);
    const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i]));
    const other = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i + 1]));
    const out = fieldChanges(many, other);
    expect(out).toHaveLength(7);
    expect(out[6]).toBe("and 3 more");
  });
});
