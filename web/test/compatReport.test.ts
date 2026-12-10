// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { describeSystem, reportUrl } from "../src/shell/lib/compatReport";

const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

describe("compatibility report", () => {
  it("names the system and browser", () => {
    const brands = [{ brand: "Not=A?Brand", version: "24" }, { brand: "Chromium", version: "140" }, { brand: "Microsoft Edge", version: "140" }];
    expect(describeSystem({ userAgent: EDGE, brands, platform: "Windows", platformVersion: "19.0.0" })).toBe("Windows 11, Edge 140");
    expect(describeSystem({ userAgent: EDGE, brands, platform: "Windows", platformVersion: "10.0.0" })).toBe("Windows 10, Edge 140");
    expect(describeSystem({ userAgent: EDGE })).toBe("Windows, Edge 140");
    expect(describeSystem({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36" })).toBe("macOS, Chrome 139");
    expect(describeSystem({ userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" })).toBe("Linux, Firefox 140");
  });

  it("fills in what the session knows, and leaves the rest to the user", () => {
    const url = new URL(reportUrl("0.5.0 (abc1234)", "Windows 11, Edge 140", { readLog: ["10:00  Serial port open", "10:01  Done: 65408 bytes"], read: "ok", write: "verified" }));
    expect(url.origin + url.pathname).toBe("https://github.com/kgasso/openpsr/issues/new");
    const q = Object.fromEntries(url.searchParams);
    expect(q).toEqual({
      template: "compatibility-report.yml",
      tool: "Web app",
      version: "0.5.0 (abc1234)",
      system: "Windows 11, Edge 140",
      link: "10:00  Serial port open\n10:01  Done: 65408 bytes",
      roundtrip: "Yes, written and read back identical",
    });
    expect(q.model).toBeUndefined(); // the user says which scanner
  });

  it("says when a read or write failed, and keeps a long log short", () => {
    const q = new URL(reportUrl("0.5.0", "x", { readLog: Array.from({ length: 200 }, (_, i) => `line ${i}`), read: "failed", write: "failed" })).searchParams;
    expect(q.get("download")).toBe("No (details below)");
    expect(q.get("roundtrip")).toBe("No, mismatch or error (details below)");
    expect(q.get("link")!.length).toBeLessThan(1600);
    expect(q.get("link")!.endsWith("line 199")).toBe(true);
  });
});
