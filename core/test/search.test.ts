// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/search.json is the contract between implementations.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src";
import {
  IMAGE_SIZE,
  KIND_SEARCH,
  KIND_SWEEPER,
  LOCKOUT_CAPACITY,
  POOL_OFFSET,
  ScannerImage,
  TABLE_OFFSET,
  addConventional,
  addSearchObject,
  addSweeper,
  clearHitCounts,
  decodeLockouts,
  decodeSearchObject,
  decodeSearchStream,
  decodeSweeper,
  decodeSweeperStream,
  defaultConventional,
  defaultLimitSearch,
  defaultLimitSearchStream,
  defaultServiceSearch,
  defaultServiceSearchStream,
  defaultSweeper,
  defaultSweeperStream,
  deleteSearchObject,
  deleteSweeper,
  duplicateSearchObject,
  duplicateSweeper,
  encodeLockouts,
  encodeSearchObject,
  encodeSearchStream,
  encodeSweeper,
  encodeSweeperStream,
  generalChecksumOk,
  imageFromFileBytes,
  listSearchObjects,
  listSweepers,
  searchChain,
} from "../src/radios/psr500";
import { ROOT, loadVectors } from "./helpers";

const V = loadVectors("search");

function image(s: { table: Record<string, string>; objects: Record<string, string> }): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  for (const [i, hex] of Object.entries(s.table)) img.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
  for (const [i, hex] of Object.entries(s.objects)) img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
  return img;
}

const dec = (kind: string, raw: Uint8Array): any => (kind === "sweeper" ? decodeSweeperStream(raw) : decodeSearchStream(raw));
const enc = (kind: string, obj: any, base: Uint8Array): Uint8Array =>
  kind === "sweeper" ? encodeSweeperStream(obj, base) : encodeSearchStream(obj, base);
const changed = (kind: string, base: Uint8Array, changes: object) => ({ ...dec(kind, base), ...changes });
const hexOf = (b: number) => b.toString(16).padStart(2, "0");

describe("search vectors", () => {
  it("the default records match the saved images", () => {
    expect(toHex(defaultLimitSearchStream()).replace(/ /g, "")).toBe(V.defaults.limitHex);
    expect(toHex(defaultServiceSearchStream()).replace(/ /g, "")).toBe(V.defaults.serviceHex);
    expect(toHex(defaultSweeperStream()).replace(/ /g, "")).toBe(V.defaults.sweeperHex);
  });

  it.each<any>(V.decode)("decode: $name", (v) => {
    expect(dec(v.kind, fromHex(v.streamHex))).toEqual(v.fields);
  });

  it.each<any>(V.edits)("edit: $name", (v) => {
    const base = fromHex(v.baseHex);
    const out = enc(v.kind, changed(v.kind, base, v.changes), base);
    expect(toHex(out).replace(/ /g, "")).toBe(v.expectedHex);
    for (const [off, hex] of Object.entries<string>(v.expectBytes)) expect(hexOf(out[Number(off)]!)).toBe(hex);
  });

  it.each<any>(V.invalid)("refuses: $name", (v) => {
    const base = fromHex(v.baseHex);
    expect(() => enc(v.kind, changed(v.kind, base, v.changes), base)).toThrow();
  });

  it.each<any>(V.fuzz.map((v: any, i: number) => ({ ...v, i })))("unknown bytes survive $i ($kind)", (v) => {
    const raw = fromHex(v.rawHex);
    const obj = dec(v.kind, raw);
    expect(obj).toEqual(v.fields);
    expect(enc(v.kind, obj, raw)).toEqual(raw);
  });
});

type Out = { image: Uint8Array; head: number } | Uint8Array;

function run(img: Uint8Array, op: string, a: any): Out {
  switch (op) {
    case "addSearchObject":
      return addSearchObject(img, { ...(a.type === "limit" ? defaultLimitSearch() : defaultServiceSearch()), ...a.changes });
    case "addSweeper":
      return addSweeper(img, { ...defaultSweeper(), ...a.changes });
    case "clearHitCounts":
      return clearHitCounts(img, a.indices);
    case "duplicateSearchObject":
      return duplicateSearchObject(img, a.head);
    case "duplicateSweeper":
      return duplicateSweeper(img, a.head);
    case "deleteSearchObject":
      return deleteSearchObject(img, a.head);
    case "deleteSweeper":
      return deleteSweeper(img, a.head);
    default:
      throw new Error(op);
  }
}

