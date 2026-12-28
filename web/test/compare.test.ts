// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { differingBytes, readComparisonFile } from "../src/radios/psr500/lib/compare";
import { describeChanges, summaryLine } from "../src/radios/psr500/lib/changes";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

describe("differingBytes", () => {
  it("counts the bytes that differ", () => {
    const a = blank();
    const b = blank();
    expect(differingBytes(a, b)).toBe(0);
    b[100] = 0x12;
    b[200] = 0x34;
    expect(differingBytes(a, b)).toBe(2);
  });
  it("counts a length difference too", () => {
    expect(differingBytes(new Uint8Array(10), new Uint8Array(13))).toBe(3);
  });
});

describe("readComparisonFile", () => {
  it("reads an image", () => {
    const img = blank();
    expect(readComparisonFile("a.bin", img)).toEqual(img);
  });
  it("says why an ARC500 file cannot be compared", () => {
    const gr5 = new TextEncoder().encode("GRE file V1.00\r\n");
    expect(() => readComparisonFile("x.gr5", gr5)).toThrow(/holds no settings to compare/);
  });
  it("refuses something that is not an image", () => {
    expect(() => readComparisonFile("x.bin", new Uint8Array(100))).toThrow();
  });
});

describe("comparing two images lists what differs in both directions", () => {
  it("reads the same pair from either end", () => {
    const a = blank();
    const b = blank();
    b[0x0103] = 0x01; // a General setting byte; the checksum is not refreshed here
    const forward = describeChanges(a, b);
    const back = describeChanges(b, a);
    expect(forward.groups.map((g) => g.title)).toEqual(back.groups.map((g) => g.title));
    expect(typeof summaryLine(forward)).toBe("string");
  });
});
