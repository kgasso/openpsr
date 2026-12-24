// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Serial transport for GRE PSR-500-family scanners (docs/radios/psr500/protocol.md).
 */
import { concat, toHex } from "../../shared/bytes";
import { type Progress, type SerialLink, type Timing, TransportError, WriteInterruptedError, withTiming } from "../../shared/link";

export const STX = 0x02;
export const ETX = 0x03;

export const DEFAULT_BAUD = 115200; // 8N1, no flow control, DTR and RTS asserted
export const BLOCK_SYNC = Uint8Array.of(0x55, 0x55);
export const BLOCK_DATA = 128;
export const BLOCK_LEN = 2 + BLOCK_DATA + 2;
export const EXPECTED_BLOCKS = 511;
export const IMAGE_SIZE = EXPECTED_BLOCKS * BLOCK_DATA; // 65,408

export const CODE_STATUS = 0x41; // 'A'
export const CODE_LCD = 0x4c; // 'L'
export const CODE_CLONE = 0x43; // 'C'
export const CODE_PROGRAM = 0x50; // 'P'
export const BYTE_E = 0x45; // 'E'

export const STATUS_FIELDS = [
  "mode", "sq", "battL", "battH", "rssiL", "rssiH", "zmL", "zmH",
  "ledR", "ledG", "ledB", "freq0", "freq1", "freq2", "freq3", "rxMode",
] as const;

