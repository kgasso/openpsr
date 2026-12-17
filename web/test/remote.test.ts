// SPDX-License-Identifier: GPL-3.0-or-later
import { type SerialLink, concat, toHex } from "@openpsr/core";
import { KEY_CODES, frame } from "@openpsr/core/psr500";
import { describe, expect, it } from "vitest";
import { GLYPHS, LCD_UNKNOWN, glyphFor, lcdDots, textBytes } from "../src/radios/psr500/lib/lcdFont";
import { MODE_WAIT_MS, QUEUE_LIMIT, type RemoteSnapshot, RemoteSession } from "../src/radios/psr500/lib/remoteSession";

/** A scanner that answers status and screen requests and notes the keys it gets. */
class Fake implements SerialLink {
  keys: number[] = [];
  silent = false;
  broken = false;
  closed = false;
  funcLit = false;
  ignoreKeys = false;
  /** whether the TUNE key takes the scanner to Tune */
  tuneWorks = true;
  onKey: (code: number) => void = () => {};
  mode = 1; // scanning
  text: Uint8Array = textBytes([]);
  private tx: Uint8Array = new Uint8Array();

  async write(data: Uint8Array): Promise<void> {
    if (this.broken) throw new Error("device lost");
    if (data.length === 5 && data[1] === 0x4b) {
      this.keys.push(data[2]!);
      if (!this.ignoreKeys) this.funcLit = data[2] === KEY_CODES.FUNC ? !this.funcLit : false;
      if (data[2] === KEY_CODES.TUNE && this.tuneWorks) this.mode = 0;
      this.onKey(data[2]!);
      return;
    }
    if (this.silent) return;
    if (toHex(data) === toHex(frame(0x41))) {
      const status = new Uint8Array(16);
      status.set([this.mode, 0x20], 0); // desktop
      status.set([0, 0, 15], 8); // blue LED
      this.tx = concat(this.tx, frame(0x41, status));
    } else if (toHex(data) === toHex(frame(0x4c))) {
      const screen = new Uint8Array(66);
      screen.set(this.text);
      screen[65] = this.funcLit ? 0x41 : 0x40;
      this.tx = concat(this.tx, frame(0x4c, screen));
    }
  }

  async read(): Promise<Uint8Array> {
    const out = this.tx;
    this.tx = new Uint8Array();
    return out;
  }

  async discardInput(): Promise<void> {
    this.tx = new Uint8Array();
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

/** A session on a virtual clock; `until` lets the loop run until something is true. */
function start(scanner = new Fake()) {
  let clock = 0;
  const sentAt: number[] = [];
  const write = scanner.write.bind(scanner);
  scanner.write = async (d) => {
    if (d.length === 5 && d[1] === 0x4b) sentAt.push(clock);
    await write(d);
  };
  const updates: RemoteSnapshot[] = [];
  const notices: string[] = [];
  const lost: string[] = [];
  const session = new RemoteSession(
    scanner,
    { onUpdate: (s) => updates.push(s), onNotice: (m) => notices.push(m), onLost: (m) => lost.push(m) },
    {
      timing: {
        now: () => (clock += 1),
        sleep: async (ms) => {
          clock += ms;
          await new Promise((r) => setTimeout(r, 0));
        },
      },
    },
  );
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 4000 && !done(); i++) await new Promise((r) => setTimeout(r, 0));
    expect(done()).toBe(true);
  };
  return { scanner, session, updates, notices, lost, sentAt, until };
}

