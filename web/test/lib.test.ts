// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { CHECKSUM_FAULT, generalChecksumOk, setFleetBlock, systemEnables, tableForType, p25OffsetsPreset, rebanded800Preset } from "@openpsr/core/psr500";
import { DELAY_TENTHS, edacsAfs, formatMHz, ltrParts, parseIntIn, parseMHz } from "../src/radios/psr500/lib/format";
import { exportNote, findProblems, saveNote } from "../src/radios/psr500/lib/problems";
import { draftFor } from "../src/shell/lib/numbers";
import { ImageStore } from "../src/shell/lib/store";
import { Validity } from "../src/shell/lib/validity";
import { alignAll, alignLine, detectAlign, matchingAligns } from "../src/radios/psr500/lib/welcome";
import { SAME_ALERTS, SAME_EVENTS, alertOptions, eventOptions, sameAlertName } from "../src/radios/psr500/lib/sameCodes";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

describe("ImageStore", () => {
  it("starts empty and loads an image clean", () => {
    const s = new ImageStore();
    expect(s.loaded).toBe(false);
    s.load(blank(), "x");
    expect(s.loaded && !s.dirty && !s.canUndo && !s.canRedo).toBe(true);
  });

  it("rejects an unrecognized image without disturbing the current one", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    expect(() => s.load(new Uint8Array(10), "bad")).toThrow();
    expect(s.label).toBe("a");
  });

  it("applies an edit, marks dirty, and undoes/redoes it", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    expect(s.edit("Contrast", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: 20 }))).toBeNull();
    expect(s.image!.getGeneral().displayContrast).toBe(20);
    expect(s.dirty && s.canUndo && !s.canRedo).toBe(true);
    expect(s.undoLabel).toBe("Contrast");
    s.undo();
    expect(s.image!.getGeneral().displayContrast).toBe(0);
    expect(s.dirty).toBe(false);
    expect(s.redoLabel).toBe("Contrast");
    s.redo();
    expect(s.image!.getGeneral().displayContrast).toBe(20);
  });

  it("keeps the image and returns the message when the codec refuses an edit", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    const v = s.version;
    const err = s.edit("Contrast", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: 99 }));
    expect(err).toMatch(/displayContrast/);
    expect(s.version).toBe(v);
    expect(s.dirty).toBe(false);
  });

  it("does nothing for an edit that changes nothing", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    expect(s.edit("noop", () => {})).toBeNull();
    expect(s.canUndo).toBe(false);
  });

  it("merges rapid edits with the same key into one undo step", () => {
    let t = 0;
    const s = new ImageStore(200, 1000, () => t);
    s.load(blank(), "a");
    const set = (c: number) => s.edit("Contrast", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: c }), { merge: "c" });
    set(5);
    t = 300;
    set(6);
    t = 600;
    set(7);
    s.undo();
    expect(s.image!.getGeneral().displayContrast).toBe(0); // one step back, not three
    s.redo();
    t = 5000;
    set(8); // too late to merge
    s.undo();
    expect(s.image!.getGeneral().displayContrast).toBe(7);
  });

  it("discards redo history after a new edit and caps history", () => {
    const s = new ImageStore(3);
    s.load(blank(), "a");
    for (const c of [1, 2, 3, 4]) s.edit("c", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: c }));
    let n = 0;
    while (s.canUndo) {
      s.undo();
      n++;
    }
    expect(n).toBe(2); // history held 3 snapshots
    s.redo();
    s.edit("c", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: 9 }));
    expect(s.canRedo).toBe(false);
  });

  it("markSaved clears dirty without touching history", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    s.edit("c", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: 3 }));
    s.markSaved();
    expect(s.dirty).toBe(false);
    expect(s.canUndo).toBe(true);
    s.undo();
    expect(s.dirty).toBe(true);
  });

  it("keeps a restored copy with unsaved changes dirty until it is saved", () => {
    const s = new ImageStore();
    s.load(blank(), "a", { unsaved: true });
    expect(s.dirty).toBe(true);
    expect(s.canUndo).toBe(false);
    s.edit("c", (i) => i.setGeneral({ ...i.getGeneral(), displayContrast: 3 }));
    s.undo(); // back to the restored bytes, which are still in no file
    expect(s.dirty).toBe(true);
    s.markSaved();
    expect(s.dirty).toBe(false);
    s.load(blank(), "b"); // a later load starts clean again
    expect(s.dirty).toBe(false);
  });

  it("notifies subscribers and keeps the general checksum valid", () => {
    const s = new ImageStore();
    let calls = 0;
    const off = s.subscribe(() => calls++);
    s.load(blank(), "a");
    s.edit("c", (i) => i.setGeneral({ ...i.getGeneral(), keyBeeps: true }));
    off();
    s.edit("c", (i) => i.setGeneral({ ...i.getGeneral(), keyRepeat: true }));
    expect(calls).toBe(2);
    expect(generalChecksumOk(s.bytes!)).toBe(true);
  });
});

