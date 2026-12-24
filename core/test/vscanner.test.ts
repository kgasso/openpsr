// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ImageError, type SerialLink, TransportError, concat, fromHex, toHex } from "../src";
import {
  FOLDER_COUNT, FOLDER_ENTER_TRIES, FOLDER_SEGMENTS, FOLDER_SIZE, IMAGE_SIZE,
  enterFolderMode, folderDataFrame, folderEnterFrame, folderEraseFrame, folderFromImage, folderHeaderCheck,
  folderLeaveFrame, folderLetter, folderReadFrame, folderWriteFrame, imageFromFolder, inFolderMode,
  listFolders, parseFolderHeader, readAllFolders, readFolder, safeEraseFolder, safeWriteFolder,
} from "../src/radios/psr500";
import { buildImage, fastTiming, loadVectors, rawRecord } from "./helpers";

const vectors = loadVectors("vscanner");
const image = (seed = 1) => buildImage([rawRecord()], seed);
const folder = (name = "OLD ONE") => folderFromImage(image(2), name);
const io = () => ({ timing: fastTiming() });

/** A scanner's folders on the far end of a SerialLink. */
class FakeVScanner implements SerialLink {
  folders = new Map<number, Uint8Array>();
  log: Uint8Array[] = [];
  inMode = false;
  /** after a read, until the computer acknowledges it */
  awaitingAck = false;
  missEnters = 0;
  refuseWrite = false;
  corruptStored = false;
  private tx: Uint8Array = new Uint8Array();
  private writing: number | null = null;
  private incoming: Uint8Array[] = [];
  private incomingLength = 0;

  constructor(folders: Record<number, Uint8Array> = {}, private echo = false) {
    for (const [n, data] of Object.entries(folders)) this.folders.set(Number(n), data);
  }

  private send(...parts: Uint8Array[]) {
    this.tx = concat(this.tx, ...parts);
  }

  async write(data: Uint8Array): Promise<void> {
    const d = Uint8Array.from(data);
    this.log.push(d);
    if (this.echo) this.send(d);
    const ack = Uint8Array.of(6);
    const is = (other: Uint8Array) => toHex(d) === toHex(other);
    if (this.writing !== null) {
      this.incoming.push(d);
      this.incomingLength += d.length;
      if (this.incomingLength >= FOLDER_SIZE + 3) {
        const whole = concat(...this.incoming);
        const stored = whole.slice(1, -2);
        expect(toHex(whole)).toBe(toHex(folderDataFrame(stored)));
        if (this.corruptStored) stored[100]! ^= 0xff;
        this.folders.set(this.writing, stored);
        this.writing = null;
        this.send(ack);
      }
    } else if (is(folderEnterFrame())) {
      if (this.missEnters) this.missEnters--;
      else [this.inMode, this.awaitingAck] = [true, false];
    } else if (is(folderLeaveFrame())) {
      this.inMode = false;
    } else if (!this.inMode) {
      return;
    } else if (d.length === 1 && d[0] === 6) {
      this.awaitingAck = false;
    } else if (this.awaitingAck) {
      return; // ignores everything else, as the scanner does
    } else if (d.length === 1 && d[0] === 5) {
      this.send(ack);
    } else if (d[1] === 0x52) {
      const content = this.folders.get(d[2]! - 0x30) ?? new Uint8Array(FOLDER_SIZE).fill(0xff);
      const address = (d[3]! << 8) | d[4]!;
      const length = (d[5]! << 8) | d[6]!;
      this.send(ack, folderDataFrame(content.subarray(address, address + length)));
      this.awaitingAck = true;
    } else if (d[1] === 0x57) {
      if (this.refuseWrite) return;
      [this.writing, this.incoming, this.incomingLength] = [d[2]! - 0x30, [], 0];
      this.send(ack);
    } else if (d[1] === 0x45) {
      this.folders.delete(d[2]! - 0x30);
      this.send(ack);
    }
  }

  async read(): Promise<Uint8Array> {
    const out = this.tx.slice(0, 4096);
    this.tx = this.tx.slice(out.length);
    return out;
  }

  async discardInput(): Promise<void> {
    this.tx = new Uint8Array();
  }

  async close(): Promise<void> {}

  get sentWrite() {
    return this.log.some((d) => d[1] === 0x57);
  }
}

