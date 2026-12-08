// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { fromHex } from "../src";
import { IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET, ScannerImage, defaultConventional, defaultTrunkSystem, transferObjects, transferSlots } from "../src/radios/psr500";
import { loadVectors } from "./helpers";

// spec/vectors/psr500/transfer.json is the contract between implementations.
describe("copying between images: vectors", () => {
  const V = loadVectors("transfer");
  const image = (s: { table: Record<string, string>; objects: Record<string, string> }): Uint8Array => {
    const img = new Uint8Array(IMAGE_SIZE);
    img.set([0x01, 0x05], 0);
    img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
    for (const [i, hex] of Object.entries(s.table)) img.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
    for (const [i, hex] of Object.entries(s.objects)) img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
    return img;
  };

  it.each<any>(V.cases)("$name", (c) => {
    const dest = image(V.dest);
    const made = transferObjects(dest, image(V.source), c.spec);
    expect(made.channels).toEqual(c.channels);
    expect(made.systems).toEqual(c.systems);
    expect(made.talkgroups).toEqual(c.talkgroups);
    expect(made.searches).toEqual(c.searches);
    expect(made.sweepers).toEqual(c.sweepers);
    const diff: Record<string, string> = {};
    made.image.forEach((b, i) => {
      if (b !== dest[i]) diff[String(i)] = b.toString(16).padStart(2, "0");
    });
    expect(diff).toEqual(c.expectedDiff);
  });

  it.each<any>(V.invalid)("refuses: $name", (c) => {
    expect(() => transferObjects(image(V[c.dest]), image(V.source), c.spec)).toThrow();
  });
});

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b.fill(0xff, 0x980, 0x1800);
  return b;
}

/** A made-up source image: two channels, a P25 system with two talkgroups and an EDACS one with one. */
function source() {
  const img = new ScannerImage(blank());
  const c1 = img.addConventional({ ...defaultConventional(), tag: "SRC ONE", frequencyHz: 151_000_000, scanLists: [3] });
  const c2 = img.addConventional({ ...defaultConventional(), tag: "SRC TWO", frequencyHz: 152_000_000 });
  const p25 = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "P25 SYS", systemType: 3, frequenciesHz: [851_012_500, ...Array<number>(31).fill(0)] });
  const edacs = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "EDACS SYS", systemType: 4 });
  const t1 = img.addTalkgroup({ ...img.defaultTalkgroup(p25), tag: "P ONE", talkgroupId: 100 });
  const t2 = img.addTalkgroup({ ...img.defaultTalkgroup(p25), tag: "P TWO", talkgroupId: 200 });
  const t3 = img.addTalkgroup({ ...img.defaultTalkgroup(edacs), tag: "E ONE", talkgroupId: 300 });
  // a hit count on one of each, to see it reset
  const raw = img.toBytes();
  for (const n of [c1, t1]) raw[0x1800 + 32 * n + 0x18] = 5;
  return { img: new ScannerImage(raw), c1, c2, p25, edacs, t1, t2, t3 };
}

/** A destination with a channel, a system and a talkgroup of its own. */
function destination() {
  const img = new ScannerImage(blank());
  img.addConventional({ ...defaultConventional(), tag: "MINE", frequencyHz: 460_000_000 });
  const sys = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "MY SYS" });
  img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "MY TG", talkgroupId: 1 });
  return { img, sys };
}

