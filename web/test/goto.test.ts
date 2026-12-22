// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { OBJECT_SIZE, POOL_OFFSET, ScannerImage, defaultConventional, defaultServiceSearch, defaultSweeper, defaultTrunkSystem } from "@openpsr/core/psr500";
import { findTargets, goItems } from "../src/radios/psr500/lib/goto";

/** Made-up programming: two channels, an EDACS system with a talkgroup, a talkgroup with no system. */
function scene() {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b.fill(0xff, 0x980, 0x1800);
  const img = new ScannerImage(b);
  const fire = img.addConventional({ ...defaultConventional(), tag: "Example Fire", frequencyHz: 155_012_500 });
  const police = img.addConventional({ ...defaultConventional(), tag: "Police Example", frequencyHz: 460_000_000 });
  const frequenciesHz = defaultTrunkSystem().frequenciesHz.slice().fill(0);
  frequenciesHz[0] = 851_012_500;
  const head = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "Made Up County", systemType: 4, frequenciesHz });
  const tg = img.addTalkgroup({ ...img.defaultTalkgroup(head), tag: "Dispatch", talkgroupId: 144 });
  const lost = img.addTalkgroup({ ...img.defaultTalkgroup(head), tag: "Lost One", talkgroupId: 900 });
  // as a scanner writes one: the system field set to 0xFFFF
  img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1a] = 0xff;
  img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1b] = 0xff;
  const search = img.addSearchObject(defaultServiceSearch());
  const sweeper = img.addSweeper({ ...defaultSweeper(), tag: "Example Sweep" });
  return { items: goItems(img), fire, police, head, tg, lost, search, sweeper };
}

describe("Go to", () => {
  it("finds names anywhere in the tag, those that start with the text first", () => {
    const s = scene();
    const found = findTargets(s.items, "police");
    expect(found.hits.map((h) => h.index)).toEqual([s.police]);
    expect(findTargets(s.items, "EXAMPLE").hits.map((h) => h.index)).toEqual([s.fire, s.sweeper, s.police]);
    expect(findTargets(s.items, "county").hits[0]).toMatchObject({ kind: "system", index: s.head, tab: "trunking" });
  });

  it("finds a frequency, whole or partly typed, among channels and system channels", () => {
    const s = scene();
    expect(findTargets(s.items, "155.0125").hits[0]).toMatchObject({ kind: "channel", index: s.fire, tab: "conventional" });
    expect(findTargets(s.items, "155.01").hits.map((h) => h.index)).toContain(s.fire);
    expect(findTargets(s.items, "460").hits.map((h) => h.index)).toContain(s.police);
    expect(findTargets(s.items, "851.0125").hits.map((h) => h.index)).toContain(s.head);
    expect(findTargets(s.items, "46").hits.map((h) => h.index)).not.toContain(s.police);
  });

  it("finds a talkgroup by its number or as the system shows it, and says which system it is in", () => {
    const s = scene();
    expect(findTargets(s.items, "144").hits[0]).toMatchObject({ kind: "talkgroup", index: s.tg, system: s.head });
    expect(findTargets(s.items, "01-02").hits.map((h) => h.index)).toContain(s.tg);
    const lost = findTargets(s.items, "lost").hits[0]!;
    expect(lost).toMatchObject({ kind: "talkgroup", index: s.lost, system: undefined });
    expect(lost.detail).toContain("no system");
  });

  it("returns nothing for an empty box, and counts what a limit leaves out", () => {
    const s = scene();
    expect(findTargets(s.items, "  ")).toEqual({ hits: [], total: 0 });
    const found = findTargets(s.items, "e", 2);
    expect(found.hits).toHaveLength(2);
    expect(found.total).toBeGreaterThan(2);
    expect(findTargets(s.items, "nothing like this").total).toBe(0);
  });
});
