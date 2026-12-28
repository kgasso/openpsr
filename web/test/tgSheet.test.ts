// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ScannerImage, TG_OBJECT_PRIVATE, TG_OBJECT_TALKGROUP, defaultTrunkSystem, encodeTalkgroup } from "@openpsr/core/psr500";
import {
  TG_CELLS,
  applyTgCell,
  checkTgCell,
  isTgCell,
  matching,
  parseTgFlags,
  tgCellText,
  tgClearedText,
  tgFlagList,
  tgFlagsText,
  tgSuggestions,
} from "../src/radios/psr500/lib/tgSheet";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** Made-up programming: one Motorola system with one talkgroup. */
function scene() {
  const img = new ScannerImage(blank());
  const sys = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS A", systemType: 3 });
  const idx = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "DISPATCH", talkgroupId: 1234, scanLists: [1, 2], favorites: true });
  return { img, sys, idx, tg: img.getTalkgroup(idx) };
}

const MOTOROLA = 3;
const EDACS = 4;
const LTR = 6;

const apply = (col: (typeof TG_CELLS)[number], text: string, type = MOTOROLA) => {
  const r = applyTgCell(scene().tg, col, text, type);
  if (!r.ok) throw new Error(r.error);
  return r.tg;
};
const why = (col: (typeof TG_CELLS)[number], text: string, type = MOTOROLA) => {
  const r = applyTgCell(scene().tg, col, text, type);
  return r.ok ? null : r.error;
};

