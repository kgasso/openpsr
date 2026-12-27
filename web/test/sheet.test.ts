// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { defaultConventional } from "@openpsr/core/psr500";
import {
  CHANNEL_CELLS,
  alertParts,
  alertText,
  applyCell,
  cellText,
  checkCell,
  clearedText,
  flagList,
  flagsText,
  listsShort,
  listsText,
  listsTextFor,
  matching,
  parseAlert,
  parseFlags,
  parseLists,
  parseNacText,
  squelchText,
  suggestions,
  withNac,
} from "../src/radios/psr500/lib/sheet";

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
    });

    it("offers Search for the wildcard NAC $F7E, which P25 reads as any NAC", () => {
      for (const t of ["f7e", "F7E", "$f7e", "0xF7E", "nac f7e", "F7E NAC"]) expect(offered(t).at(-1), t).toBe("search");
      expect(withNac("$f7e", []).map((s) => s.label)).toEqual(["Search (any NAC, $F7E)"]);
      expect(offered("$f7e")).toEqual(["search"]);
    });

    it("offers none for text that cannot be a NAC", () => {
      expect(offered("1234")).toEqual([]);
      expect(offered("nac")).toEqual([]);
      expect(offered("146.2")).toEqual(["146.2"]);
    });

    it("writes the NAC to the record and shows it back the same", () => {
      const r = apply("sq", "NAC FFF");
      expect([r.squelchType, r.squelchValue]).toEqual([3, 0xfff]);
      expect(cellText("sq", r)).toBe("NAC FFF");
      expect(apply("sq", "NAC 093").squelchValue).toBe(0x93);
    });

    it("reads $293 and 0x293 when pasted", () => {
      for (const t of ["$293", "0x293", "0X293", "NAC $293", "$293 NAC"]) {
        const r = apply("sq", t);
        expect([r.squelchType, r.squelchValue], t).toEqual([3, 0x293]);
      }
      expect(apply("sq", "$29").squelchValue).toBe(0x29);
      expect(applyCell(base(), "sq", "$1000").ok).toBe(false);
    });

    it("turns the wildcard NAC $F7E into the Search squelch, however it is typed", () => {
      for (const t of ["NAC F7E", "$F7E", "$f7e", "0xF7E", "F7E NAC", "NAC $F7E"]) {
        const r = apply("sq", t);
        expect([r.squelchType, r.squelchValue], t).toEqual([4, 0]);
      }
    });

    it("keeps a NAC F7E that is already stored, and copies it in a form that pastes back the same", () => {
      const stored = { ...base(), squelchType: 3, squelchValue: 0xf7e };
      expect(cellText("sq", stored)).toBe("nac:F7E");
      const back = apply("sq", cellText("sq", stored));
      expect([back.squelchType, back.squelchValue]).toEqual([3, 0xf7e]);
    });
  });
});

