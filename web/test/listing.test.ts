// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  ScannerImage,
  defaultConventional,
  defaultLimitSearch,
  defaultSweeper,
  defaultTrunkSystem,
  extraCopies,
  findDuplicates,
  buildTalkgroupRows,
  initialMapping,
  headerlessCopyMapping,
} from "@openpsr/core/psr500";
import { formatDelimited, parseCsv } from "@openpsr/core";
import { clipText, getClip, setClip } from "../src/radios/psr500/lib/clipboard";
import { applyBatch, applyListAction, countKinds, deleteRows, everything, inScope, listObjects, listingTable, listsAfter, matches, moveRowsToList, newMembership, removalFor } from "../src/radios/psr500/lib/listing";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** A synthetic image: three channels, two systems with talkgroups, a limit search and a sweeper. */
function scene() {
  const img = new ScannerImage(blank());
  const conv = (tag: string, hz: number, over = {}) => img.addConventional({ ...defaultConventional(), tag, frequencyHz: hz, ...over });
  const c1 = conv("CH ONE", 151_000_000);
  const c2 = conv("CH TWO", 152_000_000, { scanLists: [2], lockout: true });
  const c3 = conv("CH SKY", 153_000_000, { scanLists: [], skywarn: true });
  const a = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS A", systemType: 3 });
  const b = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS B" });
  const tg = (sys: number, tag: string, id: number, over = {}) => img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag, talkgroupId: id, ...over });
  const t1 = tg(a, "ALPHA", 100);
  const t2 = tg(a, "ALPHA COPY", 100);
  const t3 = tg(a, "ALPHA PRIV", 100, { objectType: 1 });
  const t4 = tg(a, "BRAVO", 200, { scanLists: [] });
  const w1 = tg(a, "WILDCARD", 0, { wildcard: true });
  const w2 = tg(a, "WILD TWO", 0, { wildcard: true });
  const other = tg(b, "ALPHA", 100);
  const s = img.addSearchObject({ ...defaultLimitSearch(), tag: "LIMIT A" });
  const w = img.addSweeper({ ...defaultSweeper(), tag: "SWEEP A" });
  return { img, c1, c2, c3, a, b, t1, t2, t3, t4, w1, w2, other, s, w };
}

const inSystem = (x: ReturnType<typeof scene>, head: number) =>
  x.img.talkgroups().map((index) => ({ index, tg: x.img.getTalkgroup(index) })).filter((t) => t.tg.systemIndex === head);

describe("whole scan list actions", () => {
  it("works out the lists an object ends up on", () => {
    expect(listsAfter([1, 3], "copy", 1, 5)).toEqual([1, 3, 5]);
    expect(listsAfter([3], "copy", 1, 5)).toEqual([3]);
    expect(listsAfter([1, 3], "move", 1, 5)).toEqual([3, 5]);
    expect(listsAfter([1, 5], "move", 1, 5)).toEqual([5]);
    expect(listsAfter([1, 3], "swap", 1, 5)).toEqual([3, 5]);
    expect(listsAfter([5, 3], "swap", 1, 5)).toEqual([1, 3]);
    expect(listsAfter([1, 5], "swap", 1, 5)).toEqual([1, 5]);
    expect(listsAfter([3], "swap", 1, 5)).toEqual([3]);
  });

  it("applies to channels, talkgroups, searches and sweepers, and counts what changed", () => {
    const x = scene();
    x.img.setConventional(x.c1, { ...x.img.getConventional(x.c1), scanLists: [1] });
    x.img.setTalkgroup(x.t1, { ...x.img.getTalkgroup(x.t1), scanLists: [1, 2] });
    x.img.setSweeper(x.w, { ...x.img.getSweeper(x.w), scanLists: [1] });
    const lists = (n: number) => listObjects(x.img).filter((r) => r.scanLists.includes(n)).map((r) => r.index);
    const had = lists(1);
    expect(had.length).toBeGreaterThanOrEqual(3);
    const changed = applyListAction(x.img, "move", 1, 7);
    expect(changed).toBe(had.length);
    expect(lists(1)).toEqual([]);
    expect(lists(7)).toEqual(had);
    expect(x.img.getTalkgroup(x.t1).scanLists).toEqual([2, 7]);
    expect(applyListAction(x.img, "move", 1, 7)).toBe(0);
  });

  it("swaps two lists and, if asked, their names", () => {
    const x = scene();
    x.img.setGeneral({ ...x.img.getGeneral(), scanListNames: x.img.getGeneral().scanListNames.map((n, i) => (i === 0 ? "FIRST" : i === 1 ? "SECOND" : n)) });
    x.img.setConventional(x.c1, { ...x.img.getConventional(x.c1), scanLists: [1] });
    x.img.setConventional(x.c2, { ...x.img.getConventional(x.c2), scanLists: [2] });
    applyListAction(x.img, "swap", 1, 2, true);
    expect(x.img.getConventional(x.c1).scanLists).toEqual([2]);
    expect(x.img.getConventional(x.c2).scanLists).toEqual([1]);
    expect(x.img.getGeneral().scanListNames.slice(0, 2).map((n) => n.trimEnd())).toEqual(["SECOND", "FIRST"]);
    applyListAction(x.img, "copy", 1, 3, true);
    expect(x.img.getGeneral().scanListNames[2]!.trimEnd()).toBe("SECOND"); // list 1 is now named SECOND
  });

  it("leaves the names alone unless asked, and refuses the same list twice", () => {
    const x = scene();
    const names = x.img.getGeneral().scanListNames.join();
    applyListAction(x.img, "swap", 1, 2);
    expect(x.img.getGeneral().scanListNames.join()).toBe(names);
    expect(() => applyListAction(x.img, "copy", 4, 4)).toThrow(/different/);
  });

  it("moves checked objects from the list being viewed to another", () => {
    const x = scene();
    x.img.setConventional(x.c1, { ...x.img.getConventional(x.c1), scanLists: [1, 4], favorites: true });
    moveRowsToList(x.img, [{ index: x.c1, kind: "CONV" }], 1, 9);
    expect(x.img.getConventional(x.c1)).toMatchObject({ scanLists: [4, 9], favorites: true });
  });
});