describe("V-Scanner known answers", () => {
  it("builds the request frames", () => {
    const f = vectors.frames;
    expect(toHex(folderEnterFrame())).toBe(f.enter);
    expect(toHex(folderLeaveFrame())).toBe(f.leave);
    for (const r of f.read) expect(toHex(folderReadFrame(r.folder, r.address, r.length))).toBe(r.hex);
    for (const w of f.write) expect(toHex(folderWriteFrame(w.folder, w.length))).toBe(w.hex);
    for (const e of f.erase) expect(toHex(folderEraseFrame(e.folder))).toBe(e.hex);
    for (const d of f.data) expect(toHex(folderDataFrame(fromHex(d.dataHex)))).toBe(d.hex);
    for (const n of f.badFolders) expect(() => folderLetter(n)).toThrow(RangeError);
  });

  it.each(vectors.headers as any[])("decodes a header: $case", (c) => {
    const header = parseFolderHeader(fromHex(c.hex))!;
    expect([header.name, header.writer, header.problems.length === 0]).toEqual([c.name, c.writer, c.ok]);
  });

  it("knows an empty folder", () => {
    expect(parseFolderHeader(fromHex(vectors.emptyHeader))).toBeNull();
  });

  it("maps between an image and a folder", () => {
    const m = vectors.mapping;
    const source = image();
    m.stored.forEach(([offset]: number[], i: number) => (source[offset!] = 0xa0 + i));
    const data = folderFromImage(source, "MAPPING");
    expect(data.length).toBe(m.size);
    expect(m.size).toBe(FOLDER_SIZE);
    m.stored.forEach(([, at]: number[], i: number) => expect(data[at!]).toBe(0xa0 + i));
    const back = imageFromFolder(data);
    expect(back.name).toBe("MAPPING");
    expect(back.image.length).toBe(IMAGE_SIZE);
    for (const [offset, byte] of m.notStored) expect(back.image[offset]).toBe(byte);
    for (const [a, b] of FOLDER_SEGMENTS) expect(toHex(back.image.subarray(a, b))).toBe(toHex(source.subarray(a, b)));
  });

  it("accepts and refuses names", () => {
    for (const name of vectors.names.accept) expect(parseFolderHeader(folderFromImage(image(), name))!.name).toBe(name);
    for (const name of vectors.names.reject) expect(() => folderFromImage(image(), name)).toThrow(RangeError);
  });

  it("rebuilds over a folder byte for byte", () => {
    const data = folder("KEEP ME");
    data[0] = 0x28; // as the scanner saves it
    data[17] = 0x01; // a name byte that does not show as itself
    const check = folderHeaderCheck(data);
    data.set([check & 0xff, check >> 8], 24);
    const { name, image: back } = imageFromFolder(data);
    expect(toHex(folderFromImage(back, name, data))).toBe(toHex(data));
  });

  it("refuses a damaged or empty folder and a short image", () => {
    const data = folder();
    data[24]! ^= 1;
    expect(() => imageFromFolder(data)).toThrow(ImageError);
    expect(() => imageFromFolder(new Uint8Array(FOLDER_SIZE).fill(0xff))).toThrow(ImageError);
    expect(() => folderFromImage(new Uint8Array(100), "SHORT")).toThrow(ImageError);
  });
});