describe("scan lists cell", () => {
  const withLists = (lists: number[], favorites = false, skywarn = false) => ({ ...base(), scanLists: lists, favorites, skywarn });
  const read = (text: string, rec = base()) => {
    const r = applyCell(rec, "l", text);
    if (!r.ok) throw new Error(r.error);
    return r.rec;
  };

  it("writes runs of three or more as ranges, and Fav and Sky last", () => {
    expect(listsTextFor([1, 2, 3, 4, 5, 8], true, false)).toBe("01-05 08 Fav");
    expect(listsTextFor([1, 2, 4, 5], false, true)).toBe("01 02 04 05 Sky");
    expect(listsTextFor([3, 2, 1, 1], false, false)).toBe("01-03");
    expect(listsTextFor([], false, false)).toBe("");
    expect(listsText(withLists(Array.from({ length: 20 }, (_, i) => i + 1), true))).toBe("01-20 Fav");
  });

  it("shows a short form in a narrow cell", () => {
    expect(listsShort(withLists([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], true))).toBe("01-20 Fav");
    expect(listsShort(withLists([1, 3, 5, 7, 9, 11]))).toBe("01 03 05 +3");
    expect(listsShort(withLists([2], false, true))).toBe("02 Sky");
    expect(listsShort(withLists([]))).toBe("");
  });

  it("sets the lists from plain text, in any order, with ranges", () => {
    const r = read("8 1-5 fav", withLists([20]));
    expect([r.scanLists, r.favorites, r.skywarn]).toEqual([[1, 2, 3, 4, 5, 8], true, false]);
    expect(read("1,2 3  Sky").scanLists).toEqual([1, 2, 3]);
    expect(read("").scanLists).toEqual([]);
    expect(read("none", withLists([4], true)).favorites).toBe(false);
  });

  it("changes the lists a channel has when an entry has a sign", () => {
    const rec = withLists([1, 2, 3], true);
    expect(read("+7", rec).scanLists).toEqual([1, 2, 3, 7]);
    expect(read("-2", rec).scanLists).toEqual([1, 3]);
    expect(read("-1-3 +9-10", rec).scanLists).toEqual([9, 10]);
    const f = read("-fav +sky", rec);
    expect([f.favorites, f.skywarn, f.scanLists]).toEqual([false, true, [1, 2, 3]]);
    expect(read("+5 6", rec).scanLists).toEqual([1, 2, 3, 5, 6]);
  });

  it("says what is wrong with an entry", () => {
    expect(checkCell(base(), "l", "21")).toMatch(/1 to 20/);
    expect(checkCell(base(), "l", "0")).toMatch(/1 to 20/);
    expect(checkCell(base(), "l", "5-2")).toMatch(/backwards/);
    expect(checkCell(base(), "l", "1 x")).toMatch(/"x" is not a scan list/);
    expect(checkCell(base(), "l", "1.5")).toMatch(/not a scan list/);
  });

  it("reads back what it writes, so copy, paste and fill agree", () => {
    for (const rec of [withLists([]), withLists([1]), withLists([1, 2, 3, 7, 9, 10, 11, 12], true, true), withLists(Array.from({ length: 20 }, (_, i) => i + 1))]) {
      const text = cellText("l", rec);
      const back = read(text, withLists([5, 6]));
      expect([back.scanLists, back.favorites, back.skywarn]).toEqual([rec.scanLists, rec.favorites, rec.skywarn]);
    }
    const parsed = parseLists("+3", withLists([1]));
    expect(parsed).toEqual({ ok: true, lists: [1, 3], favorites: false, skywarn: false });
  });

  it("is emptied by Delete", () => {
    expect(clearedText("l")).toBe("");
    expect(read(clearedText("l")!, withLists([1, 2], true)).scanLists).toEqual([]);
  });
});

describe("flags cell", () => {
  const read = (text: string, rec = base()) => {
    const r = applyCell(rec, "fl", text);
    if (!r.ok) throw new Error(r.error);
    return r.rec;
  };

  it("shows the flags that are set, and Digital AGC when it is off", () => {
    expect(flagsText(base())).toBe("");
    expect(flagsText({ ...base(), priority: true, attenuator: true })).toBe("Pri Att");
    expect(flagsText({ ...base(), lockout: true, audioBoost: true, digitalAgc: false, superTrack: false, priority: true, attenuator: true })).toBe("Pri L/O Att Boost noAGC noSuper");
    expect(base().superTrack && base().digitalAgc).toBe(true);
    expect(flagList({ ...base(), priority: true, lockout: true }).map((f) => f.kind)).toEqual(["accent", "warn"]);
  });

  it("sets the flags from plain text and leaves the others off, Digital AGC on", () => {
    const r = read("Pri att super", { ...base(), lockout: true, digitalAgc: false, superTrack: false });
    expect([r.priority, r.attenuator, r.superTrack, r.lockout, r.digitalAgc]).toEqual([true, true, true, false, true]);
    expect(read("noagc").digitalAgc).toBe(false);
    expect(read("NoSuper pri").superTrack).toBe(false);
    expect(read("pri").superTrack).toBe(true);
    expect(read("Priority, Lockout, Boost").audioBoost).toBe(true);
    expect(read("l/o").lockout).toBe(true);
    expect(read("").priority).toBe(false);
  });

  it("changes the flags a channel has when an entry has a sign", () => {
    const rec = { ...base(), priority: true, attenuator: true };
    const r = read("-pri +boost", rec);
    expect([r.priority, r.attenuator, r.audioBoost]).toEqual([false, true, true]);
    expect(read("+noagc", rec).digitalAgc).toBe(false);
    expect(read("-noagc", { ...rec, digitalAgc: false }).digitalAgc).toBe(true);
    expect(read("+nosuper", rec).superTrack).toBe(false);
    expect(read("-super", rec).superTrack).toBe(false);
  });

  it("refuses a word that is not a flag", () => {
    expect(checkCell(base(), "fl", "pri turbo")).toMatch(/"turbo" is not a flag/);
    expect(parseFlags("x", base()).ok).toBe(false);
  });

  it("reads back what it writes", () => {
    for (const rec of [base(), { ...base(), priority: true, lockout: true, digitalAgc: false, superTrack: false }, { ...base(), audioBoost: true, attenuator: true }]) {
      const back = read(cellText("fl", rec), { ...base(), superTrack: false, priority: true });
      expect([back.priority, back.lockout, back.attenuator, back.audioBoost, back.digitalAgc, back.superTrack]).toEqual([rec.priority, rec.lockout, rec.attenuator, rec.audioBoost, rec.digitalAgc, rec.superTrack]);
    }
  });
});

