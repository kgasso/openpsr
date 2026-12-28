// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { MODES, ScannerImage, SQUELCH_TYPES } from "@openpsr/core/psr500";
import { QUICK_SETS, hasTones, knownFrequencies, quickAdd, quickRecord, startChecked, type QuickOptions } from "../src/radios/psr500/lib/quickAdd";

function blank() {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b.fill(0xff, 0x980, 0x1800);
  return new ScannerImage(b);
}
const options: QuickOptions = { squelch: "none", scanLists: [3], favorites: false, skywarn: false };
const set = (id: string) => QUICK_SETS.find((s) => s.id === id)!;
const mhz = (id: string, tag: string) => set(id).channels.find((c) => c.tag === tag)!.frequencyHz / 1e6;

describe("Quick add", () => {
  it("stores every channel of every set as listed", () => {
    const img = blank();
    const all = QUICK_SETS.flatMap((s) => s.channels);
    const made = quickAdd(img, all, options);
    expect(made).toHaveLength(all.length);
    made.forEach((n, i) => {
      const r = img.getConventional(n);
      expect([r.tag, r.frequencyHz, MODES[r.mode], r.scanLists]).toEqual([all[i]!.tag, all[i]!.frequencyHz, all[i]!.mode, [3]]);
    });
  });

  it("repeats no name or frequency", () => {
    const all = QUICK_SETS.flatMap((s) => s.channels);
    expect(new Set(all.map((c) => c.tag)).size).toBe(all.length);
    expect(new Set(all.map((c) => c.frequencyHz)).size).toBe(all.length);
  });

  it("has the published number of channels, and spot values from the rules", () => {
    expect(QUICK_SETS.map((s) => [s.id, s.channels.length])).toEqual([["gmrs", 30], ["murs", 5], ["cb", 40], ["ham", 8], ["business", 17]]);
    expect(mhz("gmrs", "FRS/GMRS 01")).toBe(462.5625);
    expect(mhz("gmrs", "FRS/GMRS 14")).toBe(467.7125);
    expect(mhz("gmrs", "GMRS 22 INPUT")).toBe(467.725);
    expect(mhz("cb", "CB 01")).toBe(26.965);
    expect(mhz("cb", "CB 09 EMERGENCY")).toBe(27.065);
    expect(mhz("cb", "CB 19 HIGHWAY")).toBe(27.185);
    // the three that are out of frequency order
    expect(["CB 23", "CB 24", "CB 25"].map((t) => mhz("cb", t))).toEqual([27.255, 27.235, 27.245]);
    expect(mhz("cb", "CB 40")).toBe(27.405);
  });

  it("sets the Search squelch only where tones are used", () => {
    const search = { ...options, squelch: "search" as const };
    const type = (id: string, o: QuickOptions) => SQUELCH_TYPES[quickRecord(set(id).channels[0]!, o).squelchType];
    expect(type("murs", options)).toBe("None");
    expect(type("murs", search)).toBe("Search");
    expect(type("cb", search)).toBe("None");
    expect(QUICK_SETS.filter((s) => !hasTones(s)).map((s) => s.id)).toEqual(["cb"]);
  });

  it("leaves out what the image already has when it checks the suggested ones", () => {
    const img = blank();
    expect(startChecked(set("gmrs"), knownFrequencies(img)).size).toBe(22);
    quickAdd(img, [set("gmrs").channels[0]!], options);
    const start = startChecked(set("gmrs"), knownFrequencies(img));
    expect(start.size).toBe(21);
    expect(start.has("FRS/GMRS 01")).toBe(false);
    expect(start.has("GMRS 15 INPUT")).toBe(false);
  });
});
