// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { defaultConventional } from "@openpsr/core/psr500";
import { CHANNEL_CELLS, applyCell, cellText, checkCell, clearedText, matching, parseNacText, squelchText, suggestions, withNac } from "../src/radios/psr500/lib/sheet";

const base = () => ({ ...defaultConventional(), tag: "Test", frequencyHz: 154_280_000 });

const apply = (col: (typeof CHANNEL_CELLS)[number], text: string) => {
  const r = applyCell(base(), col, text);
  if (!r.ok) throw new Error(r.error);
  return r.rec;
};

describe("channel cells", () => {
  it("applies a name and refuses one that is too long", () => {
    expect(apply("tag", "Fire Dispatch  ").tag).toBe("Fire Dispatch");
    expect(checkCell(base(), "tag", "x".repeat(17))).toMatch(/16 characters/);
    expect(apply("tag", "").tag).toBe("");
  });

  it("reads a frequency the way the dialog does", () => {
    expect(apply("f", "146.52").frequencyHz).toBe(146_520_000);
    expect(apply("f", "851,0125").frequencyHz).toBe(851_012_500);
    expect(checkCell(base(), "f", "abc")).toMatch(/frequency in MHz/);
    expect(checkCell(base(), "f", "146.5201")).toMatch(/625/);
    expect(checkCell(base(), "f", "")).not.toBeNull();
  });

  it("reads a mode by name, in any case", () => {
    expect(apply("m", "nfm").mode).toBe(2);
    expect(apply("m", "AUTO").mode).toBe(3);
    expect(checkCell(base(), "m", "wfm")).toMatch(/unknown mode/);
    expect(checkCell(base(), "m", "")).toMatch(/Choose a mode/);
  });

  it("reads squelch as tones, codes, NACs and none", () => {
    const tone = apply("sq", "100.0");
    expect([tone.squelchType, squelchText(tone)]).toEqual([1, "100.0"]);
    const dcs = apply("sq", "D023");
    expect([dcs.squelchType, squelchText(dcs)]).toEqual([2, "D023"]);
    expect(apply("sq", "023").squelchType).toBe(2);
    const nac = apply("sq", "NAC 293");
    expect([nac.squelchType, nac.squelchValue, squelchText(nac)]).toEqual([3, 0x293, "NAC 293"]);
    expect(apply("sq", "293 nac").squelchValue).toBe(0x293);
    expect(apply("sq", "off").squelchType).toBe(0);
    expect(apply("sq", "").squelchType).toBe(0);
    expect(apply("sq", "search").squelchType).toBe(4);
    expect(checkCell(base(), "sq", "99.9")).toMatch(/not one the scanner has/);
    expect(checkCell(base(), "sq", "023I")).toMatch(/inverted/);
    expect(checkCell(base(), "sq", "banana")).toMatch(/not understood/);
  });

  it("reads delay as off or seconds in half-second steps", () => {
    const d = apply("d", "2");
    expect([d.delayEnabled, d.delayTenths, cellText("d", d)]).toEqual([true, 20, "2"]);
    expect(apply("d", "2.5").delayTenths).toBe(25);
    expect(apply("d", "off").delayEnabled).toBe(false);
    expect(apply("d", "").delayEnabled).toBe(false);
    expect(checkCell(base(), "d", "2.3")).toMatch(/0.5 s steps/);
    expect(checkCell(base(), "d", "30")).not.toBeNull();
  });

  it("round-trips what a cell shows back through the editor", () => {
    const rec = { ...base(), ...applyCellFields() };
    for (const col of CHANNEL_CELLS) {
      const text = cellText(col, rec);
      const again = applyCell(rec, col, text);
      expect(again.ok, `${col} "${text}"`).toBe(true);
      if (again.ok) expect(cellText(col, again.rec)).toBe(text);
    }
  });

  it("leaves every other byte of the record alone", () => {
    const rec = { ...base(), priority: true, lockout: true, scanLists: [1, 3], alarm: 4, ledColor: 5 };
    const r = applyCell(rec, "m", "AM");
    expect(r.ok && { ...r.rec, mode: rec.mode }).toEqual(rec);
    expect(rec.scanLists).toEqual([1, 3]);
  });

  it("says what Delete writes", () => {
    expect([clearedText("tag"), clearedText("sq"), clearedText("d"), clearedText("f"), clearedText("m")]).toEqual(["", "none", "off", null, null]);
  });
});

