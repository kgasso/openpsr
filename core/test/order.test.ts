// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ScannerImage, defaultConventional, defaultTrunkSystem, moveObject, neighborOf, swapObjects } from "../src/radios/psr500";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b.fill(0xff, 0x980, 0x1800);
  return b;
}

const tags = (img: ScannerImage) => img.conventionalObjects().map(([n, c]) => `${n}:${c.tag}`);

describe("moving channels", () => {
  const scene = () => {
    const img = new ScannerImage(blank());
    const [a, b, c] = ["ONE", "TWO", "THREE"].map((tag, i) => img.addConventional({ ...defaultConventional(), tag, frequencyHz: 151_000_000 + i * 12_500, scanLists: [i + 1] }));
    return { img, a: a!, b: b!, c: c! };
  };

  it("trades places with the previous channel, taking every setting along", () => {
    const { img, b } = scene();
    const hits = new Uint8Array(img.toBytes());
    hits[0x1800 + 32 * b + 0x18] = 9; // a hit count on TWO
    const moved = new ScannerImage(hits);
    expect(moved.moveObject(b, -1)).toBe(0);
    expect(tags(moved)).toEqual(["0:TWO", "1:ONE", "2:THREE"]);
    expect(moved.getConventional(0).scanLists).toEqual([2]);
    expect(moved.hitCount(0)).toBe(9);
    expect(moved.hitCount(1)).toBe(0);
  });

  it("moves later too, and does nothing at the ends", () => {
    const { img, a, c } = scene();
    expect(img.moveObject(a, 1)).toBe(1);
    expect(tags(img)).toEqual(["0:TWO", "1:ONE", "2:THREE"]);
    expect(img.moveObject(0, -1)).toBeNull();
    expect(img.moveObject(c, 1)).toBeNull();
    expect(tags(img)).toEqual(["0:TWO", "1:ONE", "2:THREE"]);
  });

  it("skips free slots and other kinds when it looks for the neighbor", () => {
    const { img, a, b, c } = scene();
    img.deleteConventional(b);
    img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS" }); // takes the top of the pool, far from the channels
    expect(neighborOf(img.toBytes(), c, -1)).toBe(a);
    expect(neighborOf(img.toBytes(), a, 1)).toBe(c);
  });

  it("changes nothing else in the image", () => {
    const { img, a, c } = scene();
    const before = img.toBytes();
    const after = swapObjects(before, a, c);
    const changed = Array.from(after, (v, i) => (v !== before[i] ? i : -1)).filter((i) => i >= 0);
    expect(changed.length).toBeGreaterThan(0);
    const inRecords = (i: number) => [a, c].some((n) => i >= 0x1800 + 32 * n && i < 0x1800 + 32 * (n + 1));
    expect(changed.every(inRecords)).toBe(true);
    expect(swapObjects(after, a, c)).toEqual(before);
  });

  it("refuses what it cannot swap", () => {
    const { img, a } = scene();
    const sys = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS" });
    const tg = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "TG", talkgroupId: 5 });
    expect(() => swapObjects(img.toBytes(), a, a)).toThrow(/different/);
    expect(() => swapObjects(img.toBytes(), a, tg)).toThrow(/not a conventional channel/);
    expect(() => moveObject(img.toBytes(), sys, 1)).toThrow(/not a channel or a talkgroup/);
    expect(() => neighborOf(img.toBytes(), 1500, 1)).toThrow();
  });
});

describe("moving talkgroups", () => {
  it("swaps only with talkgroups of the same system", () => {
    const img = new ScannerImage(blank());
    const s1 = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS A" });
    const s2 = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS B" });
    const add = (sys: number, tag: string, id: number) => img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag, talkgroupId: id });
    const a1 = add(s1, "A1", 1);
    const b1 = add(s2, "B1", 1);
    const a2 = add(s1, "A2", 2);
    expect(neighborOf(img.toBytes(), a2, -1)).toBe(a1);
    expect(neighborOf(img.toBytes(), b1, 1)).toBeNull();
    expect(img.moveObject(a2, -1)).toBe(a1);
    expect(img.getTalkgroup(a1)).toMatchObject({ tag: "A2", systemIndex: s1 });
    expect(img.getTalkgroup(a2)).toMatchObject({ tag: "A1", systemIndex: s1 });
    expect(img.getTalkgroup(b1)).toMatchObject({ tag: "B1", systemIndex: s2 });
  });
});
