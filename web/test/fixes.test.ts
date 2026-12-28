// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { NO_SYSTEM, OBJECT_SIZE, POOL_OFFSET, ScannerImage, defaultConventional, defaultServiceSearch, defaultSweeper, defaultTrunkSystem } from "@openpsr/core/psr500";
import { type FixAction, applyFix, describeFix, listChoices, systemChoices, wildcardList } from "../src/radios/psr500/lib/fixes";
import { findFixableProblems, findProblems } from "../src/radios/psr500/lib/problems";
import { ImageStore } from "../src/shell/lib/store";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b[0x6fb] = b[0x6fc] = 0xff; // the settings checksum: 5 minus the sum of the bytes before it, 6
  b.fill(0xff, 0x980, 0x1800); // all objects free
  return b;
}

/** Made-up programming with lists 1 and 3 switched on, list 3 the default. */
function scene(): ScannerImage {
  const img = new ScannerImage(blank());
  const g = img.getGeneral();
  g.scanListEnabled[0] = true;
  g.scanListEnabled[2] = true;
  g.scanListNames[2] = "AIR";
  g.defaultScanList = 3;
  img.setGeneral(g);
  return img;
}

/** A system the scanner could try: it has a channel. */
function system(img: ScannerImage, tag: string): number {
  const base = defaultTrunkSystem();
  const f = base.frequenciesHz.slice();
  f[0] = 851_012_500;
  return img.addTrunkSystem({ ...base, tag, systemType: 3, frequenciesHz: f });
}

const loaded = (img: ScannerImage) => {
  const store = new ImageStore();
  store.load(img.toBytes(), "made up");
  return store;
};

/** The fixes of the one problem whose message matches. */
function fixesOf(bytes: Uint8Array, text: RegExp) {
  const found = findFixableProblems(bytes).filter((p) => text.test(p.message));
  expect(found).toHaveLength(1);
  return found[0]!.fixes ?? [];
}

