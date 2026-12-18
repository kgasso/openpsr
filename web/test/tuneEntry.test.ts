// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { frequencyEntry } from "../src/radios/psr500/lib/tuneEntry";

describe("frequencyEntry", () => {
  it("turns a frequency into the keys that type it", () => {
    expect(frequencyEntry("146.520")).toEqual({ ok: true, mhz: "146.520", keys: ["1", "4", "6", ".", "5", "2", "0"] });
    expect(frequencyEntry("462")).toEqual({ ok: true, mhz: "462", keys: ["4", "6", "2"] });
    expect(frequencyEntry("1296.5")).toMatchObject({ ok: true, keys: ["1", "2", "9", "6", ".", "5"] });
    expect(frequencyEntry("154.2875")).toMatchObject({ ok: true, mhz: "154.2875" });
  });

  it("allows spaces, a MHz label in any case, and a point with nothing after it", () => {
    expect(frequencyEntry("  162.55 MHz ")).toMatchObject({ ok: true, mhz: "162.55" });
    expect(frequencyEntry("162.55mhz")).toMatchObject({ ok: true, mhz: "162.55" });
    expect(frequencyEntry("146.")).toEqual({ ok: true, mhz: "146", keys: ["1", "4", "6"] });
  });

  it("refuses what is not a frequency", () => {
    for (const bad of ["", "   ", ".5", "abc", "146,520", "146.5.2", "-146.5", "1e3", "146.1234567", "12345", "146 520"]) {
      expect(frequencyEntry(bad), bad).toMatchObject({ ok: false });
    }
  });

  it("refuses a frequency outside the scanner's span", () => {
    expect(frequencyEntry("24.999")).toMatchObject({ ok: false, error: expect.stringContaining("25 to 1300") });
    expect(frequencyEntry("1300.5")).toMatchObject({ ok: false });
    expect(frequencyEntry("25")).toMatchObject({ ok: true });
    expect(frequencyEntry("1300")).toMatchObject({ ok: true });
  });
});
