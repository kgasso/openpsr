// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ScannerImage, defaultConventional, defaultServiceSearch, defaultSweeper, defaultTrunkSystem } from "@openpsr/core/psr500";
import { listObjects } from "../src/radios/psr500/lib/listing";
import { IDLE_TEXT, ORDER_SCOPES, WHY_TEXT, idleSystems, orderCounts, orderFor, switchOnList, unlockObject, unlockSystem } from "../src/radios/psr500/lib/scanOrder";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

const sys = (img: ScannerImage, tag: string, o: { channels?: boolean; lockout?: boolean } = {}) => {
  const base = defaultTrunkSystem();
  const f = base.frequenciesHz.slice().fill(0);
  if (o.channels !== false) f[0] = 851_012_500;
  return img.addTrunkSystem({ ...base, tag, systemType: 3, frequenciesHz: f, lockout: !!o.lockout });
};

const conv = (img: ScannerImage, tag: string, o: { lists?: number[]; fav?: boolean; lockout?: boolean } = {}) =>
  img.addConventional({ ...defaultConventional(), tag, frequencyHz: 155_000_000 + 12_500 * img.conventionalObjects().length, scanLists: o.lists ?? [], favorites: !!o.fav, skywarn: false, lockout: !!o.lockout });

const tg = (img: ScannerImage, head: number, tag: string, id: number, lists: number[]) =>
  img.addTalkgroup({ ...img.defaultTalkgroup(head), tag, talkgroupId: id, scanLists: lists, favorites: false, skywarn: false });

/** Made-up programming: list 1 on, list 2 off. */
function scene() {
  const img = new ScannerImage(blank());
  const g = img.getGeneral();
  g.scanListEnabled[0] = true;
  g.scanListEnabled[1] = false;
  g.scanListNames[0] = "FIRE";
  g.scanListNames[1] = "POLICE";
  img.setGeneral(g);
  const ok = sys(img, "COUNTY");
  const locked = sys(img, "LOCKED", { lockout: true });
  const noCh = sys(img, "NOCHAN", { channels: false });
  const idle = sys(img, "IDLE");
  const a = conv(img, "STATION 1", { lists: [1] });
  const b = conv(img, "STATION 2", { lists: [1], lockout: true });
  const t1 = tg(img, ok, "DISPATCH", 1201, [1]);
  const t2 = tg(img, locked, "METRO", 1301, [1]);
  const t3 = tg(img, noCh, "GHOST", 1401, [1]);
  const c = conv(img, "MUTUAL AID", { lists: [1] });
  const police = conv(img, "POLICE N", { lists: [2] });
  const spare = conv(img, "SPARE");
  const fav = conv(img, "WX", { fav: true });
  return { img, ok, locked, noCh, idle, a, b, t1, t2, t3, c, police, spare, fav };
}

