// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import { ImageError, safeUpload, toHex, TransportError } from "../src";
import { BLOCK_LEN, PSR500, frame } from "../src/radios/psr500";
import { FakeScanner, buildImage, fastTiming, rawRecord } from "./helpers";

const current = () => buildImage([rawRecord({ tag: "OLD" })], 1);
const wanted = () => buildImage([rawRecord({ tag: "NEW" })], 1);
const wroteBlocks = (s: FakeScanner) => s.writes.some((w) => w.length === BLOCK_LEN);
/** how many times the scanner was asked for its memory (a download request) */
const reads = (s: FakeScanner) => s.writes.filter((w) => toHex(w) === toHex(frame(0x50, Uint8Array.of(1)))).length;

describe("safeUpload", () => {
  it("backs up, writes and verifies", async () => {
    const s = new FakeScanner(current());
    const onBackup = vi.fn();
    const phases: string[] = [];
    const r = await safeUpload(PSR500, s, wanted(), { onBackup, timing: fastTiming(), onPhase: (p) => phases.push(p) });
    expect(r.status).toBe("verified");
    expect(r.changedBytes).toBeGreaterThan(0);
    expect(onBackup).toHaveBeenCalledOnce();
    expect(onBackup.mock.calls[0]![0]).toEqual(current());
    expect(s.memory).toEqual(wanted());
    expect(phases).toEqual(["backup", "write", "verify"]);
  });

  it("does nothing when the scanner already matches", async () => {
    const s = new FakeScanner(current());
    const r = await safeUpload(PSR500, s, current(), { onBackup: () => {}, timing: fastTiming() });
    expect(r.status).toBe("unchanged");
    expect(wroteBlocks(s)).toBe(false);
  });

  it("a failing backup callback aborts before anything is written", async () => {
    const s = new FakeScanner(current());
    await expect(
      safeUpload(PSR500, s, wanted(), { onBackup: () => { throw new Error("disk full"); }, timing: fastTiming() }),
    ).rejects.toThrow("disk full");
    expect(wroteBlocks(s)).toBe(false);
    expect(s.memory).toEqual(current());
  });

  it("a failed backup read aborts before anything is written", async () => {
    const s = new FakeScanner(current());
    s.failBlock = 5;
    const onBackup = vi.fn();
    await expect(safeUpload(PSR500, s, wanted(), { onBackup, timing: fastTiming() })).rejects.toThrow(TransportError);
    expect(onBackup).not.toHaveBeenCalled();
    expect(wroteBlocks(s)).toBe(false);
  });

  it("declining the confirmation writes nothing", async () => {
    const s = new FakeScanner(current());
    const r = await safeUpload(PSR500, s, wanted(), { onBackup: () => {}, confirm: () => false, timing: fastTiming() });
    expect(r.status).toBe("canceled");
    expect(wroteBlocks(s)).toBe(false);
  });

  it("refuses an unrecognized image without opening a conversation", async () => {
    const s = new FakeScanner(current());
    const bad = wanted();
    bad[0] = 9;
    await expect(safeUpload(PSR500, s, bad, { onBackup: () => {}, timing: fastTiming() })).rejects.toThrow(ImageError);
    expect(s.writes).toHaveLength(0);
  });

  it("reports a read-back mismatch", async () => {
    const s = new FakeScanner(current());
    s.postWriteCorruption = (m) => { m[0x1800 + 4] = m[0x1800 + 4]! ^ 0xff; };
    const r = await safeUpload(PSR500, s, wanted(), { onBackup: () => {}, timing: fastTiming() });
    expect(r.status).toBe("mismatch");
    expect(r.mismatchBytes).toBe(1);
  });

  it("skipBackup writes without reading the scanner first, and still reads it back", async () => {
    const s = new FakeScanner(current());
    const phases: string[] = [];
    const confirms: unknown[] = [];
    const r = await safeUpload(PSR500, s, wanted(), {
      skipBackup: true,
      timing: fastTiming(),
      onPhase: (p) => phases.push(p),
      confirm: (info) => (confirms.push(info.changedBytes), true),
    });
    expect(r.status).toBe("verified");
    expect(r.changedBytes).toBeNull();
    expect(confirms).toEqual([null]);
    expect(phases).toEqual(["write", "verify"]);
    expect(reads(s)).toBe(1); // only the read-back
    expect(s.memory).toEqual(wanted());
  });

  it("a normal upload reads twice: the backup and the read-back", async () => {
    const s = new FakeScanner(current());
    await safeUpload(PSR500, s, wanted(), { onBackup: () => {}, timing: fastTiming() });
    expect(reads(s)).toBe(2);
  });

  it("verify: false skips the read-back and reports the write as unverified, never verified", async () => {
    const s = new FakeScanner(current());
    const phases: string[] = [];
    const r = await safeUpload(PSR500, s, wanted(), { skipBackup: true, verify: false, timing: fastTiming(), onPhase: (p) => phases.push(p) });
    expect(r.status).toBe("unverified");
    expect(r.message).toMatch(/not read back/);
    expect(phases).toEqual(["write"]);
    expect(reads(s)).toBe(0); // no backup read, no read-back
    expect(s.memory).toEqual(wanted());
  });

  it("verify: false with a backup reads the scanner once (the backup)", async () => {
    const s = new FakeScanner(current());
    const r = await safeUpload(PSR500, s, wanted(), { onBackup: () => {}, verify: false, timing: fastTiming() });
    expect(r.status).toBe("unverified");
    expect(r.changedBytes).toBeGreaterThan(0);
    expect(reads(s)).toBe(1);
  });

  it("verify: false does not hide a bad write as success", async () => {
    const s = new FakeScanner(current());
    s.postWriteCorruption = (m) => { m[0x1800 + 4] = m[0x1800 + 4]! ^ 0xff; };
    const r = await safeUpload(PSR500, s, wanted(), { skipBackup: true, verify: false, timing: fastTiming() });
    expect(r.status).toBe("unverified"); // the corruption is exactly what goes unnoticed
    expect(r.status).not.toBe("verified");
  });

  /** a scanner whose cable comes loose after `blocks` blocks of a write */
  const unplugged = (blocks: number) => {
    const s = new FakeScanner(current());
    const [write, read] = [s.write.bind(s), s.read.bind(s)];
    let sent = 0;
    const lost = () => sent >= blocks;
    s.write = async (d) => {
      if (lost()) throw new Error("The device has been lost.");
      await write(d);
      if (d.length === BLOCK_LEN) sent++;
    };
    s.read = async (ms) => {
      if (lost()) throw new Error("The device has been lost.");
      return read(ms);
    };
    return s;
  };

  it("says the memory may be incomplete when the link fails partway through the write", async () => {
    const onBackup = vi.fn();
    const r = await safeUpload(PSR500, unplugged(100), wanted(), { onBackup, timing: fastTiming() });
    expect(r.status).toBe("incomplete");
    expect(r.message).toMatch(/block 101 of 511/);
    expect(r.message).toMatch(/may be incomplete.*or write the backup back/);
    expect(onBackup).toHaveBeenCalledOnce();
    const without = await safeUpload(PSR500, unplugged(100), wanted(), { skipBackup: true, timing: fastTiming() });
    expect(without.status).toBe("incomplete");
    expect(without.message).not.toMatch(/backup/);
  });

  it("is unverified, not failed, when the link fails after the last block", async () => {
    const r = await safeUpload(PSR500, unplugged(511), wanted(), { onBackup: () => {}, timing: fastTiming() });
    expect(r.status).toBe("unverified");
    expect(r.message).toMatch(/read-back failed/);
  });

  it("passes on a scanner that never got ready: nothing was written", async () => {
    const s = new FakeScanner(current());
    s.readyForUpload = false;
    await expect(safeUpload(PSR500, s, wanted(), { skipBackup: true, timing: fastTiming() })).rejects.toThrow(/nothing was written/);
  });

  it("refuses to run with neither a backup handler nor an explicit skip", async () => {
    const s = new FakeScanner(current());
    await expect(safeUpload(PSR500, s, wanted(), { timing: fastTiming() })).rejects.toThrow(/no backup handler/);
    expect(s.writes).toHaveLength(0);
  });

  it("skipBackup still declines on request and still reports a bad write", async () => {
    const a = new FakeScanner(current());
    const declined = await safeUpload(PSR500, a, wanted(), { skipBackup: true, confirm: () => false, timing: fastTiming() });
    expect(declined.status).toBe("canceled");
    expect(wroteBlocks(a)).toBe(false);
    const b = new FakeScanner(current());
    b.postWriteCorruption = (m) => { m[0x1800 + 4] = m[0x1800 + 4]! ^ 0xff; };
    const bad = await safeUpload(PSR500, b, wanted(), { skipBackup: true, timing: fastTiming() });
    expect(bad.status).toBe("mismatch");
  });
});
