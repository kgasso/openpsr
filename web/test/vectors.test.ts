// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/{problems,scanlists,welcome,changes}.json are the contract between the web app and
// the command line tool.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fromHex } from "@openpsr/core";
import { IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET, ScannerImage } from "@openpsr/core/psr500";
import { describeChanges, summaryLine } from "../src/radios/psr500/lib/changes";
import { applyListAction, listObjects, listsAfter } from "../src/radios/psr500/lib/listing";
import { findProblems } from "../src/radios/psr500/lib/problems";
import { alignAll } from "../src/radios/psr500/lib/welcome";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const vectors = (name: string): any => JSON.parse(readFileSync(join(ROOT, "spec", "vectors", "psr500", `${name}.json`), "utf-8"));

type Stored = { table: Record<string, string>; objects: Record<string, string> };

function image(header: string, s: Stored): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
  img.set(fromHex(header), 0);
  for (const [i, hex] of Object.entries(s.table)) img.set(fromHex(hex), TABLE_OFFSET + 2 * Number(i));
  for (const [i, hex] of Object.entries(s.objects)) img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
  return img;
}

describe("problem list vectors", () => {
  const V = vectors("problems");
  it.each<any>(V.cases)("$name", (c) => {
    expect(findProblems(image(V.headers[c.header], c))).toEqual(c.problems);
  });
});

describe("scan list vectors", () => {
  const V = vectors("scanlists");

  it("says which lists an object is on afterwards", () => {
    for (const v of V.listsAfter) expect(listsAfter(v.lists, v.action, v.a, v.b)).toEqual(v.after);
  });

  it.each<any>(V.cases)("$name", (c) => {
    const base = image(V.header, V);
    const img = new ScannerImage(Uint8Array.from(base));
    expect(applyListAction(img, c.action, c.a, c.b, c.names)).toBe(c.changed);
    expect(Object.fromEntries(listObjects(img).map((r) => [String(r.index), r.scanLists]))).toEqual(c.lists);
    const diff: Record<string, string> = {};
    img.toBytes().forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = b.toString(16).padStart(2, "0");
    });
    expect(diff).toEqual(c.expectedDiff);
  });
});

describe("change list vectors", () => {
  const V = vectors("changes");
  // the two libraries decode the settings fields in different orders, so those lines are compared sorted
  const ordered = (groups: any[]) => groups.map((g) => (g.title === "Settings" ? { ...g, changed: [...g.changed].sort() } : g));

  it.each<any>(V.cases)("$name", (c) => {
    const got = describeChanges(image(V.before.header, V.before), image(c.after.header, c.after));
    expect(ordered(got.groups)).toEqual(ordered(c.groups));
    expect(got.hitCounts).toBe(c.hitCounts);
    expect(got.notes).toEqual([]);
    expect(summaryLine(got)).toBe(c.summary);
  });
});

describe("welcome text vectors", () => {
  it.each<any>(vectors("welcome").cases)("$name", (c) => {
    expect(alignAll(c.lines, c.align)).toEqual(c.expected);
  });
});
