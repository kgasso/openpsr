// SPDX-License-Identifier: GPL-3.0-or-later
// The shared vectors in spec/vectors/ are the contract between implementations.
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src";
import {
  CodecError,
  EXPECTED_BLOCKS,
  IMAGE_SIZE,
  blockCheck,
  decodeConventional,
  encodeConventional,
  frame,
  type Conventional,
} from "../src/radios/psr500";
import { loadVectors } from "./helpers";

const T = loadVectors("transport");
const C = loadVectors("conventional");

describe("transport vectors", () => {
  it("constants", () => {
    expect(IMAGE_SIZE).toBe(T.imageSize);
    expect(EXPECTED_BLOCKS).toBe(T.blockCount);
  });
  it.each<any>(T.frames)("frame: $name", (v: any) => {
    expect(toHex(frame(fromHex(v.codeHex)[0]!, fromHex(v.dataHex)))).toBe(v.expectedHex);
  });
  it.each<any>(T.blockChecks)("block check $check", (v: any) => {
    expect(blockCheck(fromHex(v.dataHex))).toBe(v.check);
  });
});

describe("conventional vectors", () => {
  it.each<any>(C.decode)("decode: $name", (v: any) => {
    const raw = fromHex(v.rawHex);
    const rec = decodeConventional(raw);
    expect(rec).toEqual(v.fields);
    expect(toHex(encodeConventional(rec, raw))).toBe(v.rawHex);
  });

  it.each<any>(C.edits)("edit: $name", (v: any) => {
    const base = fromHex(v.baseHex);
    const rec: Conventional = { ...decodeConventional(base), ...v.changes };
    const out = encodeConventional(rec, base);
    expect(toHex(out)).toBe(v.expectedHex);
    for (const [off, hex] of Object.entries<string>(v.expectBytes)) {
      expect(out[Number(off)]).toBe(parseInt(hex, 16));
    }
  });

  it.each<any>(C.invalid)("invalid: $name", (v: any) => {
    const base = fromHex(v.baseHex);
    const rec: Conventional = { ...decodeConventional(base), ...v.changes };
    expect(() => encodeConventional(rec, base)).toThrow(CodecError);
  });

  it("fuzz: arbitrary 32 bytes decode as stated and round-trip byte-identically", () => {
    expect(C.fuzz.length).toBeGreaterThan(0);
    for (const v of C.fuzz) {
      const raw = fromHex(v.rawHex);
      const rec = decodeConventional(raw);
      expect(rec).toEqual(v.fields);
      expect(toHex(encodeConventional(rec, raw))).toBe(v.rawHex);
    }
  });
});
