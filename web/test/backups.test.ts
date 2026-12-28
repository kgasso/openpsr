// SPDX-License-Identifier: GPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEEP, copyKind, pastLimit } from "../src/shell/backups";
import { getPref, setPref } from "../src/shell/lib/prefs";

const copies = (n: number, kind: "read" | "backup" | "folder") => Array.from({ length: n }, (_, i) => ({ kind, label: `${kind} ${i}` }));

describe("copies kept in the browser", () => {
  it("never lets one kind push out another", () => {
    // newest first: three whole folder runs, then an older backup and read
    const all = [...copies(63, "folder"), ...copies(1, "backup"), ...copies(1, "read")];
    expect(pastLimit(all)).toEqual([]);
    expect(pastLimit([...copies(21, "folder"), ...all]).map((r) => r.kind)).toEqual(Array(21).fill("folder"));
    expect(pastLimit(copies(KEEP.backup + 2, "backup")).map((r) => r.label)).toEqual(["backup 20", "backup 21"]);
  });

  it("works out the kind of a copy kept by an earlier version", () => {
    expect(copyKind({ label: "scanner backup before write 2026-12-01 10:00" })).toBe("backup");
    expect(copyKind({ label: "folder 05 backup 2026-12-01 10:00" })).toBe("backup");
    expect(copyKind({ label: "folder 05 MY TOWN 2026-12-01 10:00" })).toBe("folder");
    expect(copyKind({ label: "scanner 2026-12-01 10:00" })).toBe("read");
    expect(copyKind({ label: "anything", kind: "folder" })).toBe("folder");
  });
});

describe("remembered choices", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("falls back to nothing remembered when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", undefined);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new DOMException("denied", "SecurityError"); } });
    expect(getPref("x")).toBeNull();
    expect(() => setPref("x", "1")).not.toThrow();
  });
});