function indexOfSeq(buf: Uint8Array, seq: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= buf.length - seq.length; i++) {
    for (let j = 0; j < seq.length; j++) if (buf[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}

// -------------------------------------------------------------------- frames

/** RCIP frame: STX code data ETX sum, sum = (code + data + ETX) & 0xFF. */
export function frame(code: number, data: Uint8Array = new Uint8Array()): Uint8Array {
  const body = concat(Uint8Array.of(code), data, Uint8Array.of(ETX));
  const sum = body.reduce((a, v) => a + v, 0) & 0xff;
  return concat(Uint8Array.of(STX), body, Uint8Array.of(sum));
}

/** Locate `STX code <dataLen bytes> ETX sum` in buf. */
export function findFrame(
  buf: Uint8Array,
  code: number,
  dataLen: number,
): { data: Uint8Array; checksumOk: boolean } | null {
  const total = 1 + 1 + dataLen + 1 + 1;
  const head = Uint8Array.of(STX, code);
  let i = indexOfSeq(buf, head);
  while (i !== -1) {
    const f = buf.subarray(i, i + total);
    if (f.length === total && f[f.length - 2] === ETX) {
      let sum = 0;
      for (let k = 1; k < f.length - 1; k++) sum += f[k]!;
      return { data: f.slice(2, 2 + dataLen), checksumOk: (sum & 0xff) === f[f.length - 1] };
    }
    i = indexOfSeq(buf, head, i + 1);
  }
  return null;
}

export type Status = Record<(typeof STATUS_FIELDS)[number], number> & { freqRaw: number };

/** Decode the 16 status bytes. The frequency is little-endian, in Hz. */
export function parseStatus(data: Uint8Array): Status {
  if (data.length !== 16) throw new Error(`status payload must be 16 bytes, got ${data.length}`);
  const out = {} as Status;
  STATUS_FIELDS.forEach((name, i) => {
    out[name] = data[i]!;
  });
  out.freqRaw = (data[11]! | (data[12]! << 8) | (data[13]! << 16) | (data[14]! << 24)) >>> 0;
  return out;
}

/** Display codes outside ASCII, and the plain character that stands in for each in `text`. */
export const LCD_MARKS: Readonly<Record<number, string>> = {
  0xf6: ">", // arrow pointing right
  0xf7: "<", // arrow pointing left
  0xcd: ".", // small square: a scan list that is not enabled
};

export interface Lcd {
  /** 64 characters, 4 rows of 16; LCD_MARKS stand in for the scanner's own marks, "?" for anything else. */
  text: string;
  /** The same 64 characters as sent. */
  bytes: Uint8Array;
  icons: [number, number];
}

/** 64 display characters (4 rows of 16) plus two icon bytes. */
export function parseLcd(data: Uint8Array): Lcd {
  if (data.length !== 66) throw new Error(`LCD payload must be 66 bytes, got ${data.length}`);
  let text = "";
  for (let i = 0; i < 64; i++) {
    const c = data[i]!;
    text += c >= 32 && c < 127 ? String.fromCharCode(c) : (LCD_MARKS[c] ?? "?");
  }
  return { text, bytes: data.slice(0, 64), icons: [data[64]!, data[65]!] };
}

// -------------------------------------------------------------------- blocks

/** 16-bit block check: 0xFFFF minus the byte sum of the 128 data bytes. */
export function blockCheck(data: Uint8Array): number {
  let sum = 0;
  for (const v of data) sum += v;
  return (0xffff - sum) & 0xffff;
}

/** Split an image into 511 wire blocks (`55 55 | 128 data | check`). */
export function buildBlocks(image: Uint8Array): Uint8Array[] {
  if (image.length !== IMAGE_SIZE) {
    throw new Error(`image must be ${IMAGE_SIZE} bytes, got ${image.length}`);
  }
  const out: Uint8Array[] = [];
  for (let n = 0; n < EXPECTED_BLOCKS; n++) {
    const d = image.subarray(n * BLOCK_DATA, (n + 1) * BLOCK_DATA);
    const c = blockCheck(d);
    out.push(concat(BLOCK_SYNC, d, Uint8Array.of(c >> 8, c & 0xff)));
  }
  return out;
}

/**
 * Reassemble a download stream. Resyncs on 55 55 after a damaged block; bad
 * blocks are zero-filled so later offsets stay correct. Callers must treat
 * bad > 0 as a failed transfer.
 */
export function parseBlocks(raw: Uint8Array): { image: Uint8Array; good: number; bad: number } {
  const parts: Uint8Array[] = [];
  let good = 0;
  let bad = 0;
  let i = indexOfSeq(raw, BLOCK_SYNC);
  while (i !== -1 && i + BLOCK_LEN <= raw.length) {
    const blk = raw.subarray(i, i + BLOCK_LEN);
    const data = blk.subarray(2, 2 + BLOCK_DATA);
    const check = (blk[BLOCK_LEN - 2]! << 8) | blk[BLOCK_LEN - 1]!;
    if (blk[0] === 0x55 && blk[1] === 0x55 && check === blockCheck(data)) {
      parts.push(data);
      good++;
      i += BLOCK_LEN;
    } else {
      parts.push(new Uint8Array(BLOCK_DATA));
      bad++;
      i = indexOfSeq(raw, BLOCK_SYNC, i + BLOCK_LEN);
    }
  }
  return { image: concat(...parts), good, bad };
}

// ------------------------------------------------------------------ commands

/**
 * Send `pkt` and collect the reply, stripping local echo if the cable echoes. Stops as
 * soon as `done` accepts what has arrived; otherwise after `waitMs`, or once enough
 * bytes for an echo and the reply are in.
 */
export async function transact(
  link: SerialLink,
  pkt: Uint8Array,
  expectLen: number,
  waitMs = 1000,
  timing?: Partial<Timing>,
  done?: (received: Uint8Array) => boolean,
): Promise<{ data: Uint8Array; echoed: boolean }> {
  const t = withTiming(timing);
  await link.discardInput();
  await link.write(pkt);
  let buf: Uint8Array = new Uint8Array();
  const end = t.now() + waitMs;
  while (t.now() < end && buf.length < expectLen + pkt.length && !done?.(buf)) {
    buf = concat(buf, await link.read(Math.min(50, Math.max(1, end - t.now()))));
  }
  const echoed = buf.length >= pkt.length && pkt.every((v, i) => buf[i] === v);
  return { data: echoed ? buf.slice(pkt.length) : buf, echoed };
}

/** Send a request and return the data of its reply, as soon as one with a good checksum is in. */
async function request(
  link: SerialLink,
  code: number,
  dataLen: number,
  waitMs: number,
  timing?: Partial<Timing>,
): Promise<Uint8Array | null> {
  const whole = (received: Uint8Array) => findFrame(received, code, dataLen)?.checksumOk === true;
  const { data } = await transact(link, frame(code), dataLen + 4, waitMs, timing, whole);
  const f = findFrame(data, code, dataLen);
  return f && f.checksumOk ? f.data : null;
}

/** Get Status. Returns null if there is no valid reply. */
export async function getStatus(link: SerialLink, timing?: Partial<Timing>): Promise<Status | null> {
  const data = await request(link, CODE_STATUS, 16, 1000, timing);
  return data && parseStatus(data);
}

export async function getLcd(link: SerialLink, timing?: Partial<Timing>): Promise<Lcd | null> {
  const data = await request(link, CODE_LCD, 66, 1000, timing);
  return data && parseLcd(data);
}

/** Poll Get Status until the scanner answers (e.g. after an upload). */
export async function waitForScanner(
  link: SerialLink,
  timeoutMs = 20000,
  timing?: Partial<Timing>,
): Promise<boolean> {
  const t = withTiming(timing);
  const end = t.now() + timeoutMs;
  while (t.now() < end) {
    if (await request(link, CODE_STATUS, 16, 500, timing)) return true;
    await t.sleep(500);
  }
  return false;
}

/**
 * Download the memory image (scanner in its normal scan/hold state).
 * Throws TransportError unless exactly 511 good blocks arrive.
 */
export async function readImage(
  link: SerialLink,
  opts: { onProgress?: Progress; timing?: Partial<Timing> } = {},
): Promise<Uint8Array> {
  const t = withTiming(opts.timing);
  await link.discardInput();
  await link.write(frame(CODE_CLONE, Uint8Array.of(0x00)));
  await t.sleep(t.frameGapMs);
  await link.write(frame(CODE_PROGRAM, Uint8Array.of(0x01)));
  await t.sleep(t.frameGapMs);
  await link.write(Uint8Array.of(BYTE_E));

  const want = EXPECTED_BLOCKS * BLOCK_LEN;
  const chunks: Uint8Array[] = [];
  let have = 0;
  const start = t.now();
  let last = start;
  for (;;) {
    const chunk = await link.read(50);
    const now = t.now();
    if (chunk.length) {
      chunks.push(chunk);
      have += chunk.length;
      last = now;
      opts.onProgress?.(Math.min(have, want), want);
      if (have >= want) {
        const r = parseBlocks(concat(...chunks));
        if (r.good === EXPECTED_BLOCKS && r.bad === 0) return r.image; // complete; no need to wait for idle
      }
    } else if ((have > 0 && now - last > t.idleMs) || (have === 0 && now - start > t.firstByteTimeoutMs)) {
      break;
    }
  }
  if (have === 0) {
    throw new TransportError(
      "no data from the scanner. Check the crossover cable with 'status' first; " +
        "the scanner must be on its normal scan/hold screen, not a clone menu.",
    );
  }
  const { image, good, bad } = parseBlocks(concat(...chunks));
  if (good !== EXPECTED_BLOCKS || bad) {
    throw new TransportError(
      `download incomplete: ${good} good / ${bad} bad blocks (expected ${EXPECTED_BLOCKS} good)`,
    );
  }
  return image;
}

/**
 * Upload a memory image. Does NOT back up or verify: use `safeUpload`
 * (upload.ts), which does backup, write, read-back verify.
 *
 * Nothing is written unless the scanner answers 'E' (ready) in time.
 */
export async function writeImage(
  link: SerialLink,
  image: Uint8Array,
  opts: { onProgress?: Progress; timing?: Partial<Timing> } = {},
): Promise<void> {
  const t = withTiming(opts.timing);
  const blocks = buildBlocks(image); // size check happens before touching the radio
  await link.discardInput();
  await link.write(frame(CODE_CLONE, Uint8Array.of(0x00)));
  await t.sleep(t.frameGapMs);
  await link.write(frame(CODE_PROGRAM, Uint8Array.of(0x03)));

  let ready = false;
  let got: Uint8Array = new Uint8Array();
  const end = t.now() + t.readyTimeoutMs;
  while (t.now() < end && !ready) {
    const chunk = await link.read(Math.min(50, Math.max(1, end - t.now())));
    got = concat(got, chunk);
    ready = got.includes(BYTE_E);
  }
  if (!ready) {
    throw new TransportError(
      `scanner didn't say ready (got ${toHex(got, " ") || "nothing"}); nothing was written`,
    );
  }
  for (let n = 0; n < blocks.length; n++) {
    const t0 = t.now();
    try {
      await link.write(blocks[n]!);
    } catch (e) {
      throw new WriteInterruptedError(`the link failed at block ${n + 1} of ${blocks.length} (${(e as Error).message})`);
    }
    const rest = t.uploadGapMs - (t.now() - t0);
    if (rest > 0) await t.sleep(rest);
    opts.onProgress?.(n + 1, blocks.length);
  }
}
