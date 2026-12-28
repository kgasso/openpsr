// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { KEEP_SESSIONS, askBeforeLeaving, leftBehind, mayReplaceImage } from "../src/shell/lib/session";

function asker(answer: boolean) {
  const asked: string[] = [];
  return { asked, ask: (q: string) => (asked.push(q), answer) };
}

describe("askBeforeLeaving", () => {
  it("asks during a transfer and for changes the autosave has not kept", () => {
    expect(askBeforeLeaving({ transferring: true, dirty: false, kept: true })).toBe(true);
    expect(askBeforeLeaving({ transferring: false, dirty: true, kept: false })).toBe(true);
    expect(askBeforeLeaving({ transferring: false, dirty: true, kept: true })).toBe(false);
    expect(askBeforeLeaving({ transferring: false, dirty: false, kept: false })).toBe(false);
  });
});

describe("mayReplaceImage", () => {
  it("asks before replacing an open image with unsaved changes, and obeys the answer", () => {
    for (const answer of [false, true]) {
      const a = asker(answer);
      expect(mayReplaceImage({ loaded: true, dirty: true }, a.ask)).toBe(answer);
      expect(a.asked).toHaveLength(1);
    }
  });

  it("does not ask when nothing unsaved is at stake", () => {
    const a = asker(false);
    expect(mayReplaceImage({ loaded: false, dirty: false }, a.ask)).toBe(true);
    expect(mayReplaceImage({ loaded: true, dirty: false }, a.ask)).toBe(true);
    expect(a.asked).toEqual([]);
  });
});

describe("leftBehind", () => {
  const copy = (id: string, savedAt: number, dirty = true) => ({ id, savedAt, dirty });
  const ids = (l: { id: string }[]) => l.map((s) => s.id);

  it("leaves the copies of open tabs alone and offers the rest, newest first", () => {
    const { offer, drop } = leftBehind([copy("old", 1), copy("open", 3), copy("current", 2)], new Set(["open", "me"]));
    expect(ids(offer)).toEqual(["current", "old"]);
    expect(drop).toEqual([]);
  });

  it("keeps the newest copies with unsaved changes, up to the limit", () => {
    const { offer, drop } = leftBehind(Array.from({ length: KEEP_SESSIONS + 2 }, (_, i) => copy(`s${i}`, i)), new Set());
    expect(offer).toHaveLength(KEEP_SESSIONS);
    expect(ids(drop)).toEqual(["s1", "s0"]);
  });

  it("never lets copies without unsaved changes push out one that has them, and keeps only the newest of those", () => {
    const clean = Array.from({ length: 20 }, (_, i) => copy(`c${i}`, 100 + i, false));
    const { offer, drop } = leftBehind([copy("work", 1), ...clean], new Set());
    expect(ids(offer)).toEqual(["c19", "work"]);
    expect(drop).toHaveLength(19);
  });
});