describe("fixes on the Problems tab", () => {
  it("leave the problem list the vectors compare unchanged", () => {
    const img = scene();
    system(img, "EMPTY");
    expect(findProblems(img.toBytes()).every((p) => !("fixes" in p))).toBe(true);
    expect(findFixableProblems(img.toBytes()).some((p) => p.fixes?.length)).toBe(true);
  });

  it("add a wildcard talkgroup to a system with none, on the default list, and the warning goes", () => {
    const img = scene();
    const head = system(img, "EMPTY");
    const store = loaded(img);
    const [add, lock] = fixesOf(store.bytes!, /has no talkgroups/);
    expect(add!.label).toBe("Add wildcard talkgroup");
    expect(lock!.secondary).toBe(true);
    expect(store.edit(describeFix(store.image!, add!.action), (i) => applyFix(i, add!.action))).toBeNull();
    const tgs = store.image!.talkgroups();
    expect(tgs).toHaveLength(1);
    const tg = store.image!.getTalkgroup(tgs[0]!);
    expect(tg).toMatchObject({ wildcard: true, systemIndex: head, scanLists: [3] });
    expect(findProblems(store.bytes!).filter((p) => /no talkgroups/.test(p.message))).toEqual([]);
    expect(store.undoLabel).toBe('Add a wildcard talkgroup to "EMPTY"');
    store.undo();
    expect(store.image!.talkgroups()).toEqual([]);
  });

  it("one fix on the summary line reaches every system, not only the three named", () => {
    const img = scene();
    const heads = ["A", "B", "C", "D", "E"].map((t) => system(img, t));
    const [add] = fixesOf(img.toBytes(), /5 systems have no talkgroups/);
    expect(add!.label).toBe("Add a wildcard to each (5)");
    expect(add!.action).toEqual({ kind: "addWildcard", heads: heads.slice().sort((a, b) => a - b) });
    const store = loaded(img);
    expect(store.edit(describeFix(store.image!, add!.action), (i) => applyFix(i, add!.action))).toBeNull();
    expect(store.image!.talkgroups()).toHaveLength(5);
    expect(findProblems(store.bytes!).filter((p) => /no talkgroups/.test(p.message))).toEqual([]);
    expect(store.undoLabel).toBe("Add a wildcard talkgroup to 5 systems");
  });

  it("put the wildcard on the first switched-on list when the default list is off", () => {
    const img = scene();
    const g = img.getGeneral();
    g.defaultScanList = 2;
    img.setGeneral(g);
    expect(wildcardList(img)).toBe(1);
  });

  it("lock a system out, which the warning leaves alone", () => {
    const img = scene();
    const head = system(img, "EMPTY");
    const [, lock] = fixesOf(img.toBytes(), /has no talkgroups/);
    applyFix(img, lock!.action);
    expect(img.getTrunkSystem(head).lockout).toBe(true);
    expect(findProblems(img.toBytes()).filter((p) => /no talkgroups/.test(p.message))).toEqual([]);
  });

  describe("for a talkgroup that belongs to no system", () => {
    function withLost() {
      const img = scene();
      const sys = system(img, "SYS A");
      img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "KEPT", talkgroupId: 100 });
      const lost = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "LOST", talkgroupId: 200 });
      img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1a] = 0xff;
      img.data[POOL_OFFSET + OBJECT_SIZE * lost + 0x1b] = 0xff;
      return { img, sys, lost };
    }

    it("assign it to the system chosen", () => {
      const { img, sys, lost } = withLost();
      const [assign] = fixesOf(img.toBytes(), /not assigned/);
      expect(assign).toMatchObject({ label: "Assign to system", choice: "system" });
      expect(systemChoices(img)).toEqual([{ value: sys, label: "SYS A" }]);
      const store = loaded(img);
      expect(store.edit(describeFix(store.image!, assign!.action, sys), (i) => applyFix(i, assign!.action, sys))).toBeNull();
      expect(store.image!.getTalkgroup(lost).systemIndex).toBe(sys);
      expect(findProblems(store.bytes!).filter((p) => /not assigned/.test(p.message))).toEqual([]);
      expect(store.undoLabel).toBe('Assign 1 talkgroup to "SYS A"');
    });

    it("refuse to assign it without a system", () => {
      const { img } = withLost();
      const [assign] = fixesOf(img.toBytes(), /not assigned/);
      const store = loaded(img);
      expect(store.edit("x", (i) => applyFix(i, assign!.action))).toBe("Choose a system.");
      expect(store.edit("x", (i) => applyFix(i, assign!.action, 9999))).toBe("Choose a system.");
    });

    it("delete it", () => {
      const { img, lost } = withLost();
      const [, del] = fixesOf(img.toBytes(), /not assigned/);
      expect(del!.secondary).toBe(true);
      applyFix(img, del!.action);
      expect(img.talkgroups()).not.toContain(lost);
      expect(img.talkgroups()).toHaveLength(1);
    });

    it("act on every one of them from the summary line", () => {
      const img = scene();
      const sys = system(img, "SYS A");
      const lost: number[] = [];
      for (let n = 0; n < 5; n++) {
        const t = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: `LOST ${n}`, talkgroupId: 300 + n });
        img.data[POOL_OFFSET + OBJECT_SIZE * t + 0x1a] = 0xff;
        img.data[POOL_OFFSET + OBJECT_SIZE * t + 0x1b] = 0xff;
        lost.push(t);
      }
      const [assign, del] = fixesOf(img.toBytes(), /5 talkgroups are not assigned/);
      expect(assign!.action).toEqual({ kind: "assign", indices: lost });
      expect(del!.label).toBe("Delete all (5)");
      applyFix(img, assign!.action, sys);
      expect(lost.map((t) => img.getTalkgroup(t).systemIndex)).toEqual(lost.map(() => sys));
      expect(lost.every((t) => img.getTalkgroup(t).systemIndex !== NO_SYSTEM)).toBe(true);
    });
  });

  describe("for a talkgroup in no scan list", () => {
    function withBare() {
      const img = scene();
      const sys = system(img, "SYS A");
      const t = img.addTalkgroup({ ...img.defaultTalkgroup(sys), tag: "BARE", talkgroupId: 100, scanLists: [], favorites: false, skywarn: false });
      return { img, t };
    }

    it("offers the lists that are on, then Favorites and Skywarn", () => {
      const { img } = withBare();
      expect(listChoices(img)).toEqual([
        { value: 1, label: "List 1" },
        { value: 3, label: "List 3 AIR" },
        { value: "fav", label: "Favorites" },
        { value: "sky", label: "Skywarn" },
      ]);
    });

    it("puts it on a numbered list, Favorites or Skywarn", () => {
      const { img, t } = withBare();
      const [add] = fixesOf(img.toBytes(), /in no scan list/);
      expect(add).toMatchObject({ label: "Add to list", choice: "list" });
      applyFix(img, add!.action, 3);
      expect(img.getTalkgroup(t).scanLists).toEqual([3]);
      applyFix(img, add!.action, 1);
      expect(img.getTalkgroup(t).scanLists).toEqual([1, 3]);
      applyFix(img, add!.action, "fav");
      applyFix(img, add!.action, "sky");
      expect(img.getTalkgroup(t)).toMatchObject({ favorites: true, skywarn: true });
      expect(findProblems(img.toBytes()).filter((p) => /in no scan list/.test(p.message))).toEqual([]);
    });

    it("refuses a list that does not exist", () => {
      const { img } = withBare();
      const [add] = fixesOf(img.toBytes(), /in no scan list/);
      const store = loaded(img);
      expect(store.edit("x", (i) => applyFix(i, add!.action))).toBe("Choose a scan list.");
      expect(store.edit("x", (i) => applyFix(i, add!.action, 21))).toBe("Choose a scan list.");
    });
  });

  it("switch on the default scan list", () => {
    const img = scene();
    const g = img.getGeneral();
    g.scanListEnabled[2] = false;
    img.setGeneral(g);
    const [on] = fixesOf(img.toBytes(), /default scan list \(3\) is not enabled/);
    expect(on!.label).toBe("Switch on list 3");
    const store = loaded(img);
    expect(store.edit(describeFix(store.image!, on!.action), (i) => applyFix(i, on!.action))).toBeNull();
    expect(store.image!.getGeneral().scanListEnabled[2]).toBe(true);
    expect(store.undoLabel).toBe("Switch on scan list 3");
  });

  describe("for a conventional channel", () => {
    it("delete one that has no frequency", () => {
      const img = scene();
      const n = img.addConventional({ ...defaultConventional(), frequencyHz: 0, tag: "NOFREQ" });
      const [del] = fixesOf(img.toBytes(), /has no frequency/);
      expect(del).toMatchObject({ label: "Delete channel", secondary: true });
      applyFix(img, del!.action);
      expect(img.conventionalObjects().map(([i]) => i)).not.toContain(n);
    });

    it("name one that has no name, and refuse an empty or a long name", () => {
      const img = scene();
      const n = img.addConventional({ ...defaultConventional(), frequencyHz: 155_220_000, tag: "" });
      const [name] = fixesOf(img.toBytes(), /has no name/);
      expect(name).toMatchObject({ label: "Name it", choice: "text" });
      const store = loaded(img);
      expect(store.edit("x", (i) => applyFix(i, name!.action, "  "))).toBe("Enter a name first.");
      expect(store.edit("x", (i) => applyFix(i, name!.action, "A".repeat(40)))).not.toBeNull();
      expect(store.image!.getConventional(n).tag.trim()).toBe("");
      expect(store.edit(describeFix(store.image!, name!.action, " FIRE "), (i) => applyFix(i, name!.action, " FIRE "))).toBeNull();
      expect(store.image!.getConventional(n).tag.trim()).toBe("FIRE");
      expect(findProblems(store.bytes!).filter((p) => /has no name/.test(p.message))).toEqual([]);
      expect(store.undoLabel).toBe(`Name channel ${n} "FIRE"`);
    });
  });

  it("turn every group of a sweeper back on", () => {
    const img = scene();
    const head = img.addSweeper({ ...defaultSweeper(), tag: "ALL", sweeperType: 0, allBands: [] });
    const [on] = fixesOf(img.toBytes(), /has every group turned off/);
    expect(on!.label).toBe("Turn all groups on");
    applyFix(img, on!.action);
    expect(img.getSweeper(head).allBands).toHaveLength(10);
    expect(findProblems(img.toBytes()).filter((p) => /turned off/.test(p.message))).toEqual([]);
  });

  it("turn every group of a service search back on", () => {
    const img = scene();
    const head = img.addSearchObject({ ...defaultServiceSearch(), tag: "SVC", enabled: [] });
    const [on] = fixesOf(img.toBytes(), /Service search "SVC" has every group turned off/);
    applyFix(img, on!.action);
    expect(findProblems(img.toBytes()).filter((p) => /turned off/.test(p.message))).toEqual([]);
    expect(img.getSearchObject(head)).toMatchObject({ type: "service" });
  });

  it("repair the settings checksum without touching a setting", () => {
    const bytes = scene().toBytes();
    bytes[0x0a]! ^= 0x01;
    const [repair] = fixesOf(bytes, /checksum is wrong/);
    expect(repair!.label).toBe("Repair checksum");
    const img = new ScannerImage(bytes);
    expect(describeFix(img, repair!.action)).toBe("Repair the settings checksum");
    applyFix(img, repair!.action);
    expect(findProblems(img.toBytes()).filter((p) => p.severity === "error")).toEqual([]);
    expect(img.getGeneral()).toEqual(new ScannerImage(bytes).getGeneral());
  });

  it("describe each fix in words for the Undo list", () => {
    const img = scene();
    const head = system(img, "EMPTY");
    const none: FixAction[] = [
      { kind: "lockSystems", heads: [head] },
      { kind: "enableList", list: 3 },
      { kind: "deleteChannel", index: 4 },
      { kind: "deleteUnassigned", indices: [7, 8] },
    ];
    expect(none.map((a) => describeFix(img, a))).toEqual(['Lock out system "EMPTY"', "Switch on scan list 3", "Delete channel 4", "Delete 2 unassigned talkgroups"]);
  });
});
