// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  ScannerImage,
  filterRrTalkgroups,
  hasModeColumn,
  makeRrSystem,
  readRrSites,
  systemFrequencies,
} from "../src/radios/psr500";
import { parseCsv } from "../src/shared/csv";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b.fill(0xff, 0x980, 0x1800);
  return b;
}

const SITES = [
  "RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies",
  "1,001,01,293,Example North,Example County,,,,851.01250c,851.51250,852.01250",
  "1,002,02,293,Example South,Example County,,,,851.01250,853.51250c,854.01250,500.00001",
].join("\n");

describe("RadioReference trunking sites", () => {
  it("reads the sites and the frequencies that run past the header", () => {
    const read = readRrSites(SITES);
    expect(read.problems).toEqual([]);
    expect(read.sites.map((s) => [s.siteDec, s.siteHex, s.nac, s.description, s.county])).toEqual([
      ["001", "01", "293", "Example North", "Example County"],
      ["002", "02", "293", "Example South", "Example County"],
    ]);
    expect(read.sites[0]!.frequencies).toEqual([
      { hz: 851_012_500, control: true },
      { hz: 851_512_500, control: false },
      { hz: 852_012_500, control: false },
    ]);
    expect(read.ignored).toBe(1); // 500.00001 is off the grid
  });

  it("combines sites with the control channels first and each frequency once", () => {
    const f = systemFrequencies(readRrSites(SITES).sites);
    expect(f.frequenciesHz.slice(0, 6)).toEqual([851_012_500, 853_512_500, 851_512_500, 852_012_500, 854_012_500, 0]);
    expect(f.frequenciesHz).toHaveLength(32);
    expect(f.repeated).toBe(1);
    expect(f.dropped).toBe(0);
  });

  it("keeps 32 and counts the rest", () => {
    const many = Array.from({ length: 40 }, (_, i) => (851_000_000 + i * 12_500) / 1e6 + "").join(",");
    const read = readRrSites(`Site Dec,Frequencies\n1,${many}\n`);
    const f = systemFrequencies(read.sites);
    expect(f.frequenciesHz.every((v) => v > 0)).toBe(true);
    expect(f.dropped).toBe(8);
  });

  it("refuses a file that is not a sites file", () => {
    expect(readRrSites("Frequency,Mode\n1,2\n").problems[0]).toMatch(/not a RadioReference sites file/);
  });
});

describe("a whole system from RadioReference files", () => {
  const talkgroups = ["Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category", "100,64,DISPATCH,D,x,y,z", "101,65,SECRET,E,x,y,z", "102,66,PHASE TWO,T,x,y,z", "103,67,FIRE ONE,A,x,y,z", "103,67,FIRE ONE AGAIN,A,x,y,z"].join("\n");
  const sites = readRrSites(SITES).sites;
  const spec = { name: "Example System", type: 3, sites, talkgroups, filter: { skipEncrypted: true, skipTdma: false }, scanList: 4 };

  it("adds the system with its frequencies and the talkgroups the filters keep", () => {
    const made = makeRrSystem(blank(), spec);
    expect(made).toMatchObject({ added: 3, filtered: 1, repeated: 1, problems: 0, noId: false });
    const img = new ScannerImage(made.image);
    const sys = img.getTrunkSystem(made.head);
    expect(sys).toMatchObject({ tag: "Example System", systemType: 3 });
    expect(sys.frequenciesHz.slice(0, 5)).toEqual([851_012_500, 853_512_500, 851_512_500, 852_012_500, 854_012_500]);
    const tgs = img.talkgroups().map((n) => img.getTalkgroup(n));
    expect(tgs.map((t) => [t.talkgroupId, t.tag])).toEqual([
      [100, "DISPATCH"],
      [102, "PHASE TWO"],
      [103, "FIRE ONE"],
    ]);
    expect(tgs.every((t) => t.systemIndex === made.head && t.scanLists.join() === "4")).toBe(true);
  });

  it("can keep encrypted talkgroups, drop TDMA ones and use no scan list", () => {
    const made = makeRrSystem(blank(), { ...spec, filter: { skipEncrypted: false, skipTdma: true }, scanList: 0 });
    const img = new ScannerImage(made.image);
    expect(img.talkgroups().map((n) => img.getTalkgroup(n).talkgroupId)).toEqual([100, 101, 103]);
    expect(img.getTalkgroup(img.talkgroups()[0]!).scanLists).toEqual([]);
  });

  it("makes just the system when there is no talkgroups file, and leaves the input alone", () => {
    const before = blank();
    const copy = Uint8Array.from(before);
    const made = makeRrSystem(before, { ...spec, talkgroups: undefined });
    expect(made.added).toBe(0);
    expect(new ScannerImage(made.image).trunkSystems()).toEqual([made.head]);
    expect(before).toEqual(copy);
  });

  it("says when the talkgroups file has no ID column", () => {
    expect(makeRrSystem(blank(), { ...spec, talkgroups: "Alpha Tag,Mode\nX,D\n" })).toMatchObject({ noId: true, added: 0 });
  });
});

describe("RadioReference talkgroup modes", () => {
  const text = ["Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category", "100,64,A,D,x,y,z", "101,65,B,E,x,y,z", "102,66,C,T,x,y,z", "103,67,D,TE,x,y,z", "104,68,E,A,x,y,z"].join("\n");
  const [header, ...rows] = parseCsv(text);

  it("leaves out encrypted and TDMA talkgroups as asked", () => {
    expect(hasModeColumn(header!)).toBe(true);
    const ids = (r: { rows: string[][] }) => r.rows.map((x) => x[0]);
    expect(ids(filterRrTalkgroups(header!, rows, { skipEncrypted: true, skipTdma: false }))).toEqual(["100", "102", "104"]);
    expect(ids(filterRrTalkgroups(header!, rows, { skipEncrypted: true, skipTdma: true }))).toEqual(["100", "104"]);
    expect(filterRrTalkgroups(header!, rows, { skipEncrypted: false, skipTdma: false }).skipped).toBe(0);
  });

  it("does nothing without a Mode column", () => {
    expect(hasModeColumn(["Decimal", "Alpha Tag"])).toBe(false);
    expect(filterRrTalkgroups(["Decimal"], [["1"]], { skipEncrypted: true, skipTdma: true }).skipped).toBe(0);
  });
});