describe("copying between images", () => {
  it("copies channels byte for byte with hit counts reset, into the lowest free slots", () => {
    const s = source();
    const d = destination();
    const made = transferObjects(d.img.toBytes(), s.img.toBytes(), { channels: [s.c2, s.c1], systems: [], talkgroups: [] });
    // the destination's talkgroup holds slot 1, so the copies take 2 and 3
    expect(made.channels).toEqual([2, 3]);
    const out = new ScannerImage(made.image);
    expect(out.conventionalObjects().map(([n, c]) => [n, c.tag])).toEqual([[0, "MINE"], [2, "SRC TWO"], [3, "SRC ONE"]]);
    expect(out.getConventional(3).scanLists).toEqual([3]);
    expect(out.hitCount(3)).toBe(0);
    const src = s.img.rawRecord(s.c1);
    const copy = out.rawRecord(3);
    expect([...copy].filter((_, i) => i !== 0x18 && i !== 0x19)).toEqual([...src].filter((_, i) => i !== 0x18 && i !== 0x19));
  });

  it("copies a system with its own bytes, its talkgroups and no hit counts", () => {
    const s = source();
    const d = destination();
    const made = transferObjects(d.img.toBytes(), s.img.toBytes(), { channels: [], systems: [s.p25], talkgroups: [] });
    const out = new ScannerImage(made.image);
    const sys = made.systems[0]!;
    expect(out.getTrunkSystem(sys.head)).toEqual(s.img.getTrunkSystem(s.p25));
    expect(out.trunkSystems().sort()).toEqual([d.sys, sys.head].sort());
    expect(sys.talkgroups).toHaveLength(2);
    expect(sys.talkgroups.map((n) => [out.getTalkgroup(n).tag, out.getTalkgroup(n).systemIndex, out.hitCount(n)])).toEqual([
      ["P ONE", sys.head, 0],
      ["P TWO", sys.head, 0],
    ]);
    // the destination's own system and talkgroup are untouched
    expect(out.getTalkgroup(out.talkgroups().find((n) => out.getTalkgroup(n).tag === "MY TG")!).systemIndex).toBe(d.sys);
  });

  it("copies a short (EDACS) system with its length", () => {
    const s = source();
    const made = transferObjects(blank(), s.img.toBytes(), { channels: [], systems: [s.edacs], talkgroups: [] });
    const out = new ScannerImage(made.image);
    expect(out.getTrunkSystem(made.systems[0]!.head)).toMatchObject({ tag: "EDACS SYS", systemType: 4 });
    expect(out.talkgroups().map((n) => out.getTalkgroup(n).tag)).toEqual(["E ONE"]);
  });

  it("puts loose talkgroups into a system the destination already has", () => {
    const s = source();
    const d = destination();
    const made = transferObjects(d.img.toBytes(), s.img.toBytes(), { channels: [], systems: [], talkgroups: [{ indices: [s.t3, s.t1], into: d.sys }] });
    const out = new ScannerImage(made.image);
    expect(made.talkgroups).toHaveLength(2);
    expect(made.talkgroups.map((n) => [out.getTalkgroup(n).tag, out.getTalkgroup(n).systemIndex, out.hitCount(n)])).toEqual([
      ["E ONE", d.sys, 0],
      ["P ONE", d.sys, 0],
    ]);
  });

  it("counts the slots it needs, and changes nothing when they do not fit", () => {
    const s = source();
    const spec = { channels: [s.c1], systems: [s.p25], talkgroups: [] };
    expect(transferSlots(s.img.toBytes(), spec)).toBe(1 + 10 + 2);
    const full = new ScannerImage(blank());
    for (let i = 0; i < 1850; i++) full.addConventional({ ...defaultConventional(), tag: "X", frequencyHz: 150_000_000 });
    const before = full.toBytes();
    expect(() => transferObjects(before, s.img.toBytes(), spec)).toThrow(/free object slots/);
    expect(full.toBytes()).toEqual(before);
  });

  it("refuses the wrong kind of object and a missing destination system, and leaves its inputs alone", () => {
    const s = source();
    const d = destination();
    const from = s.img.toBytes();
    const to = d.img.toBytes();
    expect(() => transferObjects(to, from, { channels: [s.t1], systems: [], talkgroups: [] })).toThrow(/not a conventional channel/);
    expect(() => transferObjects(to, from, { channels: [], systems: [s.c1], talkgroups: [] })).toThrow();
    expect(() => transferObjects(to, from, { channels: [], systems: [], talkgroups: [{ indices: [s.t1], into: 5 }] })).toThrow();
    expect(from).toEqual(s.img.toBytes());
    expect(to).toEqual(d.img.toBytes());
  });
});