describe("talkgroup cells", () => {
  it("names the cells that can be edited in place", () => {
    expect(TG_CELLS).toEqual(["id", "tag", "ty", "d", "fl", "l", "al"]);
    expect(isTgCell("id")).toBe(true);
    expect(isTgCell("hits")).toBe(false);
  });

  it("shows what each cell holds when editing starts", () => {
    const { tg } = scene();
    expect(TG_CELLS.map((c) => tgCellText(c, tg))).toEqual(["1234", "DISPATCH", "Talkgroup", "2", "", "01 02 Fav", ""]);
    expect(tgCellText("d", { ...tg, delayEnabled: false })).toBe("off");
    expect(tgCellText("id", { ...tg, wildcard: true })).toBe("Wildcard");
    expect(tgCellText("ty", { ...tg, objectType: TG_OBJECT_PRIVATE })).toBe("Private");
    expect(tgCellText("d", { ...tg, delayEnabled: true, delayTenths: 25 })).toBe("2.5");
  });

  it("clears the cells that can be empty, and none of the others", () => {
    expect(["id", "ty"].map((c) => tgClearedText(c as never))).toEqual([null, null]);
    expect(["tag", "l", "fl", "al"].map((c) => tgClearedText(c as never))).toEqual(["", "", "", ""]);
    expect(tgClearedText("d")).toBe("off");
  });

  describe("ID", () => {
    it("reads a decimal ID, a hex ID and Wildcard", () => {
      expect(apply("id", "4321").talkgroupId).toBe(4321);
      expect(apply("id", "0x10F").talkgroupId).toBe(0x10f);
      const w = apply("id", "wildcard");
      expect(w.wildcard).toBe(true);
    });

    it("takes a wildcard back to an ordinary talkgroup when an ID is typed", () => {
      const first = apply("id", "Wildcard");
      const back = applyTgCell(first, "id", "77", MOTOROLA);
      expect(back.ok && [back.tg.wildcard, back.tg.talkgroupId]).toEqual([false, 77]);
    });

    it("reads an EDACS agency-fleet-subfleet ID and an LTR area-home-user ID by the system's type", () => {
      expect(apply("id", "12-034", EDACS).talkgroupId).toBe((12 << 7) | (3 << 3) | 4);
      expect(why("id", "12-345", EDACS)).toMatch(/out of range/);
      expect(apply("id", "1-02-003", LTR).talkgroupId).toBe((1 << 13) | (2 << 8) | 3);
      // the same text on a Motorola system is not an ID
      expect(why("id", "1-02-003", MOTOROLA)).toMatch(/not an ID/);
    });

    it("refuses what is not an ID, with a reason", () => {
      expect(why("id", "70000")).toMatch(/65535/);
      expect(why("id", "abc")).toMatch(/not an ID/);
      expect(why("id", "")).toMatch(/not an ID/);
    });
  });

  describe("name", () => {
    it("takes up to 16 characters and drops trailing spaces", () => {
      expect(apply("tag", "NEW NAME  ").tag).toBe("NEW NAME");
      expect(apply("tag", "").tag).toBe("");
      expect(why("tag", "A".repeat(17))).toMatch(/16 characters/);
    });
  });

  describe("type", () => {
    it("reads the CSV import's spellings", () => {
      expect(apply("ty", "Private").objectType).toBe(TG_OBJECT_PRIVATE);
      for (const t of ["Talkgroup", "group", "TG"]) expect(apply("ty", t).objectType, t).toBe(TG_OBJECT_TALKGROUP);
      expect(why("ty", "unit")).toMatch(/Talkgroup or Private/);
    });
  });

  describe("delay", () => {
    it("turns delay on with a time, and off with off or nothing", () => {
      const on = apply("d", "2.5");
      expect([on.delayEnabled, on.delayTenths]).toEqual([true, 25]);
      for (const t of ["off", "none", "-", ""]) expect(apply("d", t).delayEnabled, t).toBe(false);
      expect(apply("d", "5 s").delayTenths).toBe(50);
    });

    it("refuses a time the scanner does not have", () => {
      expect(why("d", "0.3")).toMatch(/0.5 to 25/);
      expect(why("d", "26")).toMatch(/0.5 to 25/);
      expect(why("d", "soon")).toMatch(/not a delay time/);
    });
  });

  describe("flags", () => {
    it("lists the flags that are on, with the words the cell uses", () => {
      const { tg } = scene();
      expect(tgFlagList({ ...tg, priority: true, lockout: true, audioBoost: true }).map((f) => f.word)).toEqual(["Pri", "L/O", "Boost"]);
      expect(tgFlagsText({ ...tg, priority: true })).toBe("Pri");
      expect(tgFlagsText(tg)).toBe("");
    });

    it("sets the flags from plain text and changes them with a sign", () => {
      const a = apply("fl", "Pri boost");
      expect([a.priority, a.lockout, a.audioBoost]).toEqual([true, false, true]);
      const { tg } = scene();
      const on = { ...tg, priority: true, audioBoost: true };
      const r = parseTgFlags("-pri +l/o", on);
      expect(r.ok && r.flags).toEqual({ priority: false, lockout: true, audioBoost: true });
      expect(apply("fl", "").priority).toBe(false);
    });

    it("refuses a word that is not a flag, naming the ones a talkgroup has", () => {
      expect(why("fl", "pri att")).toBe('"att" is not a flag. Use Pri, L/O or Boost.');
    });
  });

  describe("scan lists", () => {
    it("sets them from text, as the channels table does", () => {
      const a = apply("l", "3-5 fav sky");
      expect([a.scanLists, a.favorites, a.skywarn]).toEqual([[3, 4, 5], true, true]);
      const b = apply("l", "+7 -1");
      expect([b.scanLists, b.favorites]).toEqual([[2, 7], true]);
      expect(apply("l", "none").scanLists).toEqual([]);
      expect(why("l", "21")).toMatch(/1 to 20/);
    });
  });

  describe("alert", () => {
    it("sets alarm, LED and backlight from text, and puts back what is not named", () => {
      const a = apply("al", "Chirp, LED Red, latch, BL On");
      expect([a.alarm, a.ledColor, a.ledLatch, a.ledFlash, a.backlight]).toEqual([1, 1, true, false, 1]);
      const cleared = applyTgCell(a, "al", "", MOTOROLA);
      expect(cleared.ok && [cleared.tg.alarm, cleared.tg.ledColor, cleared.tg.ledLatch, cleared.tg.backlight]).toEqual([0, 0, false, 0]);
      expect(why("al", "loud")).toMatch(/not an alert setting/);
    });
  });

  describe("suggestions", () => {
    it("offers the two types and the delay times, and nothing for free text", () => {
      expect(tgSuggestions("ty").map((s) => s.value)).toEqual(["Talkgroup", "Private"]);
      expect(tgSuggestions("d")[0]!.value).toBe("off");
      expect(tgSuggestions("tag")).toEqual([]);
      expect(matching(tgSuggestions("ty"), "pri").map((s) => s.value)).toEqual(["Private"]);
    });

    it("offers only what the cell then accepts", () => {
      for (const col of ["ty", "d"] as const) for (const s of tgSuggestions(col)) expect(why(col, s.value), `${col}: ${s.value}`).toBeNull();
    });
  });

  describe("against the image", () => {
    it("writes the edited talkgroup through the codec and reads it back", () => {
      const { img, idx, tg } = scene();
      const r = applyTgCell(tg, "tag", "ALTERED", MOTOROLA);
      if (!r.ok) throw new Error(r.error);
      img.setTalkgroup(idx, r.tg);
      expect(img.getTalkgroup(idx).tag).toBe("ALTERED");
      expect(img.getTalkgroup(idx).talkgroupId).toBe(1234);
    });

    it("leaves the bytes it does not own alone", () => {
      const { img, idx, tg } = scene();
      const before = img.rawRecord(idx);
      const r = applyTgCell(tg, "tag", tg.tag, MOTOROLA);
      if (!r.ok) throw new Error(r.error);
      expect(encodeTalkgroup(r.tg, img.toBytes(), idx)).toEqual(img.toBytes());
      expect(img.rawRecord(idx)).toEqual(before);
    });

    it("reports a text the cell reads but the codec refuses", () => {
      const { tg } = scene();
      expect(checkTgCell(tg, "tag", "plain", MOTOROLA)).toBeNull();
      const { img, idx } = scene();
      const r = applyTgCell(tg, "tag", "NA\u00efVE", MOTOROLA);
      expect(r.ok).toBe(true);
      if (r.ok) expect(() => encodeTalkgroup(r.tg, img.toBytes(), idx)).toThrow(/ASCII/);
    });
  });
});
