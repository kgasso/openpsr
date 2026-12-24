// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { askBeforeLeaving, mayReplaceImage } from "../src/shell/lib/session";

const none = { loaded: false, dirty: false };
const stored = (dirty: boolean) => async () => ({ label: "old.bin", dirty });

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
  it("asks before replacing an unrestored session with unsaved changes, and obeys the answer", async () => {
    for (const answer of [false, true]) {
      const a = asker(answer);
      expect(await mayReplaceImage(none, stored(true), a.ask)).toBe(answer);
      expect(a.asked).toHaveLength(1);
      expect(a.asked[0]).toContain("old.bin");
    }
  });

  it("asks before replacing an open image with unsaved changes, and obeys the answer", async () => {
    for (const answer of [false, true]) {
      const a = asker(answer);
      expect(await mayReplaceImage({ loaded: true, dirty: true }, stored(false), a.ask)).toBe(answer);
      expect(a.asked).toHaveLength(1);
      expect(a.asked[0]).not.toContain("old.bin"); // about the open image, not the stored copy
    }
  });

  it("does not ask when nothing unsaved is at stake", async () => {
    const a = asker(false);
    expect(await mayReplaceImage(none, stored(false), a.ask)).toBe(true);
    expect(await mayReplaceImage(none, async () => null, a.ask)).toBe(true);
    // A clean open image: whatever is still stored has been restored or replaced.
    expect(await mayReplaceImage({ loaded: true, dirty: false }, stored(true), a.ask)).toBe(true);
    expect(a.asked).toEqual([]);
  });

  it("goes ahead when browser storage cannot be read", async () => {
    const a = asker(false);
    expect(await mayReplaceImage(none, () => Promise.reject(new Error("no storage")), a.ask)).toBe(true);
    expect(a.asked).toEqual([]);
  });
});