describe("search image operations", () => {
  const scenes: Record<string, Uint8Array> = Object.fromEntries(Object.entries<any>(V.scenes).map(([k, v]) => [k, image(v)]));

  it.each<any>(V.ops)("$name", (v) => {
    const base = scenes[v.scene]!;
    const out = run(base, v.op, v.args);
    const img = out instanceof Uint8Array ? out : out.image;
    if (!(out instanceof Uint8Array) && v.result.head !== undefined) expect(out.head).toBe(v.result.head);
    const diff: Record<string, string> = {};
    img.forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = hexOf(b);
    });
    expect(diff).toEqual(v.expectedDiff);
    for (const [off, hex] of Object.entries<string>(v.expectBytes)) expect(hexOf(img[Number(off)]!)).toBe(hex);
  });

  it.each<any>(V.opInvalid)("refuses: $name", (v) => {
    expect(() => run(scenes[v.scene]!, v.op, v.args)).toThrow();
  });

  it("never changes its input", () => {
    const base = scenes.scene!;
    const copy = Uint8Array.from(base);
    for (const v of V.ops) run(base, v.op, v.args);
    expect(base).toEqual(copy);
  });

  it("lists and follows chains", () => {
    const img = scenes.scene!;
    expect(listSearchObjects(img)).toEqual([0, 4]);
    expect(listSweepers(img)).toEqual([8]);
    expect(searchChain(img, 4, KIND_SEARCH)).toEqual([4, 6]);
    expect(searchChain(img, 8, KIND_SWEEPER)).toEqual([8, 9]);
    expect(decodeSearchObject(img, 0).type).toBe("limit");
    expect(decodeSearchObject(img, 4).type).toBe("service");
    expect(decodeSweeper(img, 8).tag).toBe("SWP1");
  });

  it("ScannerImage methods add, edit and delete in place", () => {
    const data = image(V.scenes.empty);
    data[0] = 0x01;
    data[1] = 0x05;
    const img = new ScannerImage(data);
    const a = img.addSearchObject(defaultLimitSearch());
    const b = img.addSweeper(defaultSweeper());
    expect([a, b]).toEqual([0, 2]);
    expect(img.duplicateSearchObject(a)).toBe(4);
    expect(img.searchObjects()).toEqual([0, 4]);
    expect(img.sweepers()).toEqual([2]);
    img.setSweeper(b, { ...img.getSweeper(b), special: true });
    expect(img.getSweeper(b).special).toBe(true);
    img.deleteSearchObject(a);
    expect(img.searchObjects()).toEqual([4]);
    img.deleteSweeper(b);
    expect(img.sweepers()).toEqual([]);
  });
});

describe("lockout vectors", () => {
  const L = V.lockouts;
  const bases: Record<string, Uint8Array> = Object.fromEntries(Object.entries<string>(L.bases).map(([k, v]) => [k, fromHex(v)]));

  it("capacity", () => {
    expect(LOCKOUT_CAPACITY).toBe(L.capacity);
  });

  it.each<any>(L.decode)("decode: $name", (v) => {
    expect(decodeLockouts(bases[v.base]!)).toEqual(v.frequenciesHz);
  });

  it.each<any>(L.edits)("edit: $name", (v) => {
    const base = bases[v.base]!;
    const out = encodeLockouts(v.frequenciesHz, base);
    const diff: Record<string, string> = {};
    out.forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = hexOf(b);
    });
    expect(diff).toEqual(v.expectedDiff);
    for (const [off, hex] of Object.entries<string>(v.expectBytes)) expect(hexOf(out[Number(off)]!)).toBe(hex);
    expect(generalChecksumOk(out)).toBe(true);
  });

  it.each<any>(L.invalid)("refuses: $name", (v) => {
    expect(() => encodeLockouts(v.frequenciesHz, bases[v.base]!)).toThrow();
  });

  it("keeps whatever follows the terminator when the list is unchanged", () => {
    const base = bases[L.decode[2].base]!;
    expect(encodeLockouts(decodeLockouts(base), base)).toEqual(base);
  });

  it("ScannerImage.setLockouts keeps the checksum valid", () => {
    const data = new Uint8Array(IMAGE_SIZE);
    data.set(bases.b0!);
    data[0] = 0x01;
    data[1] = 0x05;
    const img = new ScannerImage(data);
    img.setLockouts([162_412_500, 148_000_000]);
    expect(img.getLockouts()).toEqual([148_000_000, 162_412_500]);
    expect(generalChecksumOk(img.data)).toBe(true);
  });
});

// Saved reference output, replayed from the experiment files (local only).
const dir = join(ROOT, "research", "images", "search");
const have = existsSync(join(dir, "37_frag.bin"));
const load = (n: string) => imageFromFileBytes(new Uint8Array(readFileSync(join(dir, `${n}.bin`))));