describe("form validity", () => {
  it("is not ok while any field holds an unusable entry, and tells listeners only of changes", () => {
    const form = new Validity();
    let told = 0;
    const off = form.subscribe(() => told++);
    const [a, b] = [{}, {}];
    form.mark(a, false);
    expect([form.ok, told]).toEqual([true, 0]);
    form.mark(a, true);
    form.mark(a, true);
    form.mark(b, true);
    form.mark(a, false);
    expect([form.ok, told]).toEqual([false, 3]);
    form.mark(b, false);
    expect([form.ok, told]).toEqual([true, 4]);
    off();
    form.mark(a, true);
    expect(told).toBe(4);
  });
});

describe("format", () => {
  it("formats and parses MHz on the 625 Hz grid", () => {
    expect(formatMHz(146_520_000)).toBe("146.520");
    expect(formatMHz(851_012_500)).toBe("851.0125");
    expect(parseMHz("146.52")).toEqual({ ok: true, value: 146_520_000 });
    expect(parseMHz("146,5225")).toEqual({ ok: true, value: 146_522_500 });
    expect(parseMHz("146.5201").ok).toBe(false);
    expect(parseMHz("abc").ok).toBe(false);
  });
  it("leaves a box as typed while its text still reads as the value", () => {
    const show = (hz: number) => formatMHz(hz);
    const read = (text: string) => {
      const p = parseMHz(text);
      return p.ok ? p.value : undefined;
    };
    // every prefix of a frequency that parses stays as it was typed
    for (const typed of ["1", "14", "147", "147.", "147.3", "147.30"]) {
      expect(draftFor(typed, read(typed)!, show, read)).toBe(typed);
    }
    // a value that changed from elsewhere (undo, a preset) replaces the text
    expect(draftFor("147.3", 146_520_000, show, read)).toBe("146.520");
    expect(draftFor("147.30001", 147_300_000, show, read)).toBe("147.300");
    expect(draftFor("old", "new", (v) => v)).toBe("new");
  });
  it("parses bounded integers", () => {
    expect(parseIntIn("5", 1, 10)).toEqual({ ok: true, value: 5 });
    expect(parseIntIn("11", 1, 10).ok).toBe(false);
    expect(parseIntIn("1.5", 1, 10).ok).toBe(false);
  });
  it("shows EDACS AFS and LTR parts of a raw ID", () => {
    expect(edacsAfs(1234)).toBe("09-102");
    // LTR Native display for raw IDs: area bits 13-15, home bits 8-12, user low 8 bits
    expect(ltrParts(1234)).toBe("0-04-210");
    for (const [raw, shown] of [[0x2000, "1-00-000"], [0x0001, "0-00-001"], [0x00ff, "0-00-255"], [0x0100, "0-01-000"], [0x1000, "0-16-000"], [0x4000, "2-00-000"], [0x8000, "4-00-000"], [0x3fff, "1-31-255"], [0xffff, "7-31-255"]] as const) {
      expect(ltrParts(raw)).toBe(shown);
    }
    expect(DELAY_TENTHS[0]).toBe(5);
    expect(DELAY_TENTHS.at(-1)).toBe(250);
  });
});

describe("findProblems", () => {
  it("flags a bad image and a bad checksum", () => {
    expect(findProblems(new Uint8Array(10))[0]?.severity).toBe("error");
    const stale = blank();
    stale[0x6fb] = 0;
    expect(findProblems(stale)).toContainEqual({ severity: "error", area: "general", message: CHECKSUM_FAULT });
    expect(findProblems(blank()).some((x) => x.message === CHECKSUM_FAULT)).toBe(false);
  });
});

