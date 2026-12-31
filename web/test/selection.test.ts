// SPDX-License-Identifier: GPL-3.0-or-later
import { ScannerImage, defaultConventional, defaultServiceSearch, defaultSweeper, importChannelsCsv } from "@openpsr/core/psr500";
import { formatCsv } from "@openpsr/core";
import { describe, expect, it } from "vitest";
import { channelCsvFor, duplicateMany, nameList, needRoomFor, pickRows, pruneChecked } from "../src/radios/psr500/lib/selection";
import { ImageStore } from "../src/shell/lib/store";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** A store holding channels named ONE, TWO and THREE, and their object numbers. */
function threeChannels() {
  const store = new ImageStore();
  store.load(blank(), "test");
  const made: number[] = [];
  for (const tag of ["ONE", "TWO", "THREE"]) store.edit(tag, (i) => void made.push(i.addConventional({ ...defaultConventional(), tag })));
  return { store, picked: made.sort((a, b) => a - b) };
}

const tags = (store: ImageStore) => store.image!.conventionalObjects().map(([, r]) => r.tag);

describe("rows a command acts on", () => {
  it("takes the checked rows in object order, whatever order the table holds them in", () => {
    expect(pickRows([9, 3, 5], new Set([5, 9]), 3)).toEqual([5, 9]);
  });

  it("takes the selected row when none are checked, and nothing when it is not in the table", () => {
    expect(pickRows([3, 5], new Set(), 5)).toEqual([5]);
    expect(pickRows([3, 5], new Set(), 8)).toEqual([]);
    expect(pickRows([3, 5], new Set(), null)).toEqual([]);
  });

  it("ignores checks on rows that are gone", () => {
    expect(pickRows([3, 5], new Set([7]), 5)).toEqual([5]);
    expect([...pruneChecked(new Set([3, 7]), [3, 5])]).toEqual([3]);
    const unchanged = new Set([3]);
    expect(pruneChecked(unchanged, [3, 5])).toBe(unchanged);
  });
});

describe("duplicating several objects", () => {
  it("copies them all as one undo step, in the order given", () => {
    const { store, picked } = threeChannels();
    let made: number[] = [];
    expect(store.edit("Duplicate", (i) => void (made = duplicateMany(i, "channel", picked)))).toBeNull();
    expect(made.map((n) => store.image!.getConventional(n).tag)).toEqual(picked.map((n) => store.image!.getConventional(n).tag));
    expect(tags(store)).toHaveLength(6);
    store.undo();
    expect(tags(store)).toHaveLength(3);
  });

  it("changes nothing when they do not all fit", () => {
    const { store, picked } = threeChannels();
    store.edit("fill", (i) => {
      while (i.freeObjectIndexes().length > 1) i.addConventional(defaultConventional());
    });
    const full = store.bytes;
    expect(store.edit("Duplicate", (i) => void duplicateMany(i, "channel", picked))).toBe("Duplicating 3 channels needs 3 free object slots; 1 is free.");
    expect(store.bytes).toBe(full);
  });
});

describe("exporting channels", () => {
  const names = (rows: string[][]) => rows.slice(1).map((r) => r[1]);

  it("writes the checked channels, or all of them when none are checked", () => {
    const { store, picked } = threeChannels();
    expect(names(channelCsvFor(store.bytes!, new Set([picked[2]!, picked[0]!])))).toHaveLength(2);
    expect(names(channelCsvFor(store.bytes!, new Set()))).toHaveLength(3);
    expect(names(channelCsvFor(store.bytes!, new Set([1700])))).toHaveLength(3);
  });

  it("leaves the other channels alone when such a file is imported again", () => {
    const { store, picked } = threeChannels();
    const plan = importChannelsCsv(store.bytes!, formatCsv(channelCsvFor(store.bytes!, new Set([picked[1]!]))));
    expect([plan.updated, plan.added, plan.deleted]).toEqual([[picked[1]], [], []]);
    expect(plan.image).toEqual(store.bytes);
  });
});

describe("room for a blank row", () => {
  // The answer must match what adding the object says, for a full memory and for the last slots.
  for (const left of [0, 1, 2]) {
    it(`agrees with adding one when ${left} slots are free`, () => {
      const img = new ScannerImage(blank());
      while (img.freeObjectIndexes().length > left) img.addConventional(defaultConventional());
      const refuses = (f: () => unknown) => {
        try {
          f();
          return false;
        } catch {
          return true;
        }
      };
      const copy = () => new ScannerImage(img.toBytes());
      expect(refuses(() => needRoomFor(img, "channel"))).toBe(refuses(() => copy().addConventional(defaultConventional())));
      expect(refuses(() => needRoomFor(img, "search object"))).toBe(refuses(() => copy().addSearchObject(defaultServiceSearch())));
      expect(refuses(() => needRoomFor(img, "sweeper"))).toBe(refuses(() => copy().addSweeper({ ...defaultSweeper(), tag: "S" })));
      expect(refuses(() => needRoomFor(img, "channel"))).toBe(left === 0);
      expect(refuses(() => needRoomFor(img, "sweeper"))).toBe(left < 2);
    });
  }
});

describe("naming the rows in a question", () => {
  it("names the first few and counts the rest", () => {
    expect(nameList(["A", "B"])).toBe("A, B");
    expect(nameList(["A", "B", "C", "D"], 2)).toBe("A, B and 2 more");
  });
});
