// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  ScannerImage,
  SERVICE_TYPES,
  SWEEPER_TYPES,
  type LimitSearch,
  type ServiceSearch,
  defaultLimitSearch,
  defaultServiceSearch,
  defaultSweeper,
} from "@openpsr/core/psr500";
import {
  SEARCH_CELLS,
  SWEEP_CELLS,
  applySearchCell,
  applySweepCell,
  checkSearchCell,
  groupsText,
  matching,
  parseGroups,
  parseRange,
  parseSearchFlags,
  parseService,
  searchCellText,
  searchClearedText,
  searchFlagList,
  searchFlagsText,
  searchSuggestions,
  serviceGroupCount,
  serviceText,
  sweepCellText,
  sweepClearedText,
  sweepSuggestions,
} from "../src/radios/psr500/lib/searchSheet";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

const limit = (): LimitSearch => ({ ...defaultLimitSearch(), tag: "RAIL", lowHz: 160_215_000, highHz: 161_565_000 });
const marine = (): ServiceSearch => ({ ...defaultServiceSearch(), tag: "MARINE", serviceType: 4, enabled: [0, 1, 2, 5] });

const doSearch = (o: LimitSearch | ServiceSearch, col: (typeof SEARCH_CELLS)[number], text: string) => {
  const r = applySearchCell(o, col, text);
  if (!r.ok) throw new Error(r.error);
  return r.obj;
};
const doSweep = (col: (typeof SWEEP_CELLS)[number], text: string, s = defaultSweeper()) => {
  const r = applySweepCell(s, col, text);
  if (!r.ok) throw new Error(r.error);
  return r.obj;
};

describe("groups", () => {
  it("writes ranges and reads them back", () => {
    expect(groupsText([0, 1, 2, 3, 4, 7], 10)).toBe("1-5 8");
    expect(groupsText([0, 1], 10)).toBe("1 2");
    expect(groupsText([], 10)).toBe("none");
    expect(groupsText([0, 1, 2], 3)).toBe("all");
    const p = parseGroups("1-5 8", 10, []);
    expect(p).toEqual({ ok: true, on: [0, 1, 2, 3, 4, 7] });
  });
  it("changes what is on with a sign, and keeps bits past the list", () => {
    expect(parseGroups("+9 -1", 10, [0, 1, 40])).toEqual({ ok: true, on: [1, 8, 40] });
    expect(parseGroups("none", 10, [0, 1, 40])).toEqual({ ok: true, on: [40] });
    expect(parseGroups("all", 3, [])).toEqual({ ok: true, on: [0, 1, 2] });
  });
  it("says why it cannot read a group", () => {
    expect(parseGroups("11", 10, [])).toMatchObject({ ok: false, error: "Groups run from 1 to 10." });
    expect(parseGroups("5-2", 10, [])).toMatchObject({ ok: false });
    expect(parseGroups("x", 10, [])).toMatchObject({ ok: false });
    expect(parseGroups("1", 0, [])).toMatchObject({ ok: false, error: "There is nothing to choose for this service." });
  });
});

describe("a limit search's range", () => {
  it("reads MHz, low first, in a few spellings", () => {
    expect(parseRange("160.215-161.565")).toEqual({ ok: true, lowHz: 160_215_000, highHz: 161_565_000 });
    expect(parseRange(" 160.215 to 161.565 MHz")).toEqual({ ok: true, lowHz: 160_215_000, highHz: 161_565_000 });
    expect(parseRange("160.215\u2013161.565")).toMatchObject({ ok: true });
  });
  it("names the half that is wrong", () => {
    expect(parseRange("160.215")).toMatchObject({ ok: false });
    expect(parseRange("118.0-137.0x")).toMatchObject({ ok: false, error: expect.stringContaining("High frequency") });
  });
  it("is one cell that round-trips", () => {
    const o = limit();
    expect(searchCellText("r", o)).toBe("160.215-161.565");
    expect(doSearch(o, "r", "151.0-155.0")).toMatchObject({ lowHz: 151_000_000, highHz: 155_000_000 });
  });
  it("does not take a service in a limit search", () => {
    expect(checkSearchCell(limit(), "r", "Marine Radio")).toMatch(/range in MHz/);
  });
});