describe("adding and deleting objects through the store", () => {
  it("adds a channel, then undo and redo restore the exact bytes", async () => {
    const { defaultConventional } = await import("@openpsr/core/psr500");
    const s = new ImageStore();
    s.load(blank(), "a");
    const before = Uint8Array.from(s.bytes!);
    let made = -1;
    const err = s.edit("Add channel", (i) => void (made = i.addConventional({ ...defaultConventional(), tag: "NEW", frequencyHz: 146_520_000 })));
    expect(err).toBeNull();
    expect(made).toBe(0);
    expect(s.image!.conventionalObjects().map(([n, r]) => [n, r.tag])).toEqual([[0, "NEW"]]);
    s.undo();
    expect(s.bytes).toEqual(before);
    s.redo();
    expect(s.image!.conventionalObjects()).toHaveLength(1);
    expect(s.edit("Delete", (i) => i.deleteConventional(0))).toBeNull();
    expect(s.image!.conventionalObjects()).toHaveLength(0);
  });

  it("reports the codec's refusal instead of changing anything", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    expect(s.edit("Delete", (i) => i.deleteConventional(3))).toMatch(/not a conventional/);
    expect(s.dirty).toBe(false);
  });
});

describe("search objects, sweepers and lockouts through the store", () => {
  it("adds, edits, undoes and deletes a search object and a sweeper", async () => {
    const { defaultLimitSearch, defaultSweeper } = await import("@openpsr/core/psr500");
    const s = new ImageStore();
    s.load(blank(), "a");
    const before = Uint8Array.from(s.bytes!);
    let a = -1;
    let b = -1;
    expect(s.edit("Add search", (i) => void (a = i.addSearchObject({ ...defaultLimitSearch(), tag: "AIR", lowHz: 118_000_000, highHz: 137_000_000 })))).toBeNull();
    expect(s.edit("Add sweeper", (i) => void (b = i.addSweeper(defaultSweeper())))).toBeNull();
    expect([a, b]).toEqual([0, 2]);
    expect(s.image!.getSearchObject(a)).toMatchObject({ type: "limit", tag: "AIR", lowHz: 118_000_000 });
    expect(s.edit("Edit", (i) => i.setSweeper(b, { ...i.getSweeper(b), special: true }))).toBeNull();
    expect(s.image!.getSweeper(b).special).toBe(true);
    s.undo();
    s.undo();
    s.undo();
    expect(s.bytes).toEqual(before);
    s.redo();
    expect(s.edit("Delete", (i) => i.deleteSearchObject(a))).toBeNull();
    expect(s.image!.searchObjects()).toEqual([]);
  });

  it("keeps the lockout list sorted, refuses off-grid values and keeps the checksum valid", () => {
    const s = new ImageStore();
    s.load(blank(), "a");
    expect(s.edit("Lock out", (i) => i.setLockouts([162_550_000, 148_000_000]))).toBeNull();
    expect(s.image!.getLockouts()).toEqual([148_000_000, 162_550_000]);
    expect(generalChecksumOk(s.bytes!)).toBe(true);
    expect(s.edit("Lock out", (i) => i.setLockouts([148_000_001]))).toMatch(/multiple/);
    expect(s.edit("Lock out", (i) => i.setLockouts([148_000_000, 148_000_000]))).toMatch(/twice/);
    expect(s.image!.getLockouts()).toEqual([148_000_000, 162_550_000]);
  });
});

describe("findProblems for search objects and sweepers", () => {
  it("flags an empty range and groups turned off, and reads a normal image cleanly", async () => {
    const { defaultLimitSearch, defaultServiceSearch, defaultSweeper } = await import("@openpsr/core/psr500");
    const s = new ImageStore();
    s.load(blank(), "a");
    s.edit("add", (i) => {
      i.addSearchObject({ ...defaultLimitSearch(), tag: "BACKWARD", lowHz: 200_000_000, highHz: 100_000_000 });
      i.addSearchObject({ ...defaultServiceSearch(), tag: "NONE", enabled: [] });
      i.addSweeper({ ...defaultSweeper(), tag: "EMPTY", allBands: [] });
      i.addSearchObject({ ...defaultLimitSearch(), tag: "FINE" });
    });
    const p = findProblems(s.bytes!);
    const msgs = (area: string) => p.filter((x) => x.area === area).map((x) => x.message);
    expect(msgs("search")).toHaveLength(2);
    expect(msgs("search").join(" ")).toMatch(/BACKWARD/);
    expect(msgs("search").join(" ")).toMatch(/NONE/);
    expect(msgs("search").join(" ")).not.toMatch(/FINE/);
    expect(msgs("sweepers")[0]).toMatch(/EMPTY/);
  });
});

