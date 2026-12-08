// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/objects.json is the contract between implementations.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fromHex } from "../src";
import {
  IMAGE_SIZE,
  OBJECT_COUNT,
  POOL_OFFSET,
  TABLE_OFFSET,
  addConventional,
  clearHitCounts,
  addTalkgroup,
  copyTalkgroups,
  moveTalkgroups,
  renumberTalkgroups,
  pasteTalkgroups,
  addTrunkSystem,
  decodeTrunkSystem,
  defaultConventional,
  defaultTalkgroup,
  defaultTrunkSystem,
  deleteConventional,
  deleteTalkgroup,
  deleteTrunkSystem,
  duplicateConventional,
  duplicateTalkgroup,
  duplicateTrunkSystem,
  encodeTrunkSystem,
  imageFromFileBytes,
  moveObject,
  swapObjects,
  listTalkgroups,
  listTrunkSystems,
  systemChain,
} from "../src/radios/psr500";
import { ROOT, loadVectors } from "./helpers";

const V = loadVectors("objects");

function image(s: { table: Record<string, string>; objects: Record<string, string> }): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  for (const [i, hex] of Object.entries(s.table)) img.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
  for (const [i, hex] of Object.entries(s.objects)) img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
  return img;
}

type Out = { image: Uint8Array; index?: number; head?: number; indices?: number[] } | Uint8Array;

function run(img: Uint8Array, op: string, a: any): Out {
  switch (op) {
    case "addConventional":
      return addConventional(img, { ...defaultConventional(), ...a.changes });
    case "clearHitCounts":
      return clearHitCounts(img, a.indices);
    case "duplicateConventional":
      return duplicateConventional(img, a.index);
    case "deleteConventional":
      return deleteConventional(img, a.index);
    case "addTalkgroup":
      return addTalkgroup(img, { ...defaultTalkgroup(img, a.systemIndex), ...a.changes });
    case "duplicateTalkgroup":
      return duplicateTalkgroup(img, a.index);
    case "deleteTalkgroup":
      return deleteTalkgroup(img, a.index);
    case "copyTalkgroups":
      return copyTalkgroups(img, a.indices, a.systemIndex);
    case "moveTalkgroups":
      return moveTalkgroups(img, a.indices, a.systemIndex);
    case "pasteTalkgroups":
      return pasteTalkgroups(img, (a.records as string[]).map((h) => fromHex(h)), a.systemIndex);
    case "renumberTalkgroups":
      return renumberTalkgroups(img, a.indices, a.first);
    case "swapObjects":
      return swapObjects(img, a.a, a.b);
    case "moveObject":
      return moveObject(img, a.index, a.direction)!;
    case "addTrunkSystem":
      return addTrunkSystem(img, { ...defaultTrunkSystem(), ...a.changes });
    case "duplicateTrunkSystem":
      return duplicateTrunkSystem(img, a.head);
    case "deleteTrunkSystem":
      return deleteTrunkSystem(img, a.head);
    case "setSystemType":
      return encodeTrunkSystem({ ...decodeTrunkSystem(img, a.head), systemType: a.systemType }, img, a.head);
    default:
      throw new Error(op);
  }
}

describe("objects vectors", () => {
  const scenes: Record<string, Uint8Array> = Object.fromEntries(Object.entries<any>(V.scenes).map(([k, v]) => [k, image(v)]));

  it.each<any>(V.ops)("$name", (v) => {
    const base = scenes[v.scene]!;
    const out = run(base, v.op, v.args);
    const img = out instanceof Uint8Array ? out : out.image;
    if (!(out instanceof Uint8Array)) {
      expect(out.head ?? out.index).toBe(v.result.head ?? v.result.index);
      if (out.indices) expect(out.indices).toEqual(v.result.indices);
    }
    const diff: Record<string, string> = {};
    img.forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = b.toString(16).padStart(2, "0");
    });
    expect(diff).toEqual(v.expectedDiff);
    for (const [off, hex] of Object.entries<string>(v.expectBytes)) expect(img[Number(off)]!.toString(16).padStart(2, "0")).toBe(hex);
  });

  it.each<any>(V.invalid)("refuses: $name", (v) => {
    expect(() => run(scenes[v.scene]!, v.op, v.args)).toThrow();
  });

  it("never changes its input", () => {
    for (const v of V.ops) {
      const base = scenes[v.scene]!;
      const copy = Uint8Array.from(base);
      run(base, v.op, v.args);
      expect(base).toEqual(copy);
    }
  });

  it("a new system reads back through the codec", () => {
    const { image: out, head } = addTrunkSystem(scenes.clean!, { ...defaultTrunkSystem(), tag: "NEWSYS" });
    expect(systemChain(out, head)).toHaveLength(10);
    expect(listTrunkSystems(out)).toContain(head);
    expect(listTalkgroups(out)).toEqual(listTalkgroups(scenes.clean!));
    expect(OBJECT_COUNT).toBe(V.scenes ? 1852 : 0);
  });
});

// Saved reference output for each operation, replayed from the experiment files (local only).
const dir = join(ROOT, "research", "images", "trunking");
const have = existsSync(join(dir, "45_dup_system.bin"));
const load = (n: string) => imageFromFileBytes(new Uint8Array(readFileSync(join(dir, `${n}.bin`))));

