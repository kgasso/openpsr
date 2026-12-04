// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { TransportError, concat } from "../src";
import {
  BLOCK_LEN,
  IMAGE_SIZE,
  buildBlocks,
  findFrame,
  frame,
  getStatus,
  parseBlocks,
  parseLcd,
  parseStatus,
  readImage,
  writeImage,
} from "../src/radios/psr500";
import { FakeScanner, fastTiming, randomBytes } from "./helpers";

const img = () => randomBytes(IMAGE_SIZE, 7);

describe("frames", () => {
  it("findFrame handles noise and bad checksums", () => {
    const reply = frame(0x41, Uint8Array.from({ length: 16 }, (_, i) => i));
    const ok = findFrame(concat(Uint8Array.of(0x99, 0x98), reply, Uint8Array.of(0)), 0x41, 16);
    expect(ok?.checksumOk).toBe(true);
    expect(Array.from(ok!.data)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    const bad = Uint8Array.from(reply);
    bad[bad.length - 1]! ^= 0xff;
    expect(findFrame(bad, 0x41, 16)?.checksumOk).toBe(false);
    expect(findFrame(Uint8Array.of(2, 0x41, 3), 0x41, 16)).toBeNull();
  });

  it("parses status and LCD", () => {
    const st = parseStatus(Uint8Array.from({ length: 16 }, (_, i) => i));
    expect(st.freqRaw).toBe(11 | (12 << 8) | (13 << 16) | (14 << 24));
    expect(() => parseStatus(new Uint8Array(3))).toThrow();
    const lcd = parseLcd(concat(new Uint8Array(64).fill(65), Uint8Array.of(1, 2)));
    expect(lcd.text).toBe("A".repeat(64));
    expect(lcd.icons).toEqual([1, 2]);
  });
});

describe("blocks", () => {
  it("round trips", () => {
    const image = img();
    const blocks = buildBlocks(image);
    expect(blocks).toHaveLength(511);
    expect(blocks.every((b) => b.length === BLOCK_LEN)).toBe(true);
    const r = parseBlocks(concat(...blocks));
    expect([r.good, r.bad]).toEqual([511, 0]);
    expect(r.image).toEqual(image);
  });

  it("flags damage, zero-fills it, keeps offsets", () => {
    const image = img();
    const blocks = buildBlocks(image);
    blocks[10]![50]! ^= 0xff;
    const r = parseBlocks(concat(...blocks));
    expect([r.good, r.bad]).toEqual([510, 1]);
    expect(r.image.slice(1280, 1408)).toEqual(new Uint8Array(128));
    expect(r.image.slice(1408)).toEqual(image.slice(1408));
  });

  it("rejects wrong image size", () => {
    expect(() => buildBlocks(new Uint8Array(100))).toThrow();
  });
});

describe("against a fake scanner", () => {
  it("getStatus", async () => {
    const s = new FakeScanner(img());
    expect(await getStatus(s, fastTiming())).not.toBeNull();
    s.silent = true;
    expect(await getStatus(s, fastTiming())).toBeNull();
  });

  it("readImage returns the scanner memory", async () => {
    const image = img();
    expect(await readImage(new FakeScanner(image), { timing: fastTiming() })).toEqual(image);
  });

  it("readImage reports progress", async () => {
    const seen: number[] = [];
    await readImage(new FakeScanner(img()), { timing: fastTiming(), onProgress: (d) => seen.push(d) });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.at(-1)).toBe(511 * BLOCK_LEN);
  });

  it("readImage: silent scanner", async () => {
    const s = new FakeScanner(img());
    s.silent = true;
    await expect(readImage(s, { timing: fastTiming() })).rejects.toThrow(/no data/);
  });

  it("readImage: a damaged block fails the download", async () => {
    const s = new FakeScanner(img());
    s.failBlock = 100;
    await expect(readImage(s, { timing: fastTiming() })).rejects.toThrow(TransportError);
  });

  it("writeImage delivers the image", async () => {
    const s = new FakeScanner(new Uint8Array(IMAGE_SIZE));
    const image = img();
    await writeImage(s, image, { timing: fastTiming() });
    expect(s.memory).toEqual(image);
  });

  it("writeImage: scanner not ready writes no blocks", async () => {
    const s = new FakeScanner(new Uint8Array(IMAGE_SIZE));
    s.readyForUpload = false;
    await expect(writeImage(s, img(), { timing: fastTiming() })).rejects.toThrow(/nothing was written/);
    expect(s.writes.every((w) => w.length < BLOCK_LEN)).toBe(true);
  });

  it("writeImage: wrong size is rejected before touching the radio", async () => {
    const s = new FakeScanner(new Uint8Array(IMAGE_SIZE));
    await expect(writeImage(s, new Uint8Array(10))).rejects.toThrow();
    expect(s.writes).toHaveLength(0);
  });
});
