// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/trunking.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { fromHex } from "../src";
import {
  IMAGE_SIZE,
  OBJECT_COUNT,
  POOL_OFFSET,
  ScannerImage,
  TABLE_OFFSET,
  TrunkError,
  decodeTalkgroup,
  decodeTrunkSystem,
  encodeTalkgroup,
  encodeTrunkSystem,
  listTalkgroups,
  listTrunkSystems,
  systemChain,
  type Talkgroup,
  type TrunkSystem,
} from "../src/radios/psr500";
import { buildImage, loadVectors, rawRecord } from "./helpers";

const V = loadVectors("trunking");

interface Sparse {
  table: Record<string, string>;
  objects: Record<string, string>;
}

/** Expand a sparse scene: free table, zeroed pool, then the stated entries and objects. */
function image(s: Sparse): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  for (const [i, hex] of Object.entries(s.table)) img.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
  for (const [i, hex] of Object.entries(s.objects)) img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
  return img;
}

const scene = (name: string): Uint8Array =>
  name.startsWith("damaged:") ? image(V.damagedScenes[name.slice(8)]) : image(V.scenes[name]);

describe("trunking vectors", () => {
  it("constants", () => {
    expect(IMAGE_SIZE).toBe(V.imageSize);
    expect(TABLE_OFFSET).toBe(V.tableOffset);
    expect(POOL_OFFSET).toBe(V.poolOffset);
    expect(OBJECT_COUNT).toBe(V.objectCount);
  });

  it.each<any>(V.decode)("decode: $name", (v) => {
    const img = scene(v.scene);
    expect(listTrunkSystems(img)).toEqual(v.listSystems);
    expect(listTalkgroups(img)).toEqual(v.listTalkgroups);
    for (const [head, fields] of Object.entries<any>(v.systems)) {
      expect(systemChain(img, Number(head))).toEqual(v.chains[head]);
      const cfg = decodeTrunkSystem(img, Number(head));
      expect(cfg).toEqual(fields);
      expect(encodeTrunkSystem(cfg, img, Number(head))).toEqual(img);
    }
    for (const [idx, fields] of Object.entries<any>(v.talkgroups)) {
      const tg = decodeTalkgroup(img, Number(idx));
      expect(tg).toEqual(fields);
      expect(encodeTalkgroup(tg, img, Number(idx))).toEqual(img);
    }
  });

  it.each<any>(V.edits)("edit: $name", (v) => {
    const base = scene(v.scene);
    const out =
      v.kind === "system"
        ? encodeTrunkSystem({ ...decodeTrunkSystem(base, v.target), ...v.changes } as TrunkSystem, base, v.target)
        : encodeTalkgroup({ ...decodeTalkgroup(base, v.target), ...v.changes } as Talkgroup, base, v.target);
    const diff: Record<string, string> = {};
    out.forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = b.toString(16).padStart(2, "0");
    });
    expect(diff).toEqual(v.expectedDiff);
    const allowed = new Set<number>(v.allowedChangedOffsets);
    expect(Object.keys(diff).every((k) => allowed.has(Number(k)))).toBe(true);
    if (v.scene === "clean") {
      // the noise base carries random unmapped bits, so exact bytes are only stated for the clean base
      for (const [off, hex] of Object.entries<string>(v.expectBytes)) {
        expect(out[Number(off)]!.toString(16).padStart(2, "0")).toBe(hex);
      }
    }
  });

  it.each<any>(V.invalid)("invalid: $name", (v) => {
    const base = scene(v.scene);
    const run = () =>
      v.kind === "system"
        ? encodeTrunkSystem({ ...decodeTrunkSystem(base, v.target), ...v.changes } as TrunkSystem, base, v.target)
        : encodeTalkgroup({ ...decodeTalkgroup(base, v.target), ...v.changes } as Talkgroup, base, v.target);
    expect(run).toThrow(TrunkError);
  });

  it.each<any>(V.structure)("structure: $name", (v) => {
    const img = scene(v.scene);
    const run = () => (v.kind === "system" ? decodeTrunkSystem(img, v.target) : decodeTalkgroup(img, v.target));
    expect(run).toThrow(TrunkError);
  });

  it("fuzz: random object contents decode as stated and round-trip identically", () => {
    expect(V.fuzz.length).toBeGreaterThan(0);
    for (const f of V.fuzz) {
      const img = image(f.scene);
      for (const [head, fields] of Object.entries<any>(f.systems)) {
        const cfg = decodeTrunkSystem(img, Number(head));
        expect(cfg).toEqual(fields);
        expect(encodeTrunkSystem(cfg, img, Number(head))).toEqual(img);
      }
      for (const [idx, fields] of Object.entries<any>(f.talkgroups)) {
        const tg = decodeTalkgroup(img, Number(idx));
        expect(tg).toEqual(fields);
        expect(encodeTalkgroup(tg, img, Number(idx))).toEqual(img);
      }
    }
  });
});