describe("what is said after a save or an export", () => {
  it("names odd values that were exported", () => {
    const fine = { delayEnabled: true, delayTenths: 20, backlight: 0 };
    const odd = { ...fine, delayTenths: 13 };
    expect(exportNote([fine, fine])).toBe("");
    expect(exportNote([fine, odd])).toBe(" 1 holds a value that is not a known setting, which a CSV import may refuse. See the Problems tab.");
    expect(exportNote([odd, { ...fine, backlight: 3 }])).toMatch(/^ 2 hold values that are not known settings/);
  });

  it("says when the saved image cannot be written to a scanner", () => {
    expect(saveNote(blank())).toBe("");
    const stale = blank();
    stale[0x6fb] = 0;
    expect(saveNote(stale)).toBe("Saved, but this image cannot be written to a scanner until the error on the Problems tab is fixed.");
  });
});

describe("write-to-radio helpers", () => {
  it("blocks an image the checks do not recognize and lets a normal one through", async () => {
    const { writeBlockers } = await import("../src/shell/lib/write");
    expect(writeBlockers(new Uint8Array(10))[0]).toMatch(/Image check/);
    const bad = blank();
    bad[0] = 0;
    expect(writeBlockers(bad).join(" ")).toMatch(/signature/);
    const stale = blank();
    stale[0x6fb] = 0;
    expect(writeBlockers(stale)).toEqual([CHECKSUM_FAULT]);
    expect(writeBlockers(blank())).toEqual([]);
  });

  it("aborts when the browser copy of the backup cannot be kept, and still writes when only the file download fails", async () => {
    const { persistBackup } = await import("../src/shell/lib/write");
    const log: string[] = [];
    const sinks = (save: () => Promise<void>, download: () => void) => ({ save, download, log: (t: string) => void log.push(t) });
    await expect(persistBackup(blank(), sinks(() => Promise.reject(new Error("quota")), () => {}))).rejects.toThrow(/nothing was written/);
    await expect(persistBackup(blank(), sinks(() => Promise.resolve(), () => { throw new Error("blocked"); }))).resolves.toBeUndefined();
    expect(log.some((l) => /Could not download/.test(l))).toBe(true);
  });
});

describe("LED color presets", () => {
  it("shows the real color of each preset and only names the factory ones", async () => {
    const { ledOptions, presetsAreDefault, rgbCss } = await import("../src/radios/psr500/lib/led");
    const { LED_PRESET_DEFAULTS } = await import("@openpsr/core/psr500");
    const factory = LED_PRESET_DEFAULTS.map((p) => [...p]);
    expect(presetsAreDefault(factory)).toBe(true);
    expect(ledOptions(factory).map((o) => o.label)).toEqual(["0 Off", "1 Red", "2 Yellow", "3 Green", "4 Aqua", "5 Blue", "6 Magenta", "7 White"]);
    expect(ledOptions(factory)[1]!.color).toBe("#ff0000");
    const custom = factory.map((p, i) => (i === 3 ? [10, 20, 30] : p));
    expect(presetsAreDefault(custom)).toBe(false);
    expect(ledOptions(custom)[3]).toEqual({ value: 3, label: "3 Preset (custom)", color: "#0a141e", custom: true });
    expect(ledOptions(custom).map((o) => o.custom)).toEqual([false, false, false, true, false, false, false, false]);
    expect(rgbCss([1, 2, 3])).toBe("#010203");
  });

  it("resetting the presets through the store restores the factory colors, keeps the checksum valid and undoes", async () => {
    const { LED_PRESET_DEFAULTS } = await import("@openpsr/core/psr500");
    const s = new ImageStore();
    s.load(blank(), "a");
    const factory = LED_PRESET_DEFAULTS.map((p) => [...p]);
    expect(s.edit("custom", (i) => i.setGeneral({ ...i.getGeneral(), ledPresets: factory.map((p, k) => (k === 2 ? [1, 2, 3] : p)) }))).toBeNull();
    expect(s.image!.getGeneral().ledPresets[2]).toEqual([1, 2, 3]);
    expect(s.edit("reset", (i) => i.setGeneral({ ...i.getGeneral(), ledPresets: factory }))).toBeNull();
    expect(s.image!.getGeneral().ledPresets).toEqual(factory);
    expect(generalChecksumOk(s.bytes!)).toBe(true);
    s.undo();
    expect(s.image!.getGeneral().ledPresets[2]).toEqual([1, 2, 3]);
  });
});