describe("V-Scanner over the serial link", () => {
  it("lists and reads folders without touching main memory", async () => {
    const s = new FakeVScanner({ 3: folder("THIRD") });
    const opts = io();
    await inFolderMode(s, opts, async () => {
      const headers = await listFolders(s, opts);
      expect(headers.map((h) => h?.name ?? null)).toEqual([null, null, null, "THIRD", ...Array(17).fill(null)]);
      expect(await readFolder(s, 0, opts)).toBeNull();
      expect(toHex((await readFolder(s, 3, opts))!)).toBe(toHex(s.folders.get(3)!));
      expect(await readFolder(s, 3, opts)).not.toBeNull(); // acknowledged, so a second read is answered
    });
    expect(s.inMode).toBe(false);
    expect(toHex(s.log.at(-1)!)).toBe(toHex(folderLeaveFrame()));
    expect(s.log.some((d) => d[1] === 0x50)).toBe(false);
  });

  it("reads every folder in one session, handing each over as it is read", async () => {
    const s = new FakeVScanner({ 3: folder("THIRD"), 20: folder("LAST") });
    const opts = io();
    const seen: Array<[number, boolean]> = [];
    const started: number[] = [];
    const out = await inFolderMode(s, opts, () =>
      readAllFolders(s, { ...opts, onStart: (n) => started.push(n), onFolder: (n, c) => void seen.push([n, c !== null]) }),
    );
    expect(out).toHaveLength(FOLDER_COUNT);
    expect(started).toEqual(Array.from({ length: FOLDER_COUNT }, (_, n) => n));
    expect(seen.filter(([, full]) => full).map(([n]) => n)).toEqual([3, 20]);
    expect(toHex(out[3]!)).toBe(toHex(s.folders.get(3)!));
    expect(out[0]).toBeNull();
    expect(s.log.filter((d) => toHex(d) === toHex(folderEnterFrame()))).toHaveLength(1);
    expect(s.log.some((d) => d[1] === 0x50 || d[1] === 0x57 || d[1] === 0x45)).toBe(false); // reads only
  });

  it("stops between folders when asked and keeps what was read; a failing keeper ends the run", async () => {
    const s = new FakeVScanner({ 1: folder("ONE"), 5: folder("FIVE") });
    const opts = io();
    const kept = new Map<number, Uint8Array | null>();
    const out = await inFolderMode(s, opts, () =>
      readAllFolders(s, { ...opts, onFolder: (n, c) => void kept.set(n, c), stop: () => kept.size >= 3 }),
    );
    expect(out).toHaveLength(3);
    expect(toHex(kept.get(1)!)).toBe(toHex(s.folders.get(1)!));
    expect(kept.has(5)).toBe(false);
    const t = new FakeVScanner({ 0: folder("ZERO") });
    await expect(
      inFolderMode(t, opts, () => readAllFolders(t, { ...opts, onFolder: () => Promise.reject(new Error("disk full")) })),
    ).rejects.toThrow("disk full");
    expect(t.inMode).toBe(false);
  });

  it("keeps the outcome of the work when leaving fails, and leaves after giving up on entering", async () => {
    const failsToLeave = () => {
      const s = new FakeVScanner({ 0: folder("ZERO") });
      const write = s.write.bind(s);
      s.write = async (d) => {
        if (toHex(d) === toHex(folderLeaveFrame())) throw new Error("The device has been lost.");
        await write(d);
      };
      return s;
    };
    expect(await inFolderMode(failsToLeave(), io(), async () => "done")).toBe("done");
    await expect(inFolderMode(failsToLeave(), io(), () => Promise.reject(new Error("folder 3 may be incomplete")))).rejects.toThrow("folder 3 may be incomplete");
    const deaf = new FakeVScanner();
    deaf.missEnters = 1000;
    await expect(inFolderMode(deaf, io(), async () => "done")).rejects.toThrow(/did not answer/);
    expect(toHex(deaf.log.at(-1)!)).toBe(toHex(folderLeaveFrame()));
  });

  it("says the folder may be incomplete when the link fails while writing it", async () => {
    const s = new FakeVScanner();
    const write = s.write.bind(s);
    let sent = 0;
    s.write = async (d) => {
      if (d.length === 128 && ++sent > 10) throw new Error("The device has been lost.");
      await write(d);
    };
    await expect(safeWriteFolder(s, 3, image(), "NEW", { ...io(), skipBackup: true })).rejects.toThrow(/folder 3 .*may be incomplete/);
  });

  it("keeps trying while the scanner is not yet answering", async () => {
    const s = new FakeVScanner();
    s.missEnters = 6; // about what a real one needs just after leaving folder mode
    await enterFolderMode(s, io());
    expect(s.inMode).toBe(true);
    const deaf = new FakeVScanner();
    deaf.missEnters = FOLDER_ENTER_TRIES;
    await expect(enterFolderMode(deaf, io())).rejects.toThrow(TransportError);
  });

  it("copes with a cable that echoes", async () => {
    const s = new FakeVScanner({ 1: folder() }, true);
    const result = await safeWriteFolder(s, 1, image(), "NEW ONE", { ...io(), onBackup: () => {} });
    expect([result.status, result.replaced]).toEqual(["verified", "OLD ONE"]);
  });
});

