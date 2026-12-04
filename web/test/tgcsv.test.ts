// SPDX-License-Identifier: GPL-3.0-or-later
import { buildTalkgroupRows, talkgroupCsvRows, guessMapping, listsText, looksLikeHeader, parseDelay, parseId, parseLists } from "@openpsr/core/psr500";
import { describe, expect, it } from "vitest";
import type { Talkgroup } from "@openpsr/core/psr500";
import { formatCsv, parseCsv } from "@openpsr/core";

const tg = (over: Partial<Talkgroup> = {}): Talkgroup => ({
  tag: "TEST ONE",
  scanLists: [1, 2, 11, 20],
  favorites: true,
  skywarn: true,
  priority: true,
  lockout: false,
  delayEnabled: true,
  audioBoost: true,
  backlight: 2,
  objectType: 0,
  delayTenths: 40,
  alarm: 3,
  ledLatch: true,
  ledColor: 3,
  ledFlash: false,
  systemIndex: 1851,
  talkgroupId: 1234,
  wildcard: false,
  ...over,
});

describe("csv reader and writer", () => {
  it("reads quotes, doubled quotes, CRLF, a byte-order mark and skips blank lines", () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n\r\n1,2,3\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });
  it("keeps an empty quoted cell and guesses a semicolon or tab delimiter", () => {
    expect(parseCsv('a,"",c')).toEqual([["a", "", "c"]]);
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("writes only the cells that need quotes, with CRLF", () => {
    expect(formatCsv([["a", "b,c", 'd"e', " f"]])).toBe('a,"b,c","d""e"," f"\r\n');
  });
});

describe("talkgroup csv", () => {
  it("writes the 22-character scan list string", () => {
    expect(listsText(tg())).toBe("12--------1--------0FS");
    expect(listsText(tg({ scanLists: [1], favorites: false, skywarn: false }))).toBe("1---------------------");
  });
  it("round trips every field through export and import", () => {
    const original = [tg(), tg({ tag: "PRIV", objectType: 1, talkgroupId: 77, scanLists: [3], favorites: false, skywarn: false, delayEnabled: false, delayTenths: 5, ledFlash: true, lockout: true })];
    const rows = talkgroupCsvRows(original);
    const text = formatCsv(rows);
    const back = parseCsv(text);
    expect(looksLikeHeader(back[0]!)).toBe(true);
    const built = buildTalkgroupRows(back.slice(1), guessMapping(back[0]!), { systemType: 3 });
    expect(built.every((r) => r.errors.length === 0)).toBe(true);
    built.forEach((r, i) => {
      const o = original[i]!;
      expect(r.patch).toEqual({
        talkgroupId: o.talkgroupId,
        wildcard: false,
        objectType: o.objectType,
        tag: o.tag,
        delayEnabled: o.delayEnabled,
        delayTenths: o.delayTenths,
        priority: o.priority,
        lockout: o.lockout,
        audioBoost: o.audioBoost,
        scanLists: o.scanLists,
        favorites: o.favorites,
        skywarn: o.skywarn,
        alarm: o.alarm,
        backlight: o.backlight,
        ledColor: o.ledColor,
        ledLatch: o.ledLatch,
        ledFlash: o.ledFlash,
      });
    });
  });
  it("writes the LED color as a preset number and also reads factory color names", () => {
    const [header, row] = talkgroupCsvRows([tg({ ledColor: 5 })]);
    expect(row![header!.indexOf("LED Color")]).toBe("5");
    const built = buildTalkgroupRows([["5"], ["Blue"], ["8"]], ["ledColor"], { systemType: 0 });
    expect(built.map((r) => r.patch.ledColor)).toEqual([5, 5, undefined]);
    expect(built[2]!.errors).toHaveLength(1);
  });
  it("exports a wildcard as Wildcard and reads it back with the WILDCARD name", () => {
    const rows = talkgroupCsvRows([tg({ wildcard: true, talkgroupId: 65535, tag: "" })]);
    expect(rows[1]![0]).toBe("Wildcard");
    const built = buildTalkgroupRows([["Wildcard"]], ["id"], { systemType: 0 });
    expect(built[0]!.patch).toEqual({ wildcard: true, tag: "WILDCARD" });
  });
  it("maps the export's header names and ignores unknown columns", () => {
    const header = ["Object ID", "Talkgroup/Radio ID", "Object Type", "Alpha Tag", "Delay Time", "Priority", "Lock-Out", "Scan Lists", "Hit Count"];
    expect(guessMapping(header)).toEqual([null, "id", "type", "tag", "delay", "priority", "lockout", "lists", null]);
  });
  it("uses a field once: a second column with the same meaning is left unmapped", () => {
    expect(guessMapping(["Name", "Alpha Tag"])).toEqual(["tag", null]);
  });
  it("does not take a data row for a header", () => {
    expect(looksLikeHeader(["500", "IMPORT A"])).toBe(false);
    expect(looksLikeHeader(["Alpha Tag", "500"])).toBe(false);
  });
  it("reads IDs in decimal, hex, wildcard and the system's own format", () => {
    expect(parseId("1234", { systemType: 0 })).toEqual({ ok: true, value: { wildcard: false, id: 1234 } });
    expect(parseId("0x04D2", { systemType: 0 })).toEqual({ ok: true, value: { wildcard: false, id: 1234 } });
    expect(parseId("*", { systemType: 0 })).toEqual({ ok: true, value: { wildcard: true } });
    expect(parseId("0-04-210", { systemType: 6 })).toEqual({ ok: true, value: { wildcard: false, id: 1234 } });
    expect(parseId("7-31-255", { systemType: 6 })).toEqual({ ok: true, value: { wildcard: false, id: 65535 } });
    expect(parseId("09-102", { systemType: 4 })).toEqual({ ok: true, value: { wildcard: false, id: 1234 } });
    expect(parseId("0-04-210", { systemType: 0 }).ok).toBe(false);
    expect(parseId("65536", { systemType: 0 }).ok).toBe(false);
    expect(parseId("8-00-000", { systemType: 6 }).ok).toBe(false);
  });
  it("accepts delays in half-second steps only", () => {
    expect(parseDelay("2.0")).toEqual({ ok: true, value: 20 });
    expect(parseDelay("0.5 s")).toEqual({ ok: true, value: 5 });
    expect(parseDelay("25")).toEqual({ ok: true, value: 250 });
    expect(parseDelay("0.3").ok).toBe(false);
    expect(parseDelay("26").ok).toBe(false);
  });
  it("reads scan lists as the 22-character string or as a list of names", () => {
    expect(parseLists("12--------1--------0FS")).toEqual({ ok: true, value: { lists: [1, 2, 11, 20], favorites: true, skywarn: true } });
    expect(parseLists("3, 1 favorites")).toEqual({ ok: true, value: { lists: [1, 3], favorites: true, skywarn: false } });
    expect(parseLists("21").ok).toBe(false);
  });
  it("reports each bad cell with its column and keeps the good ones", () => {
    const [row] = buildTalkgroupRows([["5", "A very long talkgroup name", "maybe", "9.9"]], ["id", "tag", "priority", "delay"], { systemType: 0 }, 2);
    expect(row!.line).toBe(2);
    expect(row!.errors).toEqual(["Priority: \"maybe\" is not yes or no", expect.stringContaining("Delay Time:")]);
    expect(row!.warnings).toEqual(["Alpha Tag shortened to 16 characters"]);
    expect(row!.patch).toMatchObject({ talkgroupId: 5, wildcard: false, tag: "A very long talk" });
  });
  it("leaves a blank cell alone and refuses non-ASCII names", () => {
    expect(buildTalkgroupRows([["", "x"]], ["id", "tag"], { systemType: 0 })[0]!.patch).toEqual({ tag: "x" });
    expect(buildTalkgroupRows([["café"]], ["tag"], { systemType: 0 })[0]!.errors).toHaveLength(1);
  });
});