describe("background-tab transfer timer", () => {
  /** A worker that answers on a normal timer, standing in for a real one in this node environment. */
  const fakeWorker = () => {
    const w = {
      onmessage: null as null | ((e: { data: unknown }) => void),
      onerror: null as null | ((e: unknown) => void),
      terminated: false,
      sent: [] as unknown[],
      postMessage(d: unknown) {
        w.sent.push(d);
        const [id, ms] = d as [number, number];
        setTimeout(() => w.onmessage?.({ data: id }), ms);
      },
      terminate() {
        w.terminated = true;
      },
    };
    return w;
  };

  it("runs sleeps through the worker and stops it afterward", async () => {
    const { createTransferTimer } = await import("../src/shell/lib/transfer");
    const w = fakeWorker();
    const t = createTransferTimer(() => w);
    expect(t.inWorker).toBe(true);
    await Promise.all([t.sleep(5), t.sleep(1)]);
    expect(w.sent).toEqual([[1, 5], [2, 1]]);
    t.dispose();
    expect(w.terminated).toBe(true);
  });

  it("falls back to a plain timer when no worker can be made, or when the worker fails", async () => {
    const { createTransferTimer } = await import("../src/shell/lib/transfer");
    const none = createTransferTimer();
    expect(none.inWorker).toBe(false);
    await none.sleep(1);
    const throwing = createTransferTimer(() => {
      throw new Error("blocked");
    });
    expect(throwing.inWorker).toBe(false);
    const w = fakeWorker();
    w.postMessage = () => {}; // never answers
    const t = createTransferTimer(() => w);
    const waiting = t.sleep(10_000);
    w.onerror?.(new Error("worker blocked"));
    await waiting; // released by the error handler
    await t.sleep(1); // and later sleeps use the plain timer
  });

  it("holds a lock for the length of the transfer and never leaves one behind", async () => {
    const { beginTransfer } = await import("../src/shell/lib/transfer");
    const held: string[] = [];
    let released = 0;
    const locks = {
      request: (name: string, cb: () => Promise<void>) => {
        held.push(name);
        return cb().then(() => void released++);
      },
    };
    const a = beginTransfer({ makeWorker: fakeWorker, locks });
    await a.sleep(1);
    expect(held).toEqual(["openpsr-transfer"]);
    expect(released).toBe(0);
    a.end();
    await new Promise((r) => setTimeout(r, 5));
    expect(released).toBe(1);
    // ending before the lock was granted must still release it
    const b = beginTransfer({ makeWorker: fakeWorker, locks: { request: (n, cb) => new Promise((r) => setTimeout(() => r(cb().then(() => void released++)), 5)) } });
    b.end();
    await new Promise((r) => setTimeout(r, 20));
    expect(released).toBe(2);
    expect(() => beginTransfer({ locks: null }).end()).not.toThrow();
  });
});