describe.skipIf(!have)("matches the saved reference output", () => {
  it("new conventional channel, delete, add into the gap, duplicate", () => {
    const rec = { ...defaultConventional(), tag: "NEW1", frequencyHz: 147_000_000 };
    expect(addConventional(load("40_after_delete"), rec).image).toEqual(load("41_add_conv"));
    expect(deleteConventional(load("41_add_conv"), 1)).toEqual(load("42_del_conv1"));
    expect(addConventional(load("42_del_conv1"), { ...rec, tag: "NEW2", frequencyHz: 147_500_000 }).image).toEqual(load("43_add_conv2"));
    expect(duplicateConventional(load("43_add_conv2"), 11).image).toEqual(load("44_dup_conv"));
  });

  it("new systems and talkgroup from an empty image, duplicate and delete a system", () => {
    const a = addTrunkSystem(load("00_default"), { ...defaultTrunkSystem(), tag: "TSYSA" });
    expect(a.image).toEqual(load("01_tsys_added"));
    const b = addTrunkSystem(a.image, { ...defaultTrunkSystem(), tag: "TSYSB" });
    expect(b.image).toEqual(load("02_tsys_b"));
    const tg = addTalkgroup(b.image, { ...defaultTalkgroup(b.image, b.head), tag: "TGONE", talkgroupId: 1234 });
    expect(tg.image).toEqual(load("03_tgrp"));
    const dup = duplicateTrunkSystem(load("44_dup_conv"), 1841);
    const named = encodeTrunkSystem({ ...decodeTrunkSystem(dup.image, dup.head), tag: "TSYSC" }, dup.image, dup.head);
    expect(named).toEqual(load("45_dup_system"));
    expect(deleteTrunkSystem(load("39_before_delete"), 1851)).toEqual(load("40_after_delete"));
  });

  it("Motorola to EDACS reallocates exactly as saved", () => {
    const a = load("24_type_p25auto");
    const out = encodeTrunkSystem({ ...decodeTrunkSystem(a, 1841), systemType: 4, roamHigh: 0, roamLow: 0 }, a, 1841);
    expect(out).toEqual(load("25_type_edacs"));
  });
});

describe("ScannerImage object methods", () => {
  it("add, duplicate and delete edit the image in place", async () => {
    const { ScannerImage } = await import("../src/radios/psr500");
    const data = image(V.scenes.clean);
    data[0] = 0x01;
    data[1] = 0x05;
    const img = new ScannerImage(data);
    const n = img.addConventional(defaultConventional());
    expect(n).toBe(0);
    expect(img.duplicateConventional(n)).toBe(1);
    const d = img.duplicateTrunkSystem(1851);
    expect(d).toBe(1840);
    expect(img.addTalkgroup(img.defaultTalkgroup(d))).toBe(8); // 2-4 belong to the EDACS system
    img.deleteTrunkSystem(1841);
    expect([...img.trunkSystems()].sort()).toEqual([1840, 1851].sort());
    expect(img.talkgroups()).not.toContain(6);
    img.deleteConventional(0);
    expect(img.conventionalObjects().map(([i]) => i)).not.toContain(0);
  });
});

describe("a new system created as EDACS", () => {
  it("takes the four highest free slots, head on top, as observed", () => {
    const sc = image(V.scenes.clean);
    const { image: out, head } = addTrunkSystem(sc, { ...defaultTrunkSystem(), systemType: 4, tag: "ED" });
    expect(head).toBe(1840);
    expect(systemChain(out, head)).toEqual([1840, 1839, 1838, 1837]);
    const s = decodeTrunkSystem(out, head);
    expect([s.systemType, s.fleetPreset, s.tag, s.roamHigh, s.roamLow]).toEqual([4, null, "ED", 0, 0]);
  });

  it("a duplicate of an EDACS system is an exact copy in the four highest slots", () => {
    const sc = image(V.scenes.clean);
    const { image: out, head } = duplicateTrunkSystem(sc, 1841);
    expect(systemChain(out, head)).toEqual([1840, 1839, 1838, 1837]);
    expect(decodeTrunkSystem(out, head)).toEqual(decodeTrunkSystem(sc, 1841));
  });
});

// Saved EDACS reference output (local only).
const sdir = join(ROOT, "research", "images", "search");
const haveEdacs = existsSync(join(sdir, "45_edacs_dupe.bin"));
const sload = (n: string) => imageFromFileBytes(new Uint8Array(readFileSync(join(sdir, `${n}.bin`))));

describe.skipIf(!haveEdacs)("matches the saved EDACS reference output", () => {
  it("new EDACS system and its duplicate", () => {
    const a = addTrunkSystem(sload("43_alarm_6"), { ...defaultTrunkSystem(), systemType: 4, tag: "EDX" });
    expect(a.head).toBe(1851);
    expect(a.image).toEqual(sload("44_edacs"));
    const d = duplicateTrunkSystem(sload("44_edacs"), 1851);
    expect(d.head).toBe(1847);
    expect(d.image).toEqual(sload("45_edacs_dupe"));
  });
});

// Talkgroup list commands replayed from saved images of Renumber, Copy and Move (local only).
const rdir = join(ROOT, "research", "images", "ranges");
const haveRanges = existsSync(join(rdir, "08_move.bin"));
const loadR = (n: string) => imageFromFileBytes(new Uint8Array(readFileSync(join(rdir, `${n}.bin`))));

describe.skipIf(!haveRanges)("talkgroup commands match the saved reference output", () => {
  it("renumber, copy and move reproduce the saved images byte for byte", () => {
    const renumbered = renumberTalkgroups(loadR("05_tg_base"), [18, 19, 20], 1018);
    expect(renumbered.indices).toEqual([1018, 1019, 1020]);
    expect(renumbered.image).toEqual(loadR("06_renumber"));
    const copied = copyTalkgroups(renumbered.image, [17, 21], 1851);
    expect(copied.indices).toEqual([18, 19]);
    expect(copied.image).toEqual(loadR("07_copy"));
    expect(moveTalkgroups(copied.image, [22, 23], 1850)).toEqual(loadR("08_move"));
  });
});