describe("remote session", () => {
  it("estimates the contrast cursor from the keys it has sent", async () => {
    const scanner = new Fake();
    scanner.mode = 3; // program
    scanner.text = textBytes(["<Radio Settings>", "Contrast:1234567", "Owner:Example", "Save  Exit  Dflt"]);
    const t = start(scanner);
    await t.until(() => t.updates.length >= 1);
    expect(t.updates.at(-1)!.cursor).toEqual({ kind: "range", row: 1, col: 9, width: 7 });
    for (let i = 0; i < 6; i++) t.session.press("LEFT");
    await t.until(() => t.scanner.keys.length === 6);
    const seen = t.updates.length;
    await t.until(() => t.updates.length > seen);
    expect(t.updates.at(-1)!.cursor).toMatchObject({ likely: 9 });
    await t.session.stop();
  });

  it("keeps reporting the status and screen, and closes the link when stopped", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 3);
    const last = t.updates.at(-1)!;
    expect(last.answering).toBe(true);
    expect(last.status).toMatchObject({ mode: "scan", desktop: true, led: [0, 0, 255] });
    expect(last.lcd!.text).toBe(" ".repeat(64));
    await t.session.stop();
    expect(t.scanner.closed).toBe(true);
    expect(t.scanner.keys).toEqual([]);
    expect(t.lost).toEqual([]);
  });

  it("sends keys in order, not closer together than the gap", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 1);
    t.session.press("1");
    t.session.press("5");
    t.session.press("ENT");
    await t.until(() => t.scanner.keys.length === 3);
    expect(t.scanner.keys).toEqual([KEY_CODES["1"], KEY_CODES["5"], KEY_CODES.ENT]);
    expect(t.sentAt[1]! - t.sentAt[0]!).toBeGreaterThanOrEqual(200);
    expect(t.sentAt[2]! - t.sentAt[1]!).toBeGreaterThanOrEqual(200);
    await t.session.stop();
  });

  it("presses FUNC first for the function printed by a key", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 1);
    t.session.press("WX", true);
    await t.until(() => t.scanner.keys.length === 2);
    expect(t.scanner.keys).toEqual([KEY_CODES.FUNC, KEY_CODES.WX]);
    await t.session.stop();
  });

  it("holds back the key, and those after it, when F never lights", async () => {
    const scanner = new Fake();
    scanner.ignoreKeys = true;
    const t = start(scanner);
    await t.until(() => t.updates.length >= 1);
    t.session.press("WX", true);
    t.session.press("SCAN");
    await t.until(() => t.notices.length === 1);
    expect(t.notices[0]).toBe("The F icon did not light; WX was not sent.");
    const polls = t.updates.length;
    await t.until(() => t.updates.length > polls + 20);
    expect(t.scanner.keys).toEqual([KEY_CODES.FUNC]);
    await t.session.stop();
  });

  it("refuses keys while the scanner is not answering, and picks up when it returns", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 1);
    t.scanner.silent = true;
    await t.until(() => t.updates.at(-1)!.answering === false);
    expect(t.updates.at(-1)!.lcd).not.toBeNull(); // the old screen is kept
    expect(t.session.press("SCAN")).toBe(false);
    expect(t.notices.at(-1)).toMatch(/not answering; SCAN was not sent/);
    t.scanner.silent = false;
    await t.until(() => t.updates.at(-1)!.answering);
    expect(t.scanner.keys).toEqual([]);
    await t.session.stop();
  });

  it("refuses more keys than it will hold", async () => {
    const t = start();
    for (let i = 0; i < QUEUE_LIMIT; i++) expect(t.session.press("UP")).toBe(true);
    expect(t.session.press("UP")).toBe(false);
    await t.session.stop();
  });

  it("ends and says so when the port fails", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 1);
    t.scanner.broken = true;
    await t.until(() => t.lost.length === 1);
    await t.session.done;
    expect(t.lost[0]).toMatch(/device lost/);
    expect(t.scanner.closed).toBe(true);
    expect(t.session.press("SCAN")).toBe(false);
  });
});

