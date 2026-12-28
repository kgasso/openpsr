// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { NO_SYSTEM, OBJECT_SIZE, POOL_OFFSET, ScannerImage, defaultTrunkSystem, encodeTalkgroup, imageFaults } from "@openpsr/core/psr500";
import { findProblems } from "../src/radios/psr500/lib/problems";
import { applyTgCell } from "../src/radios/psr500/lib/tgSheet";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** Made-up programming: one system with one talkgroup, and one talkgroup that belongs to no system, as a scanner writes one. */
function scene() {
  const img = new ScannerImage(blank());
  const sys = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS A", systemType: 3 });
  const kept = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "KEPT", talkgroupId: 100 });
  const lost = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "ID: Wildcard", wildcard: true });
  img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1a] = 0xff;
  img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1b] = 0xff;
  return { img, sys, kept, lost };
}

describe("a talkgroup that belongs to no system", () => {
  it("reads as system 0xFFFF and is still listed with the others", () => {
    const { img, kept, lost } = scene();
    expect(img.getTalkgroup(lost).systemIndex).toBe(NO_SYSTEM);
    expect(img.talkgroups()).toEqual([kept, lost]);
  });

  it("is advice on the Problems tab and not a fault that stops a write", () => {
    const { img, lost } = scene();
    expect(imageFaults(img.toBytes())).toEqual([]);
    expect(findProblems(img.toBytes()).filter((p) => /not assigned/.test(p.message))).toEqual([
      {
        severity: "warning",
        area: "trunking",
        message: `Talkgroup "ID: Wildcard" (object ${lost}) is not assigned to a system. Assign it to a system, or delete it, on the Trunking tab.`,
      },
    ]);
  });

  it("is told apart from a talkgroup whose system does not exist, which is still a fault", () => {
    const { img, lost } = scene();
    img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1a] = 0xdc;
    img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1b] = 0x05;
    expect(imageFaults(img.toBytes()).map((f) => f.message)).toEqual([`Talkgroup "ID: Wildcard" (object ${lost}) belongs to system 1500, which does not exist.`]);
  });

  it("can be edited without losing its place outside every system", () => {
    const { img, lost } = scene();
    const r = applyTgCell(img.getTalkgroup(lost), "tag", "FIRE ALL", 3);
    if (!r.ok) throw new Error(r.error);
    expect(() => encodeTalkgroup(r.tg, img.toBytes(), lost)).not.toThrow();
    img.setTalkgroup(lost, r.tg);
    expect(img.getTalkgroup(lost).tag).toBe("FIRE ALL");
    expect(img.getTalkgroup(lost).systemIndex).toBe(NO_SYSTEM);
  });

  it("joins a system when it is assigned, and then there is nothing to warn about", () => {
    const { img, sys, lost } = scene();
    img.moveTalkgroups([lost], sys);
    expect(img.getTalkgroup(lost).systemIndex).toBe(sys);
    expect(img.getTalkgroup(lost).wildcard).toBe(true);
    expect(imageFaults(img.toBytes())).toEqual([]);
    expect(findProblems(img.toBytes()).filter((p) => /not assigned/.test(p.message))).toEqual([]);
  });

  it("is gone when it is deleted, and the others stay", () => {
    const { img, kept, lost } = scene();
    img.deleteTalkgroup(lost);
    expect(img.talkgroups()).toEqual([kept]);
    expect(imageFaults(img.toBytes())).toEqual([]);
  });
});
