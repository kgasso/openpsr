// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { textBytes } from "../src/radios/psr500/lib/lcdFont";
import { CursorFollower, screenCursor } from "../src/radios/psr500/lib/screenCursor";

const at = (mode: Parameters<typeof screenCursor>[1], ...lines: string[]) => screenCursor(textBytes(lines), mode);
const KEYS = "Save  Exit  Dflt";

const CONTRAST = textBytes(["<Radio Settings>", "Contrast:1234567", "Owner:Example", KEYS]);
const OWNER = textBytes(["Contrast:1234567", "Owner:Example", "Clone Send:  SEL", KEYS]);
const editor = (text: string) => textBytes(["Edit:  Alpha Key", "Owner:Example", text, "Done  Undo  Qtxt"]);
const EDITOR = editor(" Sample line");

/** A follower, shown screens and told keys; `likely` is its estimate on the last screen. */
function follow() {
  const f = new CursorFollower();
  let screen = CONTRAST;
  const t = {
    show(bytes: Uint8Array, mode: "program" | "scan" = "program", funcLit = false) {
      screen = bytes;
      f.see(screen, mode, funcLit);
      return t;
    },
    press(...keys: Parameters<CursorFollower["sent"]>[0][]) {
      for (const key of keys) f.sent(key);
      return t;
    },
    func(key: Parameters<CursorFollower["sent"]>[0]) {
      f.sent(key, true);
      return t;
    },
    likely(mode: "program" | "scan" = "program") {
      const c = f.see(screen, mode, false);
      return c?.kind === "range" ? (c.likely ?? null) : null;
    },
  };
  return t;
}
const left = (n: number) => Array<"LEFT">(n).fill("LEFT");
const right = (n: number) => Array<"RIGHT">(n).fill("RIGHT");

describe("cursor in a list of settings", () => {
  it("is on the colon of the second line, wherever the list has got to", () => {
    expect(at("program", "Dim LED:     Yes", "AttenMode:Global", "Global Atten: ON", KEYS)).toEqual({ kind: "cell", row: 1, col: 9 });
    expect(at("program", "ShowCCInfo:  Yes", "Set password:SEL", " -- menu end -- ", KEYS)).toEqual({ kind: "cell", row: 1, col: 12 });
    expect(at("program", "SRCH SuprTrk: On", "TLO=FUNC L/O: No", "DupeChecksSQ:Yes", KEYS)).toEqual({ kind: "cell", row: 1, col: 12 });
  });

  it("is somewhere along the contrast digits", () => {
    expect(at("program", "<Radio Settings>", "Contrast:1234567", "Owner:Example", KEYS)).toEqual({ kind: "range", row: 1, col: 9, width: 7 });
  });

  it("is not placed on a line without a colon, or under other keys", () => {
    expect(at("program", "<Radio Settings>", "", "", KEYS)).toBeNull();
    expect(at("program", "00-0001 CONV    ", "au    146.000000", "Tag: Example    ", " NEW  EDIT GLOB ")).toBeNull();
    expect(at("program", "Delete this?    ", "Name: Example   ", "", "YES          NO ")).toBeNull();
  });

  it("is only looked for in Program mode", () => {
    for (const mode of ["scan", "manual", "search", "wx", null] as const) expect(at(mode, "Dim LED:     Yes", "AttenMode:Global", "", KEYS)).toBeNull();
  });
});

describe("cursor in the text editor", () => {
  it("is somewhere on the third line", () => {
    expect(at("program", "Edit:  Alpha Key", "Owner:Example", " Some text", "Done  Undo  Qtxt")).toEqual({ kind: "range", row: 2, col: 0, width: 16 });
  });
});