describe("check for duplicates", () => {
  it("groups by ID and type within a system, as observed", () => {
    const x = scene();
    const groups = findDuplicates(inSystem(x, x.a));
    expect(groups.map((g) => g.members.map((m) => m.index))).toEqual([[x.t1, x.t2], [x.w1, x.w2]]);
    expect(extraCopies(groups)).toEqual([x.t2, x.w2]);
    expect(findDuplicates(inSystem(x, x.b))).toEqual([]);
  });
});

describe("talkgroup clipboard", () => {
  it("keeps the stored bytes so a paste survives cutting the originals", () => {
    const x = scene();
    const before = x.img.rawRecord(x.t1).slice();
    setClip([x.img.rawRecord(x.t1)], [x.img.getTalkgroup(x.t1)]);
    x.img.deleteTalkgroup(x.t1);
    const [made] = x.img.pasteTalkgroups(getClip()!.records, x.b);
    const after = x.img.rawRecord(made!);
    expect(x.img.getTalkgroup(made!).systemIndex).toBe(x.b);
    expect([...after].filter((v, i) => i !== 0x1a && i !== 0x1b)).toEqual([...before].filter((_, i) => i !== 0x1a && i !== 0x1b));
  });
  it("offers tab-separated text that reads back with its header", () => {
    const x = scene();
    const rows = parseCsv(clipText([x.img.getTalkgroup(x.t1)]));
    const start = initialMapping(rows);
    expect(start.header).toBe(true);
    expect(buildTalkgroupRows(rows.slice(1), start.mapping, { systemType: 3 })[0]!.patch).toMatchObject({ talkgroupId: 100, tag: "ALPHA" });
  });
  it("recognizes the columns of a copied list that has no header", () => {
    const row = ["0004", "100", "Pvt", "ALPHA", "2.0", "", "Yes", "1---------------------", "0"];
    expect(headerlessCopyMapping(row)).toEqual([null, "id", "type", "tag", "delay", "priority", "lockout", "lists", null]);
    const start = initialMapping([row]);
    expect(start.header).toBe(false);
    expect(buildTalkgroupRows([row], start.mapping, { systemType: 3 })[0]!.patch).toMatchObject({ talkgroupId: 100, objectType: 1, lockout: true, scanLists: [1] });
    expect(headerlessCopyMapping(["1", "2"])).toBeNull();
    expect(initialMapping([["500", "NAME", "x"]]).mapping).toEqual(["id", "tag", null]);
  });
  it("quotes only what the delimiter needs", () => {
    expect(formatDelimited([["a,b", "c\td"]], "\t")).toBe('a,b\t"c\td"\r\n');
  });
});

