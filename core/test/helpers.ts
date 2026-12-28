// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { type SerialLink, concat, fromHex, toHex } from "../src";
import { BLOCK_LEN, BYTE_E, IMAGE_SIZE, buildBlocks, frame, repairChecksum } from "../src/radios/psr500";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function loadVectors<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(ROOT, "spec", "vectors", "psr500", `${name}.json`), "utf-8"));
}

/** Deterministic pseudo-random bytes (mulberry32). */
export function randomBytes(n: number, seed: number): Uint8Array {
  let a = seed >>> 0;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = ((t ^ (t >>> 14)) >>> 0) & 0xff;
  }
  return out;
}

/** Synthetic scanner image: header, free table, seeded filler, given records in use, and the right settings checksum. */
export function buildImage(records: Uint8Array[], seed = 1): Uint8Array {
  const img = randomBytes(IMAGE_SIZE, seed);
  img.set(fromHex("01 05 3f 00 00 00 00 10 05 10"), 0);
  for (let n = 0; n < 0x740; n++) img.set([0xff, 0xff], 0x980 + 2 * n);
  records.forEach((r, n) => {
    img.set([0xff, 0x0f], 0x980 + 2 * n);
    img.set(r, 0x1800 + 32 * n);
  });
  repairChecksum(img);
  return img;
}

/** Record laid out by hand from docs/radios/psr500/memory-map.md (does not use the codec). */
export function rawRecord(o: {
  tag?: string; freqHz?: number; listsLo?: number; listsHi?: number; flagsA?: number;
  alert?: number; delay?: number; modeSq?: number; sqVal?: number;
} = {}): Uint8Array {
  const r = new Uint8Array(32);
  const f = (o.freqHz ?? 146_520_000) / 625;
  r[0] = (o.listsLo ?? 1) >> 8; r[1] = (o.listsLo ?? 1) & 0xff;
  r[2] = (o.listsHi ?? 0) >> 8; r[3] = (o.listsHi ?? 0) & 0xff;
  const tag = (o.tag ?? "TEST").padEnd(16, " ");
  for (let i = 0; i < 16; i++) r[4 + i] = tag.charCodeAt(i);
  r[0x15] = o.flagsA ?? 0x42; r[0x16] = o.alert ?? 0; r[0x17] = o.delay ?? 0x14;
  r[0x1a] = f & 0xff; r[0x1b] = (f >> 8) & 0xff; r[0x1c] = (f >> 16) & 0xff;
  r[0x1d] = o.modeSq ?? 0x83;
  r[0x1e] = (o.sqVal ?? 0) & 0xff; r[0x1f] = (o.sqVal ?? 0) >> 8;
  return r;
}

/** In-memory scanner on the far end of a SerialLink. */
export class FakeScanner implements SerialLink {
  memory: Uint8Array;
  /** set false to make the scanner never answer 'E' to an upload request */
  readyForUpload = true;
  /** corrupt the first byte of this block when answering a download */
  failBlock: number | null = null;
  /** ignore everything (dead cable) */
  silent = false;
  /** log of every write, for asserting nothing was sent */
  writes: Uint8Array[] = [];
  /** applied to memory after an upload, to simulate a bad write */
  postWriteCorruption?: (m: Uint8Array) => void;
  /** key codes received */
  keys: number[] = [];
  /** for each key received, whether the F icon was lit at that moment */
  keySawFunc: boolean[] = [];
  funcLit = false;
  /** receive keys but do nothing with them */
  ignoreKeys = false;
  /** screen requests answered before a pressed FUNC lights the F icon */
  funcDelay = 0;
  private funcPending: number | null = null;

  private tx: Uint8Array = new Uint8Array();
  private mode: "send" | "recv" | null = null;
  private rx: Uint8Array[] = [];

  constructor(memory: Uint8Array) {
    this.memory = Uint8Array.from(memory);
  }

  async write(data: Uint8Array): Promise<void> {
    this.writes.push(Uint8Array.from(data));
    if (this.silent) return;
    const hex = toHex(data);
    if (hex === toHex(frame(0x50, Uint8Array.of(1)))) this.mode = "send";
    else if (hex === toHex(frame(0x50, Uint8Array.of(3)))) {
      this.mode = "recv";
      this.rx = [];
      if (this.readyForUpload) this.tx = concat(this.tx, Uint8Array.of(BYTE_E));
    } else if (hex === toHex(frame(0x41))) {
      this.tx = concat(this.tx, frame(0x41, new Uint8Array(16)));
    } else if (hex === toHex(frame(0x4c))) {
      if (this.funcPending !== null && this.funcPending-- <= 0) {
        this.funcLit = true;
        this.funcPending = null;
      }
      const screen = new Uint8Array(66).fill(0x20, 0, 64);
      screen[65] = this.funcLit ? 0x41 : 0x40;
      this.tx = concat(this.tx, frame(0x4c, screen));
    } else if (data.length === 5 && data[1] === 0x4b) {
      this.keys.push(data[2]!);
      this.keySawFunc.push(this.funcLit);
      if (this.ignoreKeys) return;
      if (data[2] === 1 && !this.funcLit) this.funcPending = this.funcDelay;
      else this.funcLit = false;
    } else if (data.length === 1 && data[0] === BYTE_E && this.mode === "send") {
      const blocks = buildBlocks(this.memory);
      if (this.failBlock !== null) {
        const b = blocks[this.failBlock]!;
        b[5] = b[5]! ^ 0xff;
      }
      this.tx = concat(this.tx, ...blocks);
      this.mode = null;
    } else if (this.mode === "recv" && data.length === BLOCK_LEN) {
      this.rx.push(Uint8Array.from(data.subarray(2, 130)));
      if (this.rx.length === 511) {
        this.memory = concat(...this.rx);
        this.postWriteCorruption?.(this.memory);
        this.mode = null;
      }
    }
  }

  async read(_timeoutMs: number): Promise<Uint8Array> {
    const out = this.tx.slice(0, 4096);
    this.tx = this.tx.slice(out.length);
    return out;
  }

  async discardInput(): Promise<void> {
    this.tx = new Uint8Array();
  }

  async close(): Promise<void> {}
}

/** Timing with no real waiting; a virtual clock advances by the sleeps and reads. */
export function fastTiming() {
  let clock = 0;
  return {
    sleep: async (ms: number) => { clock += ms; },
    now: () => (clock += 1),
    frameGapMs: 0, uploadGapMs: 0, readyTimeoutMs: 100, idleMs: 100, firstByteTimeoutMs: 100,
  };
}