describe("safeWriteFolder and safeEraseFolder", () => {
  it("needs a backup choice and a sound image", async () => {
    const s = new FakeVScanner();
    await expect(safeWriteFolder(s, 1, image(), "NEW", io())).rejects.toThrow(/no backup handler/);
    await expect(safeWriteFolder(s, 1, new Uint8Array(IMAGE_SIZE), "NEW", { ...io(), skipBackup: true }))
      .rejects.toThrow(ImageError);
    expect(s.log).toHaveLength(0);
  });

  it("writes into an empty folder", async () => {
    const s = new FakeVScanner();
    const backups: Uint8Array[] = [];
    const phases: string[] = [];
    const result = await safeWriteFolder(s, 4, image(), "NEW", {
      ...io(), onBackup: (b) => void backups.push(b), onPhase: (p) => void phases.push(p),
    });
    expect([result.status, result.replaced, backups.length]).toEqual(["verified", null, 0]);
    expect(phases).toEqual(["write", "verify"]);
    expect(toHex(s.folders.get(4)!)).toBe(toHex(folderFromImage(image(), "NEW")));
    expect(s.inMode).toBe(false);
  });

  it("backs up a folder before replacing it", async () => {
    const old = folder();
    const s = new FakeVScanner({ 2: old });
    const backups: Uint8Array[] = [];
    const asked: (string | null)[] = [];
    const result = await safeWriteFolder(s, 2, image(), "NEW", {
      ...io(),
      onBackup: (b) => void backups.push(b),
      confirm: ({ replaced }) => { asked.push(replaced); return true; },
    });
    expect(result.status).toBe("verified");
    expect(backups.map((b) => toHex(b))).toEqual([toHex(old)]);
    expect(asked).toEqual(["OLD ONE"]);
  });

  it("writes nothing when it should not", async () => {
    const old = folder();

    let s = new FakeVScanner({ 2: old });
    const canceled = await safeWriteFolder(s, 2, image(), "NEW", { ...io(), skipBackup: true, confirm: () => false });
    expect(canceled.status).toBe("canceled");
    expect(s.sentWrite).toBe(false);

    s = new FakeVScanner({ 2: old });
    const same = imageFromFolder(old).image;
    expect((await safeWriteFolder(s, 2, same, "OLD ONE", { ...io(), onBackup: () => {} })).status).toBe("unchanged");
    expect(s.sentWrite).toBe(false);

    s = new FakeVScanner({ 2: old });
    const failing = { ...io(), onBackup: () => { throw new Error("disk full"); } };
    await expect(safeWriteFolder(s, 2, image(), "NEW", failing)).rejects.toThrow("disk full");
    expect(s.sentWrite).toBe(false);
    expect(s.inMode).toBe(false);

    s = new FakeVScanner({ 2: old });
    s.refuseWrite = true;
    await expect(safeWriteFolder(s, 2, image(), "NEW", { ...io(), skipBackup: true }))
      .rejects.toThrow(/nothing was written/);
    expect(toHex(s.folders.get(2)!)).toBe(toHex(old));
    expect(s.inMode).toBe(false);
  });

  it("reports what the read-back showed", async () => {
    const s = new FakeVScanner();
    s.corruptStored = true;
    expect((await safeWriteFolder(s, 0, image(), "NEW", { ...io(), skipBackup: true })).status).toBe("mismatch");
    const other = new FakeVScanner();
    const opts = { ...io(), skipBackup: true, verify: false };
    expect((await safeWriteFolder(other, 0, image(), "NEW", opts)).status).toBe("unverified");
  });

  it("erases with a backup", async () => {
    const old = folder();
    const s = new FakeVScanner({ 7: old });
    const backups: Uint8Array[] = [];
    await expect(safeEraseFolder(s, 7, io())).rejects.toThrow(/no backup handler/);
    const canceled = await safeEraseFolder(s, 7, { ...io(), skipBackup: true, confirm: () => false });
    expect(canceled.status).toBe("canceled");
    expect(s.folders.has(7)).toBe(true);
    const result = await safeEraseFolder(s, 7, { ...io(), onBackup: (b) => void backups.push(b) });
    expect([result.status, result.replaced]).toEqual(["verified", "OLD ONE"]);
    expect(backups.map((b) => toHex(b))).toEqual([toHex(old)]);
    expect(s.folders.has(7)).toBe(false);
    expect((await safeEraseFolder(s, 7, { ...io(), skipBackup: true })).status).toBe("unchanged");
  });
});