describe("scanlist listing", () => {
  it("lists every scannable object in index order with counts", () => {
    const x = scene();
    const rows = listObjects(x.img);
    expect(countKinds(rows)).toEqual({ CONV: 3, TGRP: 7, SRCH: 1, SWPR: 1 });
    expect(rows.map((r) => r.index)).toEqual([...rows.map((r) => r.index)].sort((a, b) => a - b));
    expect(rows.find((r) => r.index === x.c1)).toMatchObject({ comment: "CSQ", value: "151.000" });
    expect(rows.find((r) => r.index === x.t1)).toMatchObject({ comment: "SYS A", value: "100" });
    expect(rows.find((r) => r.index === x.w1)).toMatchObject({ value: "Wildcard" });
    expect(rows.find((r) => r.index === x.s)).toMatchObject({ kind: "SRCH", comment: "Limit search" });
  });
  it("views by list, Favorites, Skywarn and unassigned (which excludes Skywarn-only objects)", () => {
    const x = scene();
    const rows = listObjects(x.img);
    const ids = (scope: string) => rows.filter((r) => inScope(r, scope)).map((r) => r.index);
    expect(ids("2")).toEqual([x.c2]);
    expect(ids("sky")).toEqual([x.c3]);
    expect(ids("fav")).toEqual([]);
    expect(ids("none")).toEqual([x.t4]);
    expect(ids("all")).toHaveLength(rows.length);
  });
  it("searches by lockout, type, ranges and name", () => {
    const x = scene();
    const rows = listObjects(x.img);
    const find = (c: Partial<ReturnType<typeof everything>>) => rows.filter((r) => matches(r, { ...everything(), ...c })).map((r) => r.index);
    expect(find({ lockout: "locked" })).toEqual([x.c2]);
    expect(find({ tg: { lo: 200, hi: 200 } })).toEqual([x.t4]);
    expect(find({ tg: { lo: 0, hi: 65535 } })).not.toContain(x.w1);
    expect(find({ freq: { lo: 152_000_000, hi: 153_000_000 } })).toEqual([x.c2, x.c3]);
    expect(find({ freq: { lo: 151_000_000, hi: 151_000_000 }, tg: { lo: 200, hi: 200 } })).toEqual([x.c1, x.t4]);
    expect(find({ text: { match: "begins", value: "alpha", caseSensitive: false } })).toEqual([x.t1, x.t2, x.t3, x.other]);
    expect(find({ text: { match: "begins", value: "alpha", caseSensitive: true } })).toEqual([]);
    expect(find({ text: { match: "matches", value: "ALPHA", caseSensitive: true } })).toEqual([x.t1, x.other]);
    expect(find({ text: { match: "ends", value: "TWO", caseSensitive: true } })).toEqual([x.c2, x.w2]);
    expect(find({ kinds: new Set(["SWPR"] as const) })).toEqual([x.w]);
    expect(find({ text: { match: "notContains", value: "A", caseSensitive: false } })).toEqual(rows.filter((r) => !/a/i.test(r.tag)).map((r) => r.index));
  });
  it("changes lists and alerts on every kind of object", () => {
    const x = scene();
    const pick = [x.c1, x.t1, x.s, x.w].map((index) => listObjects(x.img).find((r) => r.index === index)!);
    applyBatch(x.img, pick, { lists: { how: "add", scanLists: [5], favorites: true, skywarn: false }, alarm: 3, ledColor: 2, ledFlash: true });
    for (const r of listObjects(x.img).filter((r) => pick.some((p) => p.index === r.index))) {
      expect(r.scanLists).toContain(5);
      expect(r.favorites).toBe(true);
    }
    expect(x.img.getSweeper(x.w)).toMatchObject({ alarm: 3, ledColor: 2, ledFlash: true });
    expect(x.img.getConventional(x.c1)).toMatchObject({ alarm: 3, tag: "CH ONE", frequencyHz: 151_000_000 });
    applyBatch(x.img, pick, { lists: removalFor("5")! });
    expect(listObjects(x.img).filter((r) => r.scanLists.includes(5))).toEqual([]);
  });
  it("combines memberships as add, remove and set", () => {
    const o = { scanLists: [1, 2], favorites: true, skywarn: false };
    expect(newMembership(o, { how: "add", scanLists: [3, 1], favorites: false, skywarn: true })).toEqual({ scanLists: [1, 2, 3], favorites: true, skywarn: true });
    expect(newMembership(o, { how: "remove", scanLists: [2], favorites: true, skywarn: false })).toEqual({ scanLists: [1], favorites: false, skywarn: false });
    expect(newMembership(o, { how: "set", scanLists: [7], favorites: false, skywarn: false })).toEqual({ scanLists: [7], favorites: false, skywarn: false });
    expect(removalFor("all")).toBeNull();
    expect(removalFor("none")).toBeNull();
  });
  it("deletes rows of every kind and makes a copyable table", () => {
    const x = scene();
    const rows = listObjects(x.img);
    expect(listingTable(rows)).toHaveLength(rows.length + 1);
    deleteRows(x.img, rows.filter((r) => [x.c1, x.t1, x.s, x.w].includes(r.index)));
    expect(countKinds(listObjects(x.img))).toEqual({ CONV: 2, TGRP: 6, SRCH: 0, SWPR: 0 });
  });
});