describe("following keys along the contrast digits", () => {
  it("knows the place once Left has been pressed six times, and follows from there", () => {
    const t = follow().show(CONTRAST).press(...left(5));
    expect(t.likely()).toBeNull();
    expect(t.press("LEFT").likely()).toBe(9);
    expect(t.press("LEFT").likely()).toBe(9);
    expect(t.press("RIGHT", "RIGHT", "LEFT").likely()).toBe(10);
  });

  it("keeps the place while the list is scrolled away and back", () => {
    const t = follow().show(CONTRAST).press(...left(6), "RIGHT", "DOWN").show(OWNER).press("LEFT", "RIGHT", "UP").show(CONTRAST);
    expect(t.likely()).toBe(10);
  });

  it("stays on the last digit when Right is pressed there", () => {
    const t = follow().show(CONTRAST).press(...left(6), ...right(6));
    expect(t.likely()).toBe(15);
    expect(t.press("RIGHT", "RIGHT").likely()).toBe(15);
    expect(t.press("LEFT").likely()).toBe(14);
  });

  it("knows the place after six Rights too", () => {
    const t = follow().show(CONTRAST).press(...right(5));
    expect(t.likely()).toBeNull();
    expect(t.press("RIGHT").likely()).toBe(15);
  });

  it("starts over after the defaults key or leaving the menus", () => {
    expect(follow().show(CONTRAST).press(...left(6), "DOWN").show(OWNER).press("F3").show(CONTRAST).likely()).toBeNull();
    expect(follow().show(CONTRAST).press(...left(6)).show(textBytes(["Scanning"]), "scan").show(CONTRAST).likely()).toBeNull();
  });

  it("does not trust a key pressed with FUNC", () => {
    expect(follow().show(CONTRAST).press(...left(6)).func("RIGHT").likely()).toBeNull();
    expect(follow().show(CONTRAST).press(...left(6), "FUNC").show(CONTRAST, "program", true).press("RIGHT").likely()).toBeNull();
    expect(follow().show(CONTRAST).press(...left(6), "FUNC", "FUNC", "DIM").likely()).toBe(9);
  });
});

describe("following keys in the text editor", () => {
  const open = () => follow().show(OWNER).show(EDITOR);

  it("starts in the first column when opened from the settings", () => {
    expect(open().likely()).toBe(0);
  });

  it("follows Left and Right, stops at the first column, and keeps the column from line to line", () => {
    const t = open().press("RIGHT", "RIGHT", "RIGHT", "LEFT");
    expect(t.likely()).toBe(2);
    expect(t.press("DOWN").show(editor("Another line")).likely()).toBe(2);
    expect(t.press("UP", ...left(4)).likely()).toBe(0);
  });

  it("stays in the last column when Right is pressed there", () => {
    const t = open().press(...right(15));
    expect(t.likely()).toBe(15);
    expect(t.press("RIGHT", "RIGHT").likely()).toBe(15);
    expect(t.press("DOWN", "LEFT").likely()).toBe(14);
  });

  it("loses the column after typing, and finds it again with enough Lefts or Rights", () => {
    const t = open().press("RIGHT", "2");
    expect(t.likely()).toBeNull();
    expect(t.press(...left(14)).likely()).toBeNull();
    expect(t.press("LEFT").likely()).toBe(0);
    expect(open().press("2", ...right(15)).likely()).toBe(15);
  });

  it("gives no estimate for an editor it did not see opened, or came back to from the quick texts", () => {
    expect(follow().show(EDITOR).likely()).toBeNull();
    expect(open().press("F3").show(textBytes(["Quick text", "", "", "YES          NO "])).show(EDITOR).likely()).toBeNull();
    expect(open().press("F3").show(OWNER).show(EDITOR).likely()).toBeNull();
  });
});

describe("cursor in Tune", () => {
  const tune = (entry: string, title = "Tune          ZD") => at("tune", title, entry, "", "      Mode  Stor");

  it("is on the last character while a frequency is typed", () => {
    const last = { kind: "cell", row: 1, col: 15 };
    expect(tune("               1")).toEqual(last);
    expect(tune("            146.")).toEqual(last);
    expect(tune("         146.000", "öPAUSED÷      ZD")).toEqual(last);
  });

  it("is not placed on a tuned frequency or an empty line", () => {
    expect(tune("FM    146.000000")).toBeNull();
    expect(tune("")).toBeNull();
    expect(tune("             146")).not.toBeNull();
    expect(tune("   146")).toBeNull();
  });
});