describe("a service search", () => {
  it("holds the service and its groups in one cell", () => {
    expect(searchCellText("r", marine())).toBe("Marine Radio: 1-3 6");
    expect(serviceText(0, [0, 1, 2, 3, 4])).toBe("Public Safety: all");
  });
  it("keeps the groups when only the groups change", () => {
    const o = doSearch(marine(), "r", "Marine Radio: 1-4");
    expect(o).toMatchObject({ serviceType: 4, enabled: [0, 1, 2, 3] });
  });
  it("turns every group on for another service, unless it lists some", () => {
    const o = doSearch(marine(), "r", "Aircraft") as ServiceSearch;
    expect(o.serviceType).toBe(1);
    expect(o.enabled).toHaveLength(64);
    const p = doSearch(marine(), "r", "Aircraft: 1") as ServiceSearch;
    // bits past the service's own list stay as they were (all on after a change of service), as in the dialog
    expect(p.enabled.filter((n) => n < serviceGroupCount(1))).toEqual([0]);
    expect(searchCellText("r", p)).toBe("Aircraft: 1");
  });
  it("keeps what is on when the same service is typed without groups", () => {
    expect(doSearch(marine(), "r", "marine radio")).toMatchObject({ enabled: [0, 1, 2, 5] });
  });
  it("reads a short unique start of a name, and refuses a service it does not know", () => {
    expect(parseService("Air", { serviceType: 4, enabled: [] })).toMatchObject({ ok: true, serviceType: 1 });
    expect(parseService("Fire", { serviceType: 4, enabled: [] })).toMatchObject({ ok: false });
    expect(parseService("", { serviceType: 4, enabled: [] })).toMatchObject({ ok: false });
  });
  it("does not take a range in a service search", () => {
    expect(checkSearchCell(marine(), "r", "160.215-161.565")).toMatch(/not a service/);
  });
  it("suggests the services", () => {
    expect(searchSuggestions("r", marine()).map((s) => s.value)).toEqual([...SERVICE_TYPES]);
    expect(searchSuggestions("r", limit())).toEqual([]);
  });
  it("lists the groups a service has", () => {
    expect(serviceGroupCount(0)).toBeGreaterThan(0);
  });
});

describe("the cells a search and a sweeper share", () => {
  it("sets the mode", () => {
    expect(doSearch(limit(), "m", "fm")).toMatchObject({ mode: 1 });
    expect(checkSearchCell(limit(), "m", "SSB")).toMatch(/Choose a mode/);
  });
  it("sets the delay", () => {
    expect(doSearch(limit(), "d", "off")).toMatchObject({ delayEnabled: false });
    expect(doSearch(limit(), "d", "2")).toMatchObject({ delayEnabled: true, delayTenths: 20 });
    expect(checkSearchCell(limit(), "d", "soon")).not.toBeNull();
  });
  it("holds the name to 16 characters", () => {
    expect(checkSearchCell(limit(), "tag", "X".repeat(17))).toMatch(/16 characters/);
    expect(doSearch(limit(), "tag", "AIR BAND")).toMatchObject({ tag: "AIR BAND" });
  });
  it("reads flags, with Zeromatic on unless noZM says so", () => {
    expect(parseSearchFlags("Pri Att", limit())).toEqual({
      ok: true,
      flags: { priority: true, lockout: false, attenuator: true, scanDown: false, zeromatic: true },
    });
    const f = parseSearchFlags("down noZM", limit());
    expect(f).toMatchObject({ ok: true, flags: { scanDown: true, zeromatic: false } });
    expect(parseSearchFlags("+pri", { ...limit(), lockout: true })).toMatchObject({ ok: true, flags: { priority: true, lockout: true } });
    expect(parseSearchFlags("fast", limit())).toMatchObject({ ok: false });
  });
  it("shows the flags that are on, and noZM when Zeromatic is off", () => {
    const o = { ...limit(), priority: true, zeromatic: false };
    expect(searchFlagList(o).map((x) => x.word)).toEqual(["Pri", "noZM"]);
    expect(searchFlagsText(limit())).toBe("");
    expect(doSearch(limit(), "fl", "Pri L/O")).toMatchObject({ priority: true, lockout: true, zeromatic: true });
  });
  it("sets the scan lists and the alert", () => {
    expect(doSearch(limit(), "l", "1-3 fav")).toMatchObject({ scanLists: [1, 2, 3], favorites: true });
    expect(checkSearchCell(limit(), "l", "21")).toMatch(/1 to 20/);
    expect(doSearch(limit(), "al", "Chirp")).toMatchObject({ alarm: 1 });
  });
  it("offers only what the cell accepts", () => {
    for (const col of SEARCH_CELLS) {
      for (const s of searchSuggestions(col, marine())) expect(checkSearchCell(marine(), col, s.value), `${col}: ${s.value}`).toBeNull();
    }
    for (const col of SWEEP_CELLS) {
      for (const s of sweepSuggestions(col)) expect(applySweepCell(defaultSweeper(), col, s.value).ok, `${col}: ${s.value}`).toBe(true);
    }
  });
  it("starts an edit with text the cell reads back unchanged", () => {
    for (const o of [limit(), marine()]) {
      for (const col of SEARCH_CELLS) {
        const r = applySearchCell(o, col, searchCellText(col, o));
        expect(r.ok, `${o.type} ${col}`).toBe(true);
        if (r.ok) expect(r.obj).toEqual(o);
      }
    }
    const s = { ...defaultSweeper(), tag: "SWEEP", priority: true, special: true };
    for (const col of SWEEP_CELLS) {
      const r = applySweepCell(s, col, sweepCellText(col, s));
      expect(r.ok, `sweeper ${col}`).toBe(true);
      if (r.ok) expect(r.obj).toEqual(s);
    }
  });
  it("clears a cell with the text Delete writes", () => {
    expect(searchClearedText("d")).toBe("off");
    expect(searchClearedText("r")).toBeNull();
    expect(sweepClearedText("s")).toBe("no");
    expect(sweepClearedText("t")).toBeNull();
  });
});

