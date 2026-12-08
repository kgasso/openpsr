// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/gr5.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { fromHex } from "../src";
import { Gr5Error, IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET, isGr5, readGr5 } from "../src/radios/psr500";
import { loadVectors } from "./helpers";

const V = loadVectors("gr5");
const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

describe("reading a .gr5 file", () => {
  it("makes an image holding its objects, and lists what it left out", () => {
    const expected = new Uint8Array(IMAGE_SIZE);
    expected.set([0x01, 0x05], 0);
    expected.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
    for (const [i, hex] of Object.entries<string>(V.table)) expected.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
    for (const [i, hex] of Object.entries<string>(V.objects)) expected.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
    const got = readGr5(bytes(V.text));
    expect(got.skipped).toEqual(V.skipped);
    expect(got.image).toEqual(expected);
  });

  it.each<any>(V.refused)("refuses $name", (c) => {
    expect(() => readGr5(bytes(c.text))).toThrow(Gr5Error);
  });

  it("is recognized by its first bytes", () => {
    expect(isGr5(bytes(V.text))).toBe(true);
    expect(isGr5(new Uint8Array(IMAGE_SIZE))).toBe(false);
  });
});