describe("scan order of one list", () => {
  it("goes through the objects in memory order and numbers the ones it scans", () => {
    const s = scene();
    const o = orderFor(s.img, listObjects(s.img), "1");
    expect(o.lines.map((l) => l.row.tag)).toEqual(["STATION 1", "STATION 2", "DISPATCH", "METRO", "GHOST", "MUTUAL AID"]);
    expect(o.lines.map((l) => l.row.index)).toEqual([s.a, s.b, s.t1, s.t2, s.t3, s.c].sort((x, y) => x - y));
    expect(o.lines.map((l) => l.position)).toEqual([1, null, 2, null, null, 3]);
    expect(o.scanned).toBe(3);
    expect(o.skipped).toBe(3);
    expect(o.listOff).toBe(false);
  });

  it("names why it skips each object", () => {
    const s = scene();
    const o = orderFor(s.img, listObjects(s.img), "1");
    expect(o.lines.map((l) => l.why)).toEqual([null, "lockout", null, "systemLockout", "systemNoChannels", null]);
    expect(Object.keys(WHY_TEXT).sort()).toEqual(["listOff", "lockout", "noList", "systemLockout", "systemNoChannels"]);
  });

  it("skips everything on a list that is switched off", () => {
    const s = scene();
    const o = orderFor(s.img, listObjects(s.img), "2");
    expect(o.listOff).toBe(true);
    expect(o.lines.map((l) => [l.row.tag, l.why, l.position])).toEqual([["POLICE N", "listOff", null]]);
    expect(o.scanned).toBe(0);
    expect(o.skipped).toBe(1);
  });

  it("a list that is off wins over an object's own lockout, which shows once the list is on", () => {
    const s = scene();
    const g = s.img.getGeneral();
    g.scanListEnabled[0] = false;
    s.img.setGeneral(g);
    const o = orderFor(s.img, listObjects(s.img), "1");
    expect(new Set(o.lines.map((l) => l.why))).toEqual(new Set(["listOff"]));
  });

  it("calls an object on no list skipped, and scans one on Favorites", () => {
    const s = scene();
    const none = orderFor(s.img, listObjects(s.img), "none");
    expect(none.lines.map((l) => [l.row.tag, l.why])).toEqual([["SPARE", "noList"]]);
    const fav = orderFor(s.img, listObjects(s.img), "fav");
    expect(fav.lines.map((l) => [l.row.tag, l.why, l.position])).toEqual([["WX", null, 1]]);
    expect(orderFor(s.img, listObjects(s.img), "sky").lines).toEqual([]);
  });

  it("counts every scope for the list chooser", () => {
    const s = scene();
    const c = orderCounts(s.img, listObjects(s.img));
    expect(Object.keys(c)).toEqual([...ORDER_SCOPES]);
    expect(c["1"]).toEqual({ scanned: 3, skipped: 3 });
    expect(c["2"]).toEqual({ scanned: 0, skipped: 1 });
    expect(c["3"]).toEqual({ scanned: 0, skipped: 0 });
    expect(c.fav).toEqual({ scanned: 1, skipped: 0 });
    expect(c.none).toEqual({ scanned: 0, skipped: 1 });
  });
});

describe("systems the scanner never tries", () => {
  it("lists a system with no channels, one locked out and one with no talkgroup, and not a healthy one", () => {
    const s = scene();
    expect(idleSystems(s.img)).toEqual([
      { head: s.locked, tag: "LOCKED", why: "lockedOut" },
      { head: s.noCh, tag: "NOCHAN", why: "noChannels" },
      { head: s.idle, tag: "IDLE", why: "noTalkgroups" },
    ].sort((x, y) => x.head - y.head));
    expect(Object.keys(IDLE_TEXT)).toEqual(["noChannels", "lockedOut", "noTalkgroups"]);
  });

  it("counts a wildcard as a talkgroup", () => {
    const s = scene();
    s.img.addTalkgroup({ ...s.img.defaultTalkgroup(s.idle), tag: "ID: Wildcard", wildcard: true, scanLists: [1] });
    expect(idleSystems(s.img).map((x) => x.tag)).not.toContain("IDLE");
  });
});

describe("fixes in the view", () => {
  it("unlock an object, a system and a list, and the scan order follows", () => {
    const s = scene();
    unlockObject(s.img, listObjects(s.img).find((r) => r.index === s.b)!);
    unlockSystem(s.img, s.locked);
    switchOnList(s.img, 2);
    const one = orderFor(s.img, listObjects(s.img), "1");
    expect(one.lines.map((l) => l.why)).toEqual([null, null, null, null, "systemNoChannels", null]);
    expect(one.scanned).toBe(5);
    expect(orderFor(s.img, listObjects(s.img), "2").lines.map((l) => l.why)).toEqual([null]);
  });

  it("unlock a talkgroup, a search and a sweeper", () => {
    const s = scene();
    s.img.setTalkgroup(s.t1, { ...s.img.getTalkgroup(s.t1), lockout: true });
    const search = s.img.addSearchObject({ ...defaultServiceSearch(), tag: "SVC", lockout: true });
    const sweeper = s.img.addSweeper({ ...defaultSweeper(), tag: "SWP", lockout: true });
    for (const r of listObjects(s.img).filter((x) => [s.t1, search, sweeper].includes(x.index))) {
      expect(r.lockout).toBe(true);
      unlockObject(s.img, r);
    }
    expect(listObjects(s.img).filter((x) => [s.t1, search, sweeper].includes(x.index)).map((r) => r.lockout)).toEqual([false, false, false]);
  });
});
