// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { RADIOS } from "../src";
import { PSR500 } from "../src/radios/psr500";
import { FakeScanner, buildImage, fastTiming, rawRecord } from "./helpers";

describe("radio types", () => {
  it("lists the PSR-500 family and names the one model it has been validated on", () => {
    expect(RADIOS).toContain(PSR500);
    expect(PSR500.validatedOn).toBe("RadioShack PRO-652");
  });

  it("answers and reads through the definition", async () => {
    const memory = buildImage([rawRecord()]);
    const scanner = new FakeScanner(memory);
    expect(await PSR500.isResponding(scanner, fastTiming())).toBe(true);
    expect(await PSR500.readImage(scanner, { timing: fastTiming() })).toEqual(memory);
    scanner.silent = true;
    expect(await PSR500.isResponding(scanner, fastTiming())).toBe(false);
  });
});