describe("trunking edge cases", () => {
  it("rejects an image of the wrong size", () => {
    expect(() => listTrunkSystems(new Uint8Array(100))).toThrow(TrunkError);
  });

  it("the codec leaves the table and every other object alone", () => {
    const base = scene("noise");
    const out = encodeTrunkSystem({ ...decodeTrunkSystem(base, 1851), ccDwell: 9 }, base, 1851);
    for (let i = TABLE_OFFSET; i < POOL_OFFSET; i++) expect(out[i]).toBe(base[i]);
    expect(out.slice(0, TABLE_OFFSET)).toEqual(base.slice(0, TABLE_OFFSET));
  });

  it("ScannerImage get/set trunking edits the image in place", () => {
    const data = buildImage([rawRecord()]);
    const sc = scene("clean");
    // overlay the scene's table/pool beyond the conventional object at index 0 (objects 5,6,7 and the systems)
    data.set(sc.subarray(TABLE_OFFSET + 2 * 1, POOL_OFFSET), TABLE_OFFSET + 2 * 1);
    data.set(sc.subarray(POOL_OFFSET + 32 * 1), POOL_OFFSET + 32 * 1);
    const img = new ScannerImage(data);
    expect(img.trunkSystems()).toEqual([1841, 1851]);
    expect(img.talkgroups()).toEqual([5, 6, 900]);
    img.setTrunkSystem(1851, { ...img.getTrunkSystem(1851), tag: "RENAMED" });
    img.setTalkgroup(5, { ...img.getTalkgroup(5), talkgroupId: 99 });
    expect(img.getTrunkSystem(1851).tag).toBe("RENAMED");
    expect(img.getTalkgroup(5).talkgroupId).toBe(99);
    expect(img.getTrunkSystem(1841).tag).toBe("TSYS B");
  });
});

describe("wildcard talkgroups", () => {
  it("decodes FF FF FF as a wildcard and a plain 65535 as an ordinary ID", () => {
    const img = scene("clean");
    expect(decodeTalkgroup(img, 900).wildcard).toBe(true);
    expect(decodeTalkgroup(img, 6).wildcard).toBe(false);
    expect(decodeTalkgroup(img, 6).talkgroupId).toBe(65535);
  });
  it("switches wildcard on and off, and refuses an ID change while it is on", () => {
    const img = scene("clean");
    const on = encodeTalkgroup({ ...decodeTalkgroup(img, 5), wildcard: true }, img, 5);
    expect(Array.from(on.subarray(POOL_OFFSET + 32 * 5 + 0x1c, POOL_OFFSET + 32 * 5 + 0x20)).slice(0, 3)).toEqual([0xff, 0xff, 0xff]);
    expect(decodeTalkgroup(on, 5).wildcard).toBe(true);
    const off = encodeTalkgroup({ ...decodeTalkgroup(on, 5), wildcard: false, talkgroupId: 77 }, on, 5);
    expect(decodeTalkgroup(off, 5)).toMatchObject({ wildcard: false, talkgroupId: 77 });
    expect(() => encodeTalkgroup({ ...decodeTalkgroup(on, 5), talkgroupId: 5 }, on, 5)).toThrow(/wildcard/);
  });
});

describe("talkgroup flag bit 0x04", () => {
  // Seen set after only the talkgroup's LED color was touched (0x40 -> 0x44)
  it("is not part of the object type and survives edits, including a type change", () => {
    const img = Uint8Array.from(scene("clean"));
    const at = POOL_OFFSET + 32 * 5 + 0x15;
    img[at] = 0x44;
    expect(decodeTalkgroup(img, 5).objectType).toBe(0);
    const priv = encodeTalkgroup({ ...decodeTalkgroup(img, 5), objectType: 1 }, img, 5);
    expect(priv[at]).toBe(0x46);
    expect(decodeTalkgroup(priv, 5).objectType).toBe(1);
    expect(encodeTalkgroup({ ...decodeTalkgroup(priv, 5), objectType: 0 }, priv, 5)[at]).toBe(0x44);
  });
});

describe("custom table step", () => {
  it("is 16-bit, and a smaller step clears the high byte", () => {
    const img = scene("clean");
    const sys = decodeTrunkSystem(img, 1851);
    const rows = (stepHz: number) => sys.customTables!.map((r, i) => (i === 0 ? { ...r, stepHz } : r));
    const big = encodeTrunkSystem({ ...sys, customTables: rows(200_000) }, img, 1851);
    expect(decodeTrunkSystem(big, 1851).customTables![0]!.stepHz).toBe(200_000);
    const small = encodeTrunkSystem({ ...decodeTrunkSystem(big, 1851), customTables: rows(25_000) }, big, 1851);
    expect(decodeTrunkSystem(small, 1851).customTables![0]!.stepHz).toBe(25_000);
  });
});