describe("a sweeper", () => {
  it("changes its type", () => {
    expect(doSweep("t", "public safety")).toMatchObject({ sweeperType: 1 });
    expect(applySweepCell(defaultSweeper(), "t", "Everything")).toMatchObject({ ok: false });
    expect(sweepSuggestions("t").map((s) => s.value)).toEqual([...SWEEPER_TYPES]);
  });
  it("edits the groups of the type it uses and leaves the other alone", () => {
    const s = { ...defaultSweeper(), sweeperType: 1, allBands: [0, 1], publicSafety: [0, 1, 2, 3, 4] };
    const o = doSweep("g", "1 3", s);
    expect(o.publicSafety).toEqual([0, 2]);
    expect(o.allBands).toEqual([0, 1]);
    expect(applySweepCell(s, "g", "6")).toMatchObject({ ok: false, error: "Groups run from 1 to 5." });
  });
  it("sets Special", () => {
    expect(doSweep("s", "yes")).toMatchObject({ special: true });
    expect(doSweep("s", "no", { ...defaultSweeper(), special: true })).toMatchObject({ special: false });
    expect(applySweepCell(defaultSweeper(), "s", "maybe")).toMatchObject({ ok: false });
  });
});

describe("what the codec takes", () => {
  it("saves an edited search and sweeper into an image", () => {
    const img = new ScannerImage(blank());
    const a = img.addSearchObject(limit());
    const b = img.addSearchObject(marine());
    const c = img.addSweeper(defaultSweeper());
    img.setSearchObject(a, doSearch(img.getSearchObject(a), "r", "151.0-155.0"));
    img.setSearchObject(b, doSearch(img.getSearchObject(b), "r", "Marine Radio: 1-4"));
    img.setSweeper(c, doSweep("g", "1-3", img.getSweeper(c)));
    expect(img.getSearchObject(a)).toMatchObject({ lowHz: 151_000_000, highHz: 155_000_000 });
    expect(img.getSearchObject(b)).toMatchObject({ enabled: [0, 1, 2, 3] });
    expect(img.getSweeper(c).allBands).toEqual([0, 1, 2]);
  });
});

describe("matching suggestions", () => {
  it("narrows by what is typed", () => {
    expect(matching(searchSuggestions("m"), "a").map((s) => s.value)).toEqual(["AM", "AUTO"]);
  });
});