describe("welcome text alignment", () => {
  // The factory text, as the scanner stores it (trailing spaces trimmed by the codec).
  const factory = [" - Welcome To -", "Object Oriented", "Digital Trunking", "   RadioShack"];

  it("pads with the spare space split with the extra one on the right", () => {
    expect(alignLine("RadioShack", "center")).toBe("   RadioShack");
    expect(alignLine("- Welcome To -", "center")).toBe(" - Welcome To -");
    expect(alignLine("Object Oriented", "center")).toBe("Object Oriented");
    expect(alignLine("Hi", "left")).toBe("Hi");
    expect(alignLine("Hi", "right")).toBe(" ".repeat(14) + "Hi");
    expect(alignLine("Digital Trunking", "right")).toBe("Digital Trunking");
    expect(alignLine("", "center")).toBe("");
  });

  it("re-aligning ignores the old padding", () => {
    expect(alignAll(factory, "left")).toEqual(["- Welcome To -", "Object Oriented", "Digital Trunking", "RadioShack"]);
    expect(alignAll(factory, "right")).toEqual([" ".repeat(2) + "- Welcome To -", " Object Oriented", "Digital Trunking", " ".repeat(6) + "RadioShack"]);
    expect(alignAll(alignAll(factory, "right"), "center")).toEqual(factory);
  });

  it("reads the alignment back from the padding", () => {
    expect(detectAlign(factory, "left")).toBe("center");
    expect(detectAlign(alignAll(factory, "left"), "center")).toBe("left");
    expect(detectAlign(alignAll(factory, "right"), "center")).toBe("right");
  });

  it("uses the preference when the text fits several, and says custom when padded by hand", () => {
    expect(detectAlign(["", "", "", ""], "right")).toBe("right");
    expect(detectAlign(["Digital Trunking", "", "", ""], "left")).toBe("left");
    expect(matchingAligns(["Digital Trunking", "", "", ""])).toEqual(["left", "center", "right"]);
    expect(detectAlign(["  odd", "Hi", "", ""], "center")).toBe("custom");
  });

  it("round-trips through the codec and survives a write of the same text", () => {
    const store = new ImageStore();
    store.load(blank(), "test");
    const lines = alignAll(["Hello", "World", "", "x"], "right");
    store.edit("welcome", (i) => i.setGeneral({ ...i.getGeneral(), welcome: lines }));
    expect(store.image!.getGeneral().welcome).toEqual(lines);
    expect(detectAlign(store.image!.getGeneral().welcome, "left")).toBe("right");
    expect(generalChecksumOk(store.bytes!)).toBe(true);
  });
});

describe("trunking system type rules", () => {
  it("enables the observed controls for each system type", () => {
    const e = (t: number) => systemEnables(t);
    expect(e(0)).toMatchObject({ multiSite: true, tables: [true, true, true], fleet: true, autoHr: false });
    expect(e(1)).toMatchObject({ multiSite: true, tables: [false, false, true], fleet: true });
    expect(e(2)).toMatchObject({ multiSite: true, tables: [true, false, true], fleet: false });
    expect(e(3)).toMatchObject({ multiSite: true, tables: [false, false, false], fleet: false });
    for (const t of [4, 5]) expect(e(t)).toMatchObject({ multiSite: false, tables: [false, false, false], fleet: false, autoHr: false });
    expect(e(5).narrowInvert).toBe(true);
    for (const t of [0, 1, 2, 3, 4, 6]) expect(e(t).narrowInvert).toBe(false);
    expect(e(6)).toMatchObject({ multiSite: false, fleet: false, autoHr: true });
  });

  it("moves the table choice only where the new type restricts it", () => {
    expect(tableForType(1, 0)).toBe(2); // VHF/UHF is always Custom
    expect(tableForType(1, 1)).toBe(2);
    expect(tableForType(2, 1)).toBe(0); // P25 Manual has no Splinter
    expect(tableForType(2, 2)).toBe(2);
    expect(tableForType(0, 1)).toBe(1);
    expect(tableForType(3, 2)).toBe(0); // P25 Auto: the Custom bit is cleared
    // EDACS and LTR have no table choice: leave it alone
    for (const t of [4, 5, 6]) expect(tableForType(t, 2)).toBe(2);
  });
});