describe("suggestions", () => {
  it("lists modes, delays and squelches, and none for free text", () => {
    expect(suggestions("m").map((s) => s.value)).toEqual(["AM", "FM", "NFM", "AUTO"]);
    expect(suggestions("d")[0]).toEqual({ value: "off", label: "Off" });
    expect(suggestions("d")).toHaveLength(51);
    expect(suggestions("sq").some((s) => s.value === "D023")).toBe(true);
    expect(suggestions("sq").some((s) => s.value === "146.2")).toBe(true);
    expect(suggestions("tag")).toEqual([]);
    expect(suggestions("f")).toEqual([]);
  });

  it("puts those that start with what was typed first", () => {
    expect(matching(suggestions("m"), "fm").map((s) => s.value)).toEqual(["FM", "NFM"]);
    expect(matching(suggestions("m"), "n").map((s) => s.value)).toEqual(["NFM"]);
    expect(matching(suggestions("m"), "")).toHaveLength(4);
    const d02 = matching(suggestions("sq"), "d02").map((s) => s.value);
    expect(d02.slice(0, 2)).toEqual(["D021", "D023"]);
    expect(d02.every((v) => v.toLowerCase().startsWith("d02"))).toBe(true);
    expect(matching(suggestions("m"), "zzz")).toEqual([]);
  });

  it("offers only what the cell then accepts", () => {
    for (const col of ["m", "sq", "d"] as const) {
      for (const s of suggestions(col)) expect(checkCell(base(), col, s.value), `${col} ${s.value}`).toBeNull();
    }
    for (const typed of ["293", "f7e", "023", "93", "a", "nac 29", "$f7e", "293 nac", "0x293", "FFF", "000"]) {
      for (const s of withNac(typed, matching(suggestions("sq"), typed))) expect(checkCell(base(), "sq", s.value), `${typed} -> ${s.value}`).toBeNull();
    }
  });

  describe("NAC suggestions", () => {
    const sq = suggestions("sq");
    const offered = (typed: string) => withNac(typed, matching(sq, typed)).map((s) => s.value);

    it("reads a NAC from the text, named or bare", () => {
      expect(parseNacText("293")).toEqual({ hex: "293", named: false });
      expect(parseNacText(" f7e ")).toEqual({ hex: "f7e", named: false });
      expect(parseNacText("NAC 293")).toEqual({ hex: "293", named: true });
      expect(parseNacText("nac$f7e")).toEqual({ hex: "f7e", named: true });
      expect(parseNacText("293 NAC")).toEqual({ hex: "293", named: true });
      expect(parseNacText("$293")).toEqual({ hex: "293", named: true });
      expect(parseNacText("0x293")).toEqual({ hex: "293", named: true });
      for (const t of ["", "nac", "1234", "12g", "d023x", "$", "nac 1234", "146.2"]) expect(parseNacText(t), t).toBeNull();
    });

    it("offers the NAC the text spells, padded to three digits", () => {
      expect(offered("293")).toEqual(["NAC 293"]);
      expect(offered("f7e")).toEqual(["NAC F7E"]);
      expect(offered("FFF")).toEqual(["NAC FFF"]);
      expect(offered("93").at(-1)).toBe("NAC 093");
      expect(withNac("293", []).map((s) => s.label)).toEqual(["NAC 293 (P25)"]);
    });

    it("lists the tones and codes the digits also match first, and the NAC after them", () => {
      expect(offered("023")).toEqual(["D023", "NAC 023"]);
      expect(offered("107")[0]).toBe("107.2");
      expect(offered("107").at(-1)).toBe("NAC 107");
    });

    it("offers only the NAC when the text names one", () => {
      for (const t of ["NAC 29", "$f7e", "293 nac", "0x293"]) expect(offered(t), t).toHaveLength(1);
      expect(offered("nac 29")).toEqual(["NAC 029"]);
      expect(offered("$f7e")).toEqual(["NAC F7E"]);
    });

    it("offers none for text that cannot be a NAC", () => {
      expect(offered("1234")).toEqual([]);
      expect(offered("nac")).toEqual([]);
      expect(offered("146.2")).toEqual(["146.2"]);
    });

    it("writes the NAC to the record and shows it back the same", () => {
      const r = apply("sq", "NAC F7E");
      expect([r.squelchType, r.squelchValue]).toEqual([3, 0xf7e]);
      expect(cellText("sq", r)).toBe("NAC F7E");
      expect(apply("sq", "NAC 093").squelchValue).toBe(0x93);
    });
  });
});

/** A record with a tone and a delay set, so that the round trip covers them. */
function applyCellFields() {
  const a = applyCell(base(), "sq", "D023");
  const b = a.ok ? applyCell(a.rec, "d", "2.5") : a;
  if (!b.ok) throw new Error(b.error);
  return { squelchType: b.rec.squelchType, squelchValue: b.rec.squelchValue, delayEnabled: b.rec.delayEnabled, delayTenths: b.rec.delayTenths };
}
