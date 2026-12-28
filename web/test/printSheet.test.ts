// SPDX-License-Identifier: GPL-3.0-or-later
import { ScannerImage, defaultConventional, defaultSweeper, defaultTrunkSystem } from "@openpsr/core/psr500";
import { describe, expect, it } from "vitest";
import { KINDS } from "../src/radios/psr500/lib/listing";
import { buildSheet, defaultSheetOptions, escapeHtml, sheetHtml } from "../src/radios/psr500/lib/printSheet";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** Made-up channels on lists 1, 1 and 2, 3; one locked out; one only on Skywarn; one on no list; a system with a talkgroup; a sweeper. */
function scene() {
  const img = new ScannerImage(blank());
  const conv = (tag: string, hz: number, over = {}) => img.addConventional({ ...defaultConventional(), tag, frequencyHz: hz, ...over });
  conv("ONE", 146_520_000, { scanLists: [1] });
  conv("TWO", 146_940_000, { scanLists: [1, 2], lockout: true });
  conv("THREE", 147_060_000, { scanLists: [3] });
  conv("SKY", 162_400_000, { scanLists: [], skywarn: true });
  conv("LOOSE", 155_000_000, { scanLists: [] });
  const sys = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS A", systemType: 3 });
  img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "DISPATCH", talkgroupId: 100, scanLists: [2] });
  img.addSweeper({ ...defaultSweeper(), tag: "SWEEP", scanLists: [1] });
  const g = img.getGeneral();
  img.setGeneral({
    ...g,
    scanListNames: g.scanListNames.map((n, i) => (i === 0 ? "  Local ham " : i === 1 ? "Fire" : n)),
    scanListEnabled: g.scanListEnabled.map((_, i) => i !== 2),
  });
  return img;
}

const headings = (img: ScannerImage, over = {}) => buildSheet(img, { ...defaultSheetOptions(), ...over }).sections.map((s) => s.heading);

describe("the scan list sheet", () => {
  it("has a section for each list that holds something, in list order, then the extras", () => {
    expect(headings(scene())).toEqual(["List 1", "List 2", "List 3", "Skywarn", "On no list"]);
  });

  it("names a list by its own name, trimmed, and marks one the scanner has switched off", () => {
    const sheet = buildSheet(scene(), defaultSheetOptions());
    expect(sheet.sections.map((s) => [s.heading, s.name, s.enabled])).toEqual([
      ["List 1", "Local ham", true],
      ["List 2", "Fire", true],
      ["List 3", expect.any(String), false],
      ["Skywarn", "", true],
      ["On no list", "", true],
    ]);
  });

  it("lists what is on each list in scanning order, with the lock-out flag", () => {
    const [one, two] = buildSheet(scene(), defaultSheetOptions()).sections;
    expect(one!.lines.map((l) => l.tag)).toEqual(["ONE", "TWO", "SWEEP"]);
    expect(two!.lines.map((l) => [l.tag, l.lockedOut])).toEqual([["TWO", true], ["DISPATCH", false]]);
    expect(one!.lines[0]!.value).toBe("146.520");
  });

  it("counts every object once, however many lists it is on", () => {
    expect(buildSheet(scene(), defaultSheetOptions()).objects).toBe(7);
    expect(buildSheet(scene(), { ...defaultSheetOptions(), extras: false }).objects).toBe(5);
  });

  it("can leave out kinds, the extras, or keep lists with nothing on them", () => {
    expect(headings(scene(), { kinds: new Set(["TGRP"]), extras: false })).toEqual(["List 2"]);
    expect(headings(scene(), { extras: false })).toEqual(["List 1", "List 2", "List 3"]);
    const all = headings(scene(), { emptyLists: true });
    expect(all.filter((h) => h.startsWith("List ")).length).toBe(20);
    expect(headings(scene(), { kinds: new Set(), extras: false })).toEqual([]);
    expect(KINDS.length).toBe(4);
  });
});

describe("the page", () => {
  const meta = { label: "mine.bin", printedOn: "2026-12-09", version: "0.4.0" };

  it("escapes everything that came from the image", () => {
    expect(escapeHtml(`<b>"x" & 'y'</b>`)).toBe("&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;");
    const img = new ScannerImage(blank());
    img.addConventional({ ...defaultConventional(), tag: "<i>&\"x\"</i>", frequencyHz: 146_520_000, scanLists: [1] });
    const html = sheetHtml(buildSheet(img, defaultSheetOptions()), { ...meta, label: "<script>x</script>" });
    expect(html).not.toContain("<i>&");
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;i&gt;&amp;&quot;x&quot;&lt;/i&gt;");
  });

  it("shows the lists, a struck-through lock-out and the footer", () => {
    const html = sheetHtml(buildSheet(scene(), defaultSheetOptions()), meta);
    expect(html).toContain("List 1 Local ham");
    expect(html).toContain("List 3");
    expect(html).toContain("(off)");
    expect(html).toContain('class="line lock"');
    expect(html).toContain("Printed 2026-12-09 from OpenPSR 0.4.0");
    expect(html).toContain("3 objects");
  });

  it("says so when nothing is left to list, and when a kept list is empty", () => {
    const none = sheetHtml(buildSheet(scene(), { ...defaultSheetOptions(), kinds: new Set() }), meta);
    expect(none).toContain("Nothing to list with these choices.");
    const kept = sheetHtml(buildSheet(scene(), { ...defaultSheetOptions(), emptyLists: true }), meta);
    expect(kept).toContain("Nothing on this list.");
  });
});