describe("custom fleet map blocks", () => {
  const zero = () => Array<number>(8).fill(0);
  it("S11 and below change only their own block", () => {
    expect(setFleetBlock(zero(), 3, 11)).toEqual([0, 0, 0, 11, 0, 0, 0, 0]);
    expect(setFleetBlock(zero(), 5, 10)).toEqual([0, 0, 0, 0, 0, 10, 0, 0]);
    expect(setFleetBlock([14, 14, 14, 14, 14, 14, 14, 14], 0, 0)).toEqual([0, 14, 14, 14, 14, 14, 14, 14]);
  });
  it("S12 sets an aligned pair, S13 an aligned group of four, S14 all eight", () => {
    for (const i of [0, 1]) expect(setFleetBlock(zero(), i, 12)).toEqual([12, 12, 0, 0, 0, 0, 0, 0]);
    for (const i of [2, 3]) expect(setFleetBlock(zero(), i, 12)).toEqual([0, 0, 12, 12, 0, 0, 0, 0]);
    expect(setFleetBlock(zero(), 2, 13)).toEqual([13, 13, 13, 13, 0, 0, 0, 0]);
    expect(setFleetBlock(zero(), 6, 13)).toEqual([0, 0, 0, 0, 13, 13, 13, 13]);
    for (const i of [0, 4, 7]) expect(setFleetBlock(zero(), i, 14)).toEqual(Array(8).fill(14));
  });
  it("replays the observed sequence and leaves cut groups alone", () => {
    let m = setFleetBlock(zero(), 0, 13); // B0=S13
    expect(m).toEqual([13, 13, 13, 13, 0, 0, 0, 0]);
    m = setFleetBlock(m, 6, 12); // B6=S12
    expect(m).toEqual([13, 13, 13, 13, 0, 0, 12, 12]);
    m = setFleetBlock(m, 1, 12); // B1=S12 cuts the S13 group; B2, B3 stay 13
    expect(m).toEqual([12, 12, 13, 13, 0, 0, 12, 12]);
    m = setFleetBlock(m, 3, 5); // B3=S05
    expect(m).toEqual([12, 12, 13, 5, 0, 0, 12, 12]);
  });
  it("does not change its input", () => {
    const a = zero();
    setFleetBlock(a, 0, 14);
    expect(a).toEqual(zero());
  });
});

describe("SAME entry choices", () => {
  it("lists the 54 event codes once each, All Messages first", () => {
    expect(SAME_EVENTS).toHaveLength(54);
    expect(SAME_EVENTS[0]).toEqual(["***", "All Messages"]);
    expect(new Set(SAME_EVENTS.map(([c]) => c)).size).toBe(54);
    expect(SAME_EVENTS.every(([c]) => c.length === 3)).toBe(true);
  });
  it("keeps a stored event code outside the known list", () => {
    expect(eventOptions("FFW").some((o) => o.value === "FFW")).toBe(true);
    expect(eventOptions("FFW")).toHaveLength(54);
    const odd = eventOptions("ZZZ");
    expect(odd).toHaveLength(55);
    expect(odd[54]!.value).toBe("ZZZ");
  });
  it("offers alert types None to Siren 4 and keeps anything beyond", () => {
    expect(SAME_ALERTS.map((_, i) => sameAlertName(i))).toEqual(["None", "Default", "Siren 1", "Siren 2", "Siren 3", "Siren 4"]);
    expect(alertOptions(5)).toHaveLength(6);
    expect(alertOptions(7).at(-1)!.value).toBe(7);
    expect(sameAlertName(7)).toBe("#7");
  });
});

describe("custom frequency table presets", () => {
  it("P25 offsets covers every channel in sixteen 4096 blocks", () => {
    const rows = p25OffsetsPreset();
    expect(rows).toHaveLength(16);
    expect(rows[0]).toEqual({ chLo: 0, chHi: 4095, stepHz: 0, offset: 0, baseHz: 0 });
    expect(rows[15]).toEqual({ chLo: 61440, chHi: 65535, stepHz: 0, offset: 61440, baseHz: 0 });
    for (let i = 1; i < 16; i++) expect(rows[i]!.chLo).toBe(rows[i - 1]!.chHi + 1);
  });
  it("800 rebanded fills six rows and zeroes the rest, on whole 625 Hz steps", () => {
    const rows = rebanded800Preset();
    expect(rows).toHaveLength(16);
    expect(rows.slice(6).every((r) => r.chLo === 0 && r.chHi === 0 && r.stepHz === 0 && r.baseHz === 0)).toBe(true);
    expect(rows[1]).toEqual({ chLo: 0, chHi: 719, stepHz: 25000, offset: 0, baseHz: 851_012_500 });
    for (const r of rows) {
      expect(r.baseHz % 625).toBe(0);
      expect(r.stepHz % 625).toBe(0);
    }
  });
});