describe.skipIf(!have)("matches the saved reference output", () => {
  const editSearch = (prev: string, changes: object, head = 0) => {
    const img = load(prev);
    return encodeSearchObject({ ...decodeSearchObject(img, head), ...changes } as any, img, head);
  };
  const editSweeper = (prev: string, changes: object) => {
    const img = load(prev);
    return encodeSweeper({ ...decodeSweeper(img, 4), ...changes }, img, 4);
  };

  it("limit search: add and every single-field edit", () => {
    const lim = { ...defaultLimitSearch(), tag: "LIM1", lowHz: 146_000_000, highHz: 148_000_000 };
    expect(addSearchObject(load("00_default"), lim).image).toEqual(load("01_limit"));
    const steps: [string, string, object][] = [
      ["01_limit", "02_mode_am", { mode: 0 }],
      ["02_mode_am", "03_mode_fm", { mode: 1 }],
      ["03_mode_fm", "04_delay_off", { delayEnabled: false }],
      ["04_delay_off", "05_priority", { priority: true }],
      ["05_priority", "06_lockout", { lockout: true }],
      ["06_lockout", "07_attenuator", { attenuator: true }],
      ["07_attenuator", "08_zeromatic_off", { zeromatic: false }],
      ["08_zeromatic_off", "09_scandown", { scanDown: true }],
      ["09_scandown", "10_low30", { lowHz: 30_000_000 }],
      ["10_low30", "11_high900", { highHz: 900_000_000 }],
    ];
    for (const [prev, name, changes] of steps) expect(editSearch(prev, changes), name).toEqual(load(name));
  });

  it("service search: add, group masks and every service type", () => {
    const added = addSearchObject(load("12_alert_lists"), { ...defaultServiceSearch(), tag: "SVC1" });
    expect(added.head).toBe(2);
    expect(added.image).toEqual(load("13_service"));
    let prev = "13_service";
    const off: number[] = [];
    for (const [name, bit] of [["14_group0_off", 0], ["15_group2_off", 2], ["16_group4_off", 4]] as const) {
      off.push(bit);
      const enabled = Array.from({ length: 64 }, (_, n) => n).filter((n) => !off.includes(n));
      expect(editSearch(prev, { enabled }, 2), name).toEqual(load(name));
      prev = name;
    }
    ["17_type_aircraft", "18_type_amateur", "19_type_cb", "20_type_marine", "21_type_frs", "22_type_railroad"].forEach((name, k) => {
      expect(editSearch(prev, { serviceType: k + 1 }, 2), name).toEqual(load(name));
      prev = name;
    });
    const cb = editSearch("34_lockout_del150", { serviceType: 3, enabled: Array.from({ length: 64 }, (_, n) => n).filter((n) => ![0, 2, 8].includes(n)) }, 2);
    expect(cb).toEqual(load("35_cb_ch1_3_9_off"));
    const marine = editSearch("35_cb_ch1_3_9_off", { serviceType: 4, enabled: Array.from({ length: 64 }, (_, n) => n).filter((n) => n !== 16) }, 2);
    expect(marine).toEqual(load("36_marine_toggle"));
  });

  it("sweeper: add and edits", () => {
    const added = addSweeper(load("22_type_railroad"), defaultSweeper());
    expect(added.head).toBe(4);
    expect(added.image).toEqual(load("23_sweeper"));
    expect(editSweeper("23_sweeper", { special: true })).toEqual(load("24_sweeper_special"));
    expect(editSweeper("24_sweeper_special", { sweeperType: 1 })).toEqual(load("25_sweeper_pubsafety"));
    expect(editSweeper("26_sweeper_ps_g0_off", { sweeperType: 0, allBands: [0, 2, 3, 4, 5, 6, 7, 8] })).toEqual(load("27_sweeper_ab_g1_g9_off"));
    expect(editSweeper("27_sweeper_ab_g1_g9_off", { sweeperType: 1, publicSafety: [1, 2, 3, 4] })).toEqual(load("28_sweeper_ps_g0_g4_off"));
    expect(
      editSweeper("28_sweeper_ps_g0_g4_off", { priority: true, lockout: true, attenuator: true, zeromatic: false, scanDown: true }),
    ).toEqual(load("29_sweeper_flags"));
    expect(editSweeper("29_sweeper_flags", { delayTenths: 35 })).toEqual(load("30_sweeper_delay"));
  });

  it("lockouts, including the checksum", () => {
    const a = encodeLockouts([150_000_000], load("30_sweeper_delay"));
    expect(a).toEqual(load("31_lockout1"));
    const b = encodeLockouts([150_000_000, 148_000_000], a);
    expect(b).toEqual(load("32_lockout2"));
    const c = encodeLockouts([148_000_000, 150_000_000, 162_412_500, 1_295_125_000], b);
    expect(c).toEqual(load("33_lockout4"));
    expect(encodeLockouts([148_000_000, 162_412_500, 1_295_125_000], c)).toEqual(load("34_lockout_del150"));
  });

  it("fragmented allocation: head takes the lowest free slot, the continuation the next", () => {
    const freed = deleteSearchObject(load("36_marine_toggle"), 2);
    const ch = addConventional(freed, { ...defaultConventional(), tag: "FRAG", frequencyHz: 147_000_000 });
    expect(ch.index).toBe(2);
    const sw = addSweeper(ch.image, defaultSweeper());
    expect(sw.head).toBe(3);
    expect(searchChain(sw.image, 3, KIND_SWEEPER)).toEqual([3, 6]);
    expect(sw.image).toEqual(load("37_frag"));
  });

  it("every alarm type 1 to 6 lands in +0x16", () => {
    let prev = "37_frag";
    ["38_alarm_1", "39_alarm_2", "40_alarm_3", "41_alarm_4", "42_alarm_5", "43_alarm_6"].forEach((name, k) => {
      const img = new ScannerImage(load(prev));
      img.setConventional(2, { ...img.getConventional(2), alarm: k + 1 });
      expect(img.toBytes(), name).toEqual(load(name));
      prev = name;
    });
  });
});
