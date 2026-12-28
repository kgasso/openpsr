// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ScannerImage, defaultTrunkSystem } from "@openpsr/core/psr500";
import {
  LCN_SLOTS,
  SYS_CELLS,
  applySysCell,
  checkSysCell,
  lcnText,
  parseLcns,
  roamApplies,
  sysCellText,
  sysClearedText,
  sysSuggestions,
} from "../src/radios/psr500/lib/sysSheet";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

const MOTOROLA = 0; // Motorola 800/900: multi site, all three tables, fleet map
const P25_AUTO = 3; // multi site, no table choice
const EDACS = 4; // none of those
const sys = (type: number, over = {}) => ({ ...defaultTrunkSystem(), tag: "SYS A", systemType: type, ...over });
const doApply = (s: ReturnType<typeof sys>, col: (typeof SYS_CELLS)[number], text: string) => {
  const r = applySysCell(s, col, text);
  if (!r.ok) throw new Error(r.error);
  return r.sys;
};

describe("the LCN list", () => {
  it("writes one frequency per position, with a dash for an empty one", () => {
    const hz = Array<number>(LCN_SLOTS).fill(0);
    hz[0] = 851_012_500;
    hz[2] = 851_612_500;
    expect(lcnText(hz)).toBe("851.0125 - 851.6125");
    expect(lcnText(Array<number>(LCN_SLOTS).fill(0))).toBe("");
  });
  it("reads spaces, commas and lines, and pads to 32", () => {
    const p = parseLcns("851.0125, 851.3375\n-  852.0375");
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.hz).toHaveLength(LCN_SLOTS);
      expect(p.hz.slice(0, 4)).toEqual([851_012_500, 851_337_500, 0, 852_037_500]);
    }
    expect(parseLcns("")).toMatchObject({ ok: true });
  });
  it("names the position that is wrong", () => {
    expect(parseLcns("851.0125 abc")).toMatchObject({ ok: false, error: expect.stringContaining("LCN 2") });
    expect(parseLcns("851.0126")).toMatchObject({ ok: false, error: expect.stringContaining("LCN 1") });
  });
  it("holds 32 and no more", () => {
    expect(parseLcns(Array(33).fill("851.0125").join(" "))).toMatchObject({ ok: false });
    expect(parseLcns(Array(32).fill("851.0125").join(" "))).toMatchObject({ ok: true });
  });
  it("round-trips through a cell", () => {
    const s = sys(MOTOROLA, { frequenciesHz: [851_012_500, 0, 851_612_500, ...Array<number>(29).fill(0)] });
    expect(doApply(s, "lcn", sysCellText("lcn", s)).frequenciesHz).toEqual(s.frequenciesHz);
  });
});

describe("the other cells", () => {
  it("changes the name, within 16 characters", () => {
    expect(doApply(sys(MOTOROLA), "tag", "COUNTY").tag).toBe("COUNTY");
    expect(checkSysCell(sys(MOTOROLA), "tag", "X".repeat(17))).toMatch(/16 characters/);
  });
  it("changes the control channel dwell", () => {
    expect(doApply(sys(MOTOROLA), "dw", "12").ccDwell).toBe(12);
    expect(checkSysCell(sys(MOTOROLA), "dw", "201")).not.toBeNull();
    expect(checkSysCell(sys(MOTOROLA), "dw", "x")).not.toBeNull();
  });
  it("changes the multi site mode where the type has one", () => {
    expect(doApply(sys(MOTOROLA), "ms", "roam").multiSiteMode).toBe(1);
    expect(checkSysCell(sys(EDACS), "ms", "ROAM")).toMatch(/Motorola and P25/);
    expect(checkSysCell(sys(MOTOROLA), "ms", "Wide")).toMatch(/Choose a mode/);
    expect(sysCellText("ms", sys(EDACS))).toBe("n/a");
  });
  it("takes the ROAM thresholds only in ROAM mode", () => {
    const off = sys(MOTOROLA, { multiSiteMode: 0 });
    const roam = sys(MOTOROLA, { multiSiteMode: 1, roamLow: 10, roamHigh: 20 });
    expect(roamApplies(off)).toBe(false);
    expect(checkSysCell(off, "rl", "30")).toMatch(/ROAM/);
    expect(doApply(roam, "rl", "30").roamLow).toBe(30);
    expect(doApply(roam, "rh", "60").roamHigh).toBe(60);
    expect(checkSysCell(roam, "rh", "100")).not.toBeNull();
    expect(sysCellText("rl", off)).toBe("n/a");
  });
  it("takes only the trunking tables the type allows", () => {
    expect(doApply(sys(MOTOROLA), "tb", "Splinter").trunkingTable).toBe(1);
    expect(checkSysCell(sys(P25_AUTO), "tb", "Splinter")).toMatch(/Motorola and P25/);
    expect(checkSysCell(sys(2), "tb", "Splinter")).toMatch(/cannot use/);
    expect(sysCellText("tb", sys(EDACS))).toBe("n/a");
  });
  it("sets the lockout", () => {
    expect(doApply(sys(MOTOROLA), "lo", "yes").lockout).toBe(true);
    expect(doApply(sys(MOTOROLA, { lockout: true }), "lo", "no").lockout).toBe(false);
    expect(checkSysCell(sys(MOTOROLA), "lo", "maybe")).toMatch(/Yes or No/);
  });
  it("offers only what the cell accepts", () => {
    for (const col of SYS_CELLS) {
      for (const s of sysSuggestions(col)) expect(checkSysCell(sys(MOTOROLA), col, s.value), `${col}: ${s.value}`).toBeNull();
    }
  });
  it("starts an edit with text the cell reads back unchanged", () => {
    for (const type of [MOTOROLA, P25_AUTO, EDACS]) {
      const s = sys(type, { frequenciesHz: [851_012_500, ...Array<number>(31).fill(0)] });
      for (const col of SYS_CELLS) {
        const text = sysCellText(col, s);
        if (text === "n/a") continue;
        const r = applySysCell(s, col, text);
        expect(r.ok, `type ${type} ${col}`).toBe(true);
        if (r.ok) expect(r.sys).toEqual(s);
      }
    }
  });
  it("clears a cell with the text Delete writes", () => {
    expect(sysClearedText("lcn")).toBe("");
    expect(sysClearedText("lo")).toBe("no");
    expect(sysClearedText("dw")).toBeNull();
  });
});

describe("what the codec takes", () => {
  it("saves an edited system into an image", () => {
    const img = new ScannerImage(blank());
    const head = img.addTrunkSystem(sys(MOTOROLA));
    let s = img.getTrunkSystem(head);
    s = doApply(s, "ms", "ROAM");
    s = doApply(s, "rl", "25");
    s = doApply(s, "lcn", "851.0125 851.3375");
    img.setTrunkSystem(head, s);
    const back = img.getTrunkSystem(head);
    expect(back).toMatchObject({ multiSiteMode: 1, roamLow: 25 });
    expect(back.frequenciesHz.slice(0, 3)).toEqual([851_012_500, 851_337_500, 0]);
  });
});