describe("remote session: entering a frequency", () => {
  const tuneScreen = (typed = "") => textBytes(["Tune", typed ? typed.padStart(16) : "FM    155.250000", "", ""]);
  const codes = (...names: Array<keyof typeof KEY_CODES>) => names.map((n) => KEY_CODES[n]);

  it("presses TUNE, then the digits and ENT, when the scanner is scanning", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 1);
    expect(t.session.tune(["1", "4", "6", ".", "5", "2"])).toBe(true);
    await t.until(() => t.scanner.keys.length === 8);
    expect(t.scanner.keys).toEqual(codes("TUNE", "1", "4", "6", ".", "5", "2", "ENT"));
    for (let i = 1; i < t.sentAt.length; i++) expect(t.sentAt[i]! - t.sentAt[i - 1]!).toBeGreaterThanOrEqual(200);
    expect(t.notices).toEqual([]);
    await t.session.stop();
  });

  it("skips TUNE when the scanner is in Tune already", async () => {
    const scanner = new Fake();
    scanner.mode = 0;
    scanner.text = tuneScreen();
    const t = start(scanner);
    await t.until(() => t.updates.length >= 1);
    expect(t.session.tune(["4", "6", "2"])).toBe(true);
    await t.until(() => t.scanner.keys.length === 4);
    expect(t.scanner.keys).toEqual(codes("4", "6", "2", "ENT"));
    await t.session.stop();
  });

  it("sends no digits when the scanner does not go to Tune, and says so", async () => {
    const scanner = new Fake();
    scanner.tuneWorks = false;
    const t = start(scanner);
    await t.until(() => t.updates.length >= 1);
    expect(t.session.tune(["1", "4", "6"])).toBe(true);
    await t.until(() => t.notices.length === 1);
    expect(t.notices[0]).toBe("The scanner is not in Tune; the rest of the frequency was not sent.");
    expect(t.scanner.keys).toEqual(codes("TUNE"));
    expect(MODE_WAIT_MS).toBeGreaterThan(0);
    const polls = t.updates.length;
    await t.until(() => t.updates.length > polls + 20);
    expect(t.scanner.keys).toEqual(codes("TUNE")); // nothing more goes out later
    await t.session.stop();
  });

  it("stops at once when the scanner leaves Tune part-way", async () => {
    const scanner = new Fake();
    scanner.onKey = (code) => {
      if (code === KEY_CODES["4"]) scanner.mode = 1;
    };
    const t = start(scanner);
    await t.until(() => t.updates.length >= 1);
    expect(t.session.tune(["1", "4", "6", "2"])).toBe(true);
    await t.until(() => t.notices.length === 1);
    expect(t.scanner.keys).toEqual(codes("TUNE", "1", "4")); // no 6, 2 or ENT
    await t.session.stop();
  });

  it("refuses while a frequency is half typed on the scanner", async () => {
    const scanner = new Fake();
    scanner.mode = 0;
    scanner.text = tuneScreen("146.5");
    const t = start(scanner);
    await t.until(() => t.updates.length >= 1);
    expect(t.session.tune(["1", "4", "6"])).toBe(false);
    expect(t.notices.at(-1)).toBe("A frequency is already being typed on the scanner. Press CLR, then try again.");
    expect(t.scanner.keys).toEqual([]);
    await t.session.stop();
  });

  it("refuses when too many keys are waiting, and when the scanner is silent", async () => {
    const t = start();
    await t.until(() => t.updates.length >= 1);
    for (let i = 0; i < QUEUE_LIMIT - 3; i++) t.session.press("UP");
    expect(t.session.tune(["1", "4", "6"])).toBe(false);
    expect(t.notices.at(-1)).toBe("Too many keys are waiting; the frequency was not sent.");
    await t.session.stop();

    const quiet = start();
    await quiet.until(() => quiet.updates.length >= 1);
    quiet.scanner.silent = true;
    await quiet.until(() => quiet.updates.at(-1)!.answering === false);
    expect(quiet.session.tune(["1", "4", "6"])).toBe(false);
    expect(quiet.notices.at(-1)).toBe("The scanner is not answering; the frequency was not sent.");
    await quiet.session.stop();
  });
});

describe("scanner screen font", () => {
  it("draws every printable character and the scanner's own marks", () => {
    for (let c = 0x20; c < 0x7f; c++) expect(GLYPHS[c], String.fromCharCode(c)).toHaveLength(7);
    for (const c of [0xf6, 0xf7, 0xcd]) expect(GLYPHS[c]).toHaveLength(7);
    expect(Object.keys(GLYPHS)).toHaveLength(95 + 3);
    // no two characters look alike
    expect(new Set(Object.values(GLYPHS).map((g) => g.join())).size).toBe(95 + 3);
    for (const rows of Object.values(GLYPHS)) for (const r of rows) expect(r >= 0 && r < 32).toBe(true);
  });

  it("shows a question mark for a code it does not know", () => {
    expect(glyphFor(0x00)).toBe(LCD_UNKNOWN);
    expect(glyphFor(0xff)).toBe(GLYPHS[0x3f]);
  });

  it("lists the lit dots of each cell", () => {
    expect(lcdDots(textBytes([""]))).toEqual([]);
    // "." in the second row, third column
    const dots = lcdDots(textBytes(["", "  ."]));
    expect(dots).toEqual([
      { row: 1, col: 2, x: 1, y: 5 }, { row: 1, col: 2, x: 2, y: 5 },
      { row: 1, col: 2, x: 1, y: 6 }, { row: 1, col: 2, x: 2, y: 6 },
    ]);
  });

  it("pads and cuts text to four rows of sixteen", () => {
    const bytes = textBytes(["abcdefghijklmnopqrs", "x"]);
    expect(bytes).toHaveLength(64);
    expect(String.fromCharCode(...bytes.slice(0, 18))).toBe("abcdefghijklmnopx ");
  });
});
