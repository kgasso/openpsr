// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/csvio.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { formatDelimited, fromHex, parseCsv } from "../src";
import { ChannelCsvError, IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET, channelCsvRows, importChannelsCsv } from "../src/radios/psr500";
import { loadVectors } from "./helpers";

const V = loadVectors("csvio");

function base(): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.set(fromHex(V.header), 0);
  img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  for (const [i, hex] of Object.entries(V.baseHex as Record<string, string>)) {
    img.set([0xff, 0x0f], TABLE_OFFSET + 2 * Number(i));
    img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
  }
  return img;
}

describe("channel csv", () => {
  it("exports the same text", () => {
    expect(channelCsvRows(base())).toEqual(parseCsv(V.export));
  });

  it.each(V.good as any[])("$name", (c) => {
    const start = base();
    const done = importChannelsCsv(start, c.csv);
    expect([done.updated, done.added, done.deleted]).toEqual([c.updated, c.added, c.deleted]);
    const changes: Record<string, string> = {};
    done.image.forEach((v, i) => v !== start[i] && (changes[i] = v.toString(16).padStart(2, "0")));
    expect(changes).toEqual(c.changes);
    expect(start).toEqual(base()); // the caller's bytes are not touched
  });

  it.each(V.bad as any[])("refuses: $name", (c) => {
    let error: unknown;
    try {
      importChannelsCsv(base(), c.csv);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ChannelCsvError);
    const problems = (error as ChannelCsvError).problems;
    expect(problems).toHaveLength(c.problems.length);
    c.problems.forEach((said: string, i: number) => expect(problems[i]).toContain(said));
  });
});

describe("delimited text", () => {
  it("round trips cells that need quotes", () => {
    const rows = [["a,b", 'say "hi"', " padded ", "plain"]];
    expect(parseCsv(formatDelimited(rows, ","))).toEqual(rows);
  });
});