describe("alert cell", () => {
  const read = (text: string, rec = base()) => {
    const r = applyCell(rec, "al", text);
    if (!r.ok) throw new Error(r.error);
    return r.rec;
  };
  const alerting = { ...base(), alarm: 3, ledColor: 1, ledLatch: true, ledFlash: true, backlight: 1 };

  it("names only what is not at its default", () => {
    expect(alertText(base())).toBe("");
    expect(alertText(alerting)).toBe("Alert, LED Red, latch, flash, BL On");
    expect(alertText({ ...base(), ledColor: 5 })).toBe("LED Blue");
    expect(alertText({ ...base(), ledColor: 7 }, (i) => `Custom (preset ${i})`)).toBe("LED Custom (preset 7)");
    expect(alertParts(alerting)).toEqual({ alarm: "Alert", led: 1, extras: ["LED latch", "LED flash", "Backlight On"] });
    expect(alertParts(base())).toEqual({ alarm: null, led: 0, extras: [] });
  });

  it("reads the alarm, LED, latch, flash and backlight, in any order and case", () => {
    const r = read("bl flash, hilo, led yellow, LATCH");
    expect([r.alarm, r.ledColor, r.ledLatch, r.ledFlash, r.backlight]).toEqual([2, 2, true, false, 2]);
    expect(read("led 5").ledColor).toBe(5);
    expect(read("2chirp").alarm).toBe(5);
    expect(read("led flash").ledFlash).toBe(true);
  });

  it("puts what is not named back to its default", () => {
    const r = read("Chirp", alerting);
    expect([r.alarm, r.ledColor, r.ledLatch, r.ledFlash, r.backlight]).toEqual([1, 0, false, false, 0]);
    expect(read("", alerting).alarm).toBe(0);
    expect(read("none", alerting).ledColor).toBe(0);
  });

  it("says what is wrong with an entry", () => {
    expect(checkCell(base(), "al", "loud")).toMatch(/"loud" is not an alert setting/);
    expect(checkCell(base(), "al", "led purple")).toMatch(/not an LED color/);
    expect(checkCell(base(), "al", "bl dim")).toMatch(/not a backlight setting/);
    expect(parseAlert("x").ok).toBe(false);
  });

  it("reads back what it writes", () => {
    for (const rec of [base(), alerting, { ...base(), alarm: 7, ledColor: 7 }, { ...base(), backlight: 2 }]) {
      const back = read(cellText("al", rec), { ...base(), alarm: 4, ledFlash: true });
      expect([back.alarm, back.ledColor, back.ledLatch, back.ledFlash, back.backlight]).toEqual([rec.alarm, rec.ledColor, rec.ledLatch, rec.ledFlash, rec.backlight]);
    }
  });

  it("is emptied by Delete", () => {
    expect(clearedText("al")).toBe("");
    expect(read(clearedText("al")!, alerting).alarm).toBe(0);
  });
});

/** A record with a tone and a delay set, so that the round trip covers them. */
function applyCellFields() {
  const a = applyCell(base(), "sq", "D023");
  const b = a.ok ? applyCell(a.rec, "d", "2.5") : a;
  if (!b.ok) throw new Error(b.error);
  return { squelchType: b.rec.squelchType, squelchValue: b.rec.squelchValue, delayEnabled: b.rec.delayEnabled, delayTenths: b.rec.delayTenths };
}

describe("a row started with Enter", () => {
  it("has an empty frequency cell until one is typed", () => {
    const fresh = defaultConventional();
    expect(cellText("tag", fresh)).toBe("");
    expect(cellText("f", fresh)).toBe("");
    const r = applyCell(fresh, "f", "155.475");
    expect(r.ok && cellText("f", r.rec)).toBe("155.475");
  });
});
