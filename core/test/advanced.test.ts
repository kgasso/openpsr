// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/advanced.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src";
import {
  AdvancedError,
  CHECKSUM_OFFSET,
  GENERAL_LEN,
  ScannerImage,
  decodeAdvanced,
  decodeGeneral,
  encodeAdvanced,
  encodeGeneral,
  generalChecksumOk,
  type AdvancedConfig,
} from "../src/radios/psr500";
import { buildImage, loadVectors, rawRecord } from "./helpers";

const A = loadVectors("advanced");
const BASES: Record<string, Uint8Array> = Object.fromEntries(
  Object.entries<string>(A.bases).map(([k, v]) => [k, fromHex(v)]),
);

const apply = (cfg: AdvancedConfig, changes: object): AdvancedConfig => ({ ...cfg, ...changes });

describe("advanced vectors", () => {
  it("constants", () => {
    expect(GENERAL_LEN).toBe(A.headerLength);
    expect(CHECKSUM_OFFSET).toBe(A.checksumOffset);
  });

  it.each<any>(A.decode)("decode: $name", (v) => {
    const h = BASES[v.base]!;
    const cfg = decodeAdvanced(h);
    expect(cfg).toEqual(v.fields);
    expect(toHex(encodeAdvanced(cfg, h))).toBe(toHex(h));
  });

  it.each<any>(A.edits)("edit: $name", (v) => {
    const base = BASES[v.base]!;
    const out = encodeAdvanced(apply(decodeAdvanced(base), v.changes), base);
    const diff: Record<string, string> = {};
    out.forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = b.toString(16).padStart(2, "0");
    });
    expect(diff).toEqual(v.expectedDiff);
    const allowed = new Set<number>(v.allowedChangedOffsets);
    expect(Object.keys(diff).every((k) => allowed.has(Number(k)))).toBe(true);
    expect(generalChecksumOk(out)).toBe(true);
  });

  it.each<any>(A.invalid)("invalid: $name", (v) => {
    const base = BASES[v.base]!;
    expect(() => encodeAdvanced(apply(decodeAdvanced(base), v.changes), base)).toThrow(AdvancedError);
  });

  it("fuzz: arbitrary headers decode as stated and round-trip identically", () => {
    expect(A.fuzz.length).toBeGreaterThan(0);
    for (const v of A.fuzz) {
      const h = fromHex(v.headerHex);
      const cfg = decodeAdvanced(h);
      expect(cfg).toEqual(v.fields);
      expect(toHex(encodeAdvanced(cfg, h))).toBe(v.headerHex);
    }
  });
});

describe("advanced edge cases", () => {
  it("rejects short input", () => {
    expect(() => decodeAdvanced(new Uint8Array(100))).toThrow(AdvancedError);
  });

  it("does not touch General Configuration fields, and the two codecs compose", () => {
    const base = BASES.noise!;
    const g0 = decodeGeneral(base);
    const a1 = encodeAdvanced({ ...decodeAdvanced(base), ledShowsRssi: true, alarmLength: 9 }, base);
    expect(decodeGeneral(a1)).toEqual(g0);
    const g1 = encodeGeneral({ ...decodeGeneral(a1), keyBeeps: !g0.keyBeeps }, a1);
    expect(decodeAdvanced(g1).ledShowsRssi).toBe(true);
    expect(decodeAdvanced(g1).alarmLength).toBe(9);
    expect(generalChecksumOk(g1)).toBe(true);
  });

  it("reads and writes both bytes of the 16-bit timers", () => {
    const base = Uint8Array.from(BASES.noise!);
    base[0x6df] = 0x2d;
    base[0x6e0] = 0x01;
    expect(decodeAdvanced(base).hd2QualifyAnalog).toBe(301);
    const out = encodeAdvanced({ ...decodeAdvanced(base), hd2QualifyAnalog: 200 }, base);
    expect([out[0x6df], out[0x6e0]]).toEqual([200, 0]);
    expect(generalChecksumOk(out)).toBe(true);
  });

  it("SAME names stop at the first NUL", () => {
    const base = Uint8Array.from(BASES.clean!);
    base.set([0x41, 0x42, 0x00, 0x5a], 0x5a5);
    expect(decodeAdvanced(base).sameEntries[0]!.name).toBe("AB");
  });
});

describe("ScannerImage advanced", () => {
  it("get/setAdvanced edits only the header and fixes the checksum", () => {
    const data = buildImage([rawRecord()]);
    data.set(BASES.noise!, 0);
    const img = new ScannerImage(data);
    img.setAdvanced({ ...img.getAdvanced(), wxPriorityChannel: 5 });
    const out = img.toBytes();
    expect(out[0x59f]).toBe(5);
    expect(generalChecksumOk(out)).toBe(true);
    expect(out.slice(GENERAL_LEN)).toEqual(data.slice(GENERAL_LEN));
  });
});
