// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { isMacPlatform, keyLabel } from "../src/shell/lib/keys";

describe("platform key names", () => {
  it("tells a Mac from the platform the browser reports", () => {
    expect(isMacPlatform({ uaPlatform: "macOS" })).toBe(true);
    expect(isMacPlatform({ platform: "MacIntel" })).toBe(true);
    expect(isMacPlatform({ platform: "iPad" })).toBe(true);
    expect(isMacPlatform({ uaPlatform: "Windows", platform: "Win32" })).toBe(false);
    expect(isMacPlatform({ platform: "Linux x86_64" })).toBe(false);
    expect(isMacPlatform({ uaPlatform: "Linux", platform: "MacIntel" })).toBe(false);
  });

  it("falls back to the user agent when there is no platform", () => {
    expect(isMacPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15" })).toBe(true);
    expect(isMacPlatform({ userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0" })).toBe(false);
    expect(isMacPlatform({})).toBe(false);
  });

  it("words a shortcut for the platform", () => {
    expect(keyLabel("Mod+C, Mod+V", false)).toBe("Ctrl+C, Ctrl+V");
    expect(keyLabel("Mod+C, Mod+V", true)).toBe("⌘C, ⌘V");
    expect(keyLabel("Shift+Mod+Z", true)).toBe("Shift+⌘Z");
    expect(keyLabel("Enter, Tab", true)).toBe("Return, Tab");
    expect(keyLabel("Enter, Tab", false)).toBe("Enter, Tab");
    expect(keyLabel("Space", true)).toBe("Space");
  });
});
