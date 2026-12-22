// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { RADIOS, describeModels, validatedNotice } from "../src";
import { PSR500 } from "../src/radios/psr500";
import { FakeScanner, buildImage, fastTiming, rawRecord } from "./helpers";

describe("radio types", () => {
  it("lists the PSR-500 family and names the models it has been validated on", () => {
    expect(RADIOS).toContain(PSR500);
    expect(PSR500.validatedOn).toEqual(["GRE PSR-500", "GRE PSR-600", "RadioShack PRO-106", "RadioShack PRO-197", "RadioShack PRO-651", "RadioShack PRO-652"]);
  });

  it("names models for a sentence, one brand at a time", () => {
    expect(describeModels(["RadioShack PRO-652"])).toBe("RadioShack PRO-652");
    expect(describeModels(PSR500.validatedOn)).toBe("GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652");
    expect(describeModels(["GRE PSR-500", "GRE PSR-600", "RadioShack PRO-106"])).toBe("GRE PSR-500 and PSR-600, and RadioShack PRO-106");
    expect(describeModels(["RadioShack PRO-651", "GRE PSR-500", "RadioShack PRO-652", "Whistler WS1040"])).toBe(
      "RadioShack PRO-651 and PRO-652, GRE PSR-500 and Whistler WS1040",
    );
    expect(validatedNotice(["RadioShack PRO-652"])).toBe("RadioShack PRO-652 has been validated");
    expect(validatedNotice(PSR500.validatedOn)).toBe("GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 have been validated");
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
