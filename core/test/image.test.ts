// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ImageError } from "../src";
import {
  MAX_OBJECTS,
  ScannerImage,
  decodeConventional,
  describeLists,
  DCS_CODES,
  describeSquelch,
  validateImage,
} from "../src/radios/psr500";
import { buildImage, rawRecord } from "./helpers";

const RECS = [
  rawRecord({ tag: "SIMPLEX 2M" }),
  rawRecord({ tag: "TEST REPEATER", freqHz: 147_300_000, modeSq: 0x11, sqVal: 13, listsLo: 3 }),
  rawRecord({ tag: "P25 TEST", freqHz: 851_012_500, modeSq: 0xb3, sqVal: 0x293, listsHi: 0x38 }),
];

describe("ScannerImage", () => {
  it("validates size and header", () => {
    const good = buildImage(RECS);
    expect(validateImage(good)).toEqual([]);
    expect(validateImage(new Uint8Array(10)).length).toBe(2);
    const bad = Uint8Array.from(good);
    bad[0] = 9;
    expect(validateImage(bad)[0]).toMatch(/header/);
    expect(() => new ScannerImage(bad)).toThrow(ImageError);
  });

  it("finds used objects and unknown table entries", () => {
    const data = buildImage(RECS);
    data.set([0x12, 0x34], 0x980 + 2 * 10);
    const img = new ScannerImage(data);
    expect(img.usedIndices()).toEqual([0, 1, 2]);
    expect(img.objectState(3)).toBe("free");
    expect(img.unknownIndices()).toEqual([10]);
    expect(() => img.objectState(MAX_OBJECTS)).toThrow(RangeError);
  });

  it("no-op re-encode of every object leaves the image identical", () => {
    const data = buildImage(RECS);
    const img = new ScannerImage(data);
    for (const [n, rec] of img.conventionalObjects()) img.setConventional(n, rec);
    expect(img.toBytes()).toEqual(data);
  });

  it("an edit changes only that record", () => {
    const data = buildImage(RECS);
    const img = new ScannerImage(data);
    img.setConventional(1, { ...img.getConventional(1), tag: "CHANGED", mode: 0 });
    const out = img.toBytes();
    const diff = Array.from(out, (v, i) => (v !== data[i] ? i : -1)).filter((i) => i >= 0);
    expect(diff.length).toBeGreaterThan(0);
    expect(diff.every((i) => i >= 0x1820 && i < 0x1840)).toBe(true);
    expect(new ScannerImage(out).getConventional(1).tag).toBe("CHANGED");
  });

  it("refuses to read or write free objects", () => {
    const img = new ScannerImage(buildImage(RECS));
    expect(() => img.getConventional(3)).toThrow(/not in use/);
    expect(() => img.setConventional(3, img.getConventional(0))).toThrow(/addConventional/);
  });

  it("does not alias the caller's buffer", () => {
    const data = buildImage(RECS);
    const img = new ScannerImage(data);
    data[0x1800 + 4] = 0x5a;
    expect(img.getConventional(0).tag).toBe("SIMPLEX 2M");
  });
});

describe("display helpers", () => {
  it("describes squelch and lists", () => {
    expect(describeSquelch(decodeConventional(RECS[1]!))).toBe("CTCSS 100.0");
    expect(describeSquelch(decodeConventional(RECS[2]!))).toBe("NAC 293");
    expect(DCS_CODES).toHaveLength(113);
    expect([DCS_CODES[0], DCS_CODES[6], DCS_CODES[112]]).toEqual([null, "023", "754"]);
    expect(describeSquelch({ ...decodeConventional(RECS[1]!), squelchType: 2, squelchValue: 6 })).toBe("DCS 023");
    expect(describeSquelch({ ...decodeConventional(RECS[1]!), squelchType: 2, squelchValue: 200 })).toBe("DCS #200");
    expect(describeLists(decodeConventional(RECS[2]!))).toBe("01 20 Fav Sky");
  });
});
