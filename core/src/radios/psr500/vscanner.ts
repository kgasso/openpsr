// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * V-Scanner folders: the 21 saved copies of memory a scanner keeps beside its own.
 *
 * Everything here was learned from USB captures of the serial wire traffic
 * (docs/radios/psr500/protocol.md, "V-Scanner folders"). Loading a folder into the
 * scanner's memory is done on its keys; there is no command for it here.
 *
 * A folder is a 26-byte header (one byte whose meaning is unknown, FF, a 16
 * character name, three segment lengths and a sum of the first 24 bytes) followed
 * by three parts of a memory image. The Python module (vscanner.py) behaves the
 * same way.
 */
import { concat } from "../../shared/bytes";
import { ImageError } from "../../shared/errors";
import { type Progress, type SerialLink, type Timing, TransportError, WriteInterruptedError, withTiming } from "../../shared/link";
import { imageFaults } from "./checks";
import { HEADER_MAGIC, validateImage } from "./image";
import { CODE_CLONE, ETX, IMAGE_SIZE, STX, frame } from "./transport";

export const FOLDER_COUNT = 21;
export const FOLDER_NAME_LENGTH = 16;
export const FOLDER_HEADER_SIZE = 26;
export const FOLDER_SIZE = 64781;
/** The parts of a memory image that a folder holds, in order, as [start, end). */
export const FOLDER_SEGMENTS: ReadonlyArray<readonly [number, number]> = [
  [0x0002, 0x06fd],
  [0x0980, 0x17f8],
  [0x1800, IMAGE_SIZE],
];
/** Header bytes 18-23: three little-endian lengths, the same in every folder seen. */
const LENGTHS = Uint8Array.of(0xfb, 0x06, 0x78, 0x0e, 0x80, 0xe7);
/**
 * First header byte of a new folder. Folders written from a computer held 0x11 and one the
 * scanner saved itself held 0x28; the scanner loaded both. Its meaning is unknown.
 */
export const FOLDER_WRITER_BYTE = 0x11;

const ENQ = 0x05;
const ACK = 0x06;

/**
 * After leaving folder mode the scanner stays silent for 5 to 6 seconds (measured), so keep
 * asking for longer than that: each try takes about 1.2 seconds.
 */
export const FOLDER_ENTER_TRIES = 12;
const ENTER_WAIT_MS = 1000;
const ACK_WAIT_MS = 3000;
const REPLY_WAIT_MS = 3000; // for the first byte of a read reply
const IDLE_MS = 1000; // a reply that stops this long is over
const STORE_WAIT_MS = 15000; // for the acknowledgment of a written folder
const CHUNK = 128;

// -------------------------------------------------------------------- frames

/** The byte that names a folder in a request: '0' for folder 0, and so on. */
export function folderLetter(folder: number): number {
  if (!Number.isInteger(folder) || folder < 0 || folder >= FOLDER_COUNT) {
    throw new RangeError(`folder must be 0..${FOLDER_COUNT - 1}, got ${folder}`);
  }
  return 0x30 + folder;
}

const be16 = (v: number) => [(v >> 8) & 0xff, v & 0xff];

export const folderEnterFrame = () => frame(0x5a, Uint8Array.of(1)); // 'Z'
export const folderLeaveFrame = () => frame(0x5a, Uint8Array.of(0));
export const folderReadFrame = (folder: number, address: number, length: number) =>
  frame(0x52, Uint8Array.of(folderLetter(folder), ...be16(address), ...be16(length))); // 'R'
export const folderWriteFrame = (folder: number, length: number) =>
  frame(0x57, Uint8Array.of(folderLetter(folder), ...be16(length))); // 'W'
export const folderEraseFrame = (folder: number) => frame(0x45, Uint8Array.of(folderLetter(folder))); // 'E'

function byteSum(data: Uint8Array): number {
  let sum = 0;
  for (const v of data) sum += v;
  return sum;
}

/** Folder bytes as sent either way: STX data ETX sum, sum = (data + ETX) & 0xFF. */
export function folderDataFrame(data: Uint8Array): Uint8Array {
  return concat(Uint8Array.of(STX), data, Uint8Array.of(ETX, (byteSum(data) + ETX) & 0xff));
}

// -------------------------------------------------------------------- format

export interface FolderHeader {
  name: string;
  /** the first byte */
  writer: number;
  /** empty when the header is one this code understands */
  problems: string[];
}

export function folderHeaderCheck(header: Uint8Array): number {
  return byteSum(header.subarray(0, 24)) & 0xffff;
}

/** Decode the first 26 bytes of a folder; null for an empty folder (all FF). */
export function parseFolderHeader(data: Uint8Array): FolderHeader | null {
  if (data.length < FOLDER_HEADER_SIZE) {
    throw new Error(`a folder header is ${FOLDER_HEADER_SIZE} bytes, got ${data.length}`);
  }
  const head = data.subarray(0, FOLDER_HEADER_SIZE);
  if (head.every((v) => v === 0xff)) return null;
  const problems: string[] = [];
  if (head[1] !== 0xff) problems.push("the second header byte is not FF");
  if (!LENGTHS.every((v, i) => head[18 + i] === v)) problems.push("the folder's part lengths are not the known ones");
  if ((head[24]! | (head[25]! << 8)) !== folderHeaderCheck(head)) problems.push("the header check does not match");
  let name = "";
  for (const v of head.subarray(2, 2 + FOLDER_NAME_LENGTH)) name += v >= 32 && v < 127 ? String.fromCharCode(v) : "?";
  return { name: name.replace(/ +$/, ""), writer: head[0]!, problems };
}

function encodeFolderName(name: string): Uint8Array {
  if (!name.replace(/ /g, "")) throw new RangeError("a folder needs a name");
  if (name.length > FOLDER_NAME_LENGTH || !/^[ -~]*$/.test(name)) {
    throw new RangeError(`a folder name is up to ${FOLDER_NAME_LENGTH} plain ASCII characters, got "${name}"`);
  }
  return Uint8Array.from(name.padEnd(FOLDER_NAME_LENGTH, " "), (c) => c.charCodeAt(0));
}

/**
 * Build a folder from a memory image. With `base` (a folder), its first two bytes are kept,
 * and so is its name field when `name` is the name it already shows.
 */
export function folderFromImage(image: Uint8Array, name: string, base?: Uint8Array): Uint8Array {
  const problems = validateImage(image);
  if (problems.length) throw new ImageError(problems.join("; "));
  const old = base ? parseFolderHeader(base) : null;
  const field = old && old.name === name ? base!.slice(2, 2 + FOLDER_NAME_LENGTH) : encodeFolderName(name);
  const first = old ? base!.slice(0, 2) : Uint8Array.of(FOLDER_WRITER_BYTE, 0xff);
  const head = concat(first, field, LENGTHS);
  const check = folderHeaderCheck(head);
  return concat(head, Uint8Array.of(check & 0xff, check >> 8), ...FOLDER_SEGMENTS.map(([a, b]) => image.subarray(a, b)));
}

/** The name and memory image of a folder. The bytes a folder does not hold are set to FF. */
export function imageFromFolder(folder: Uint8Array): { name: string; image: Uint8Array } {
  if (folder.length !== FOLDER_SIZE) throw new ImageError(`a folder is ${FOLDER_SIZE} bytes, got ${folder.length}`);
  const header = parseFolderHeader(folder);
  if (!header) throw new ImageError("the folder is empty");
  if (header.problems.length) throw new ImageError(header.problems.join("; "));
  const image = new Uint8Array(IMAGE_SIZE).fill(0xff);
  image.set(HEADER_MAGIC, 0);
  let at = FOLDER_HEADER_SIZE;
  for (const [start, end] of FOLDER_SEGMENTS) {
    image.set(folder.subarray(at, at + end - start), start);
    at += end - start;
  }
  return { name: header.name, image };
}

// -------------------------------------------------------------------- serial

export interface FolderIo {
  timing?: Partial<Timing>;
  onProgress?: Progress;
}

const startsWith = (data: Uint8Array, head: Uint8Array) =>
  data.length >= head.length && head.every((v, i) => data[i] === v);

/** Collect `count` bytes of reply to `sent`, skipping a cable's echo of it. Short on timeout. */
async function receive(
  link: SerialLink,
  count: number,
  sent: Uint8Array,
  firstWaitMs: number,
  idleMs: number,
  t: Timing,
  onProgress?: Progress,
): Promise<Uint8Array> {
  let got = new Uint8Array(sent.length + count + 4096);
  let length = 0;
  const start = t.now();
  let last = start;
  for (;;) {
    const all = got.subarray(0, length);
    let body = all;
    if (startsWith(all, sent)) body = all.subarray(sent.length);
    else if (startsWith(sent, all)) body = all.subarray(0, 0); // still only the echo, perhaps
    if (onProgress && body.length) onProgress(Math.min(body.length, count), count);
    if (body.length >= count) return body.slice(0, count);
    const chunk = await link.read(50);
    const now = t.now();
    if (chunk.length) {
      if (length + chunk.length > got.length) {
        const bigger = new Uint8Array(2 * (length + chunk.length));
        bigger.set(got.subarray(0, length));
        got = bigger;
      }
      got.set(chunk, length);
      length += chunk.length;
      last = now;
    } else if ((length > 0 && now - last > idleMs) || (length === 0 && now - start > firstWaitMs)) {
      return body.slice();
    }
  }
}

async function acknowledged(link: SerialLink, sent: Uint8Array, waitMs: number, t: Timing): Promise<boolean> {
  await link.discardInput();
  await link.write(sent);
  const reply = await receive(link, 1, sent, waitMs, waitMs, t);
  return reply[0] === ACK;
}

/** Put the scanner in folder mode, retrying while it is not yet answering. */
export async function enterFolderMode(link: SerialLink, io: FolderIo = {}): Promise<void> {
  const t = withTiming(io.timing);
  await link.discardInput();
  await link.write(frame(CODE_CLONE, Uint8Array.of(0x00)));
  await t.sleep(t.frameGapMs);
  for (let i = 0; i < FOLDER_ENTER_TRIES; i++) {
    await link.write(folderEnterFrame());
    await t.sleep(t.frameGapMs);
    if (await acknowledged(link, Uint8Array.of(ENQ), ENTER_WAIT_MS, t)) return;
  }
  throw new TransportError(
    "the scanner did not answer. Check the cable first; the scanner must be on its normal scan/hold screen.",
  );
}

export async function leaveFolderMode(link: SerialLink): Promise<void> {
  await link.write(folderLeaveFrame()); // no reply
}

/** Run `work` in folder mode, leaving it afterwards whatever happens. */
export async function inFolderMode<T>(link: SerialLink, io: FolderIo, work: () => Promise<T>): Promise<T> {
  try {
    await enterFolderMode(link, io); // inside: a scanner whose answers were lost may have entered all the same
    return await work();
  } finally {
    // What happened to the work matters more than a link that failed while leaving.
    await leaveFolderMode(link).catch(() => {});
  }
}

/** Read part of a folder (in folder mode). */
export async function readFolderRange(
  link: SerialLink,
  folder: number,
  address: number,
  length: number,
  io: FolderIo = {},
): Promise<Uint8Array> {
  const t = withTiming(io.timing);
  const request = folderReadFrame(folder, address, length);
  await link.discardInput();
  await link.write(request);
  const reply = await receive(link, length + 4, request, REPLY_WAIT_MS, IDLE_MS, t, io.onProgress);
  if (reply.length !== length + 4 || reply[0] !== ACK || reply[1] !== STX || reply[reply.length - 2] !== ETX) {
    throw new TransportError(`folder ${folder}: got ${reply.length} of ${length + 4} bytes`);
  }
  if ((byteSum(reply.subarray(2, reply.length - 1)) & 0xff) !== reply[reply.length - 1]) {
    throw new TransportError(`folder ${folder}: the reply's check does not match`);
  }
  await link.write(Uint8Array.of(ACK)); // without it the scanner ignores the next request
  return reply.slice(2, reply.length - 2);
}

const readHeader = async (link: SerialLink, folder: number, io: FolderIo) =>
  parseFolderHeader(await readFolderRange(link, folder, 0, FOLDER_HEADER_SIZE, { timing: io.timing }));

/** The headers of all folders, null where a folder is empty (in folder mode). */
export async function listFolders(link: SerialLink, io: FolderIo = {}): Promise<Array<FolderHeader | null>> {
  const t = withTiming(io.timing);
  if (!(await acknowledged(link, Uint8Array.of(ENQ), ACK_WAIT_MS, t))) {
    throw new TransportError("the scanner did not answer the folder listing");
  }
  const out: Array<FolderHeader | null> = [];
  for (let n = 0; n < FOLDER_COUNT; n++) {
    out.push(await readHeader(link, n, io));
    io.onProgress?.(n + 1, FOLDER_COUNT);
  }
  return out;
}

/** A whole folder, or null if it is empty (in folder mode). */
export async function readFolder(link: SerialLink, folder: number, io: FolderIo = {}): Promise<Uint8Array | null> {
  if (!(await readHeader(link, folder, io))) return null;
  return readFolderRange(link, folder, 0, FOLDER_SIZE, io);
}

export interface ReadAllIo extends FolderIo {
  /** called as each folder is reached, before it is read */
  onStart?: (folder: number) => void;
  /**
   * Called with each folder's content (null if empty) as soon as it is read, so the caller can keep
   * it at once. If this throws, the reading stops and the error goes to the caller.
   */
  onFolder?: (folder: number, content: Uint8Array | null) => void | Promise<void>;
  /** asked before each folder; true ends the run there (the folders read so far stay with the caller) */
  stop?: () => boolean;
}

/**
 * Read every folder in turn in one folder-mode session (in folder mode). Reads only. Returns the
 * content of each folder reached, null where empty; the list is shorter than FOLDER_COUNT if `stop`
 * ended the run.
 */
export async function readAllFolders(link: SerialLink, io: ReadAllIo = {}): Promise<Array<Uint8Array | null>> {
  const out: Array<Uint8Array | null> = [];
  for (let n = 0; n < FOLDER_COUNT; n++) {
    if (io.stop?.()) break;
    io.onStart?.(n);
    const content = await readFolder(link, n, { timing: io.timing, onProgress: io.onProgress });
    out.push(content);
    await io.onFolder?.(n, content);
  }
  return out;
}

/** Send a folder (in folder mode). Does NOT back up or verify: use `safeWriteFolder`. */
export async function writeFolder(
  link: SerialLink,
  folder: number,
  data: Uint8Array,
  io: FolderIo = {},
): Promise<void> {
  const t = withTiming(io.timing);
  if (data.length !== FOLDER_SIZE) throw new Error(`a folder is ${FOLDER_SIZE} bytes, got ${data.length}`);
  const header = parseFolderHeader(data);
  if (!header || header.problems.length) throw new Error("not a well-formed folder");
  if (!(await acknowledged(link, Uint8Array.of(ENQ), ACK_WAIT_MS, t))) {
    throw new TransportError("the scanner did not answer; nothing was written");
  }
  if (!(await acknowledged(link, folderWriteFrame(folder, FOLDER_SIZE), ACK_WAIT_MS, t))) {
    throw new TransportError("the scanner did not accept the write; nothing was written");
  }
  const packet = folderDataFrame(data);
  await link.discardInput();
  let reply: Uint8Array;
  try {
    for (let at = 0; at < packet.length; at += CHUNK) {
      await link.write(packet.subarray(at, at + CHUNK));
      io.onProgress?.(Math.min(at + CHUNK, packet.length), packet.length);
    }
    reply = await receive(link, 1, packet, STORE_WAIT_MS, STORE_WAIT_MS, t);
  } catch (e) {
    throw new WriteInterruptedError(`the link failed while writing folder ${folder} (${(e as Error).message}); the folder may be incomplete`);
  }
  if (reply[0] !== ACK) throw new TransportError(`folder ${folder} was not acknowledged and may be incomplete`);
}

/** Erase a folder (in folder mode). Does NOT back up: use `safeEraseFolder`. */
export async function eraseFolder(link: SerialLink, folder: number, io: FolderIo = {}): Promise<void> {
  if (!(await acknowledged(link, folderEraseFrame(folder), ACK_WAIT_MS, withTiming(io.timing)))) {
    throw new TransportError(`the scanner did not acknowledge erasing folder ${folder}`);
  }
}

// -------------------------------------------------------------------- writes

export interface FolderResult {
  /** "unchanged" and "canceled" mean nothing was changed; the rest are as for `safeUpload` */
  status: "unchanged" | "canceled" | "verified" | "mismatch" | "unverified";
  message: string;
  /** the name the folder had, null if it was empty */
  replaced: string | null;
}

export interface FolderEraseOptions extends FolderIo {
  /** Receives the folder's current bytes before it is changed. Required unless `skipBackup`. */
  onBackup?: (folder: Uint8Array) => Promise<void> | void;
  /** An explicit choice by the user to go ahead without a backup. */
  skipBackup?: boolean;
  /** Return false to cancel. `replaced` is the name the folder has now, null if empty. */
  confirm?: (info: { replaced: string | null }) => Promise<boolean> | boolean;
  onPhase?: (phase: "backup" | "write" | "erase" | "verify") => void;
}

export interface FolderWriteOptions extends FolderEraseOptions {
  /** Read the folder back and compare (default true). */
  verify?: boolean;
}

function requireBackupChoice(what: string, opts: FolderEraseOptions): void {
  if (!opts.skipBackup && !opts.onBackup) {
    throw new Error(`refusing to ${what}: no backup handler was given (pass skipBackup: true to ${what} without a backup)`);
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => b[i] === v);

/** Write a memory image to a folder, with the same rules as `safeUpload`. */
export async function safeWriteFolder(
  link: SerialLink,
  folder: number,
  image: Uint8Array,
  name: string,
  opts: FolderWriteOptions,
): Promise<FolderResult> {
  let problems = validateImage(image);
  if (!problems.length) problems = imageFaults(image).map((f) => f.message);
  if (problems.length) throw new ImageError(`refusing to write: ${problems.join("; ")}`);
  const data = folderFromImage(image, name);
  folderLetter(folder);
  requireBackupChoice("write", opts);

  return inFolderMode(link, opts, async (): Promise<FolderResult> => {
    const header = await readHeader(link, folder, opts);
    const replaced = header ? header.name : null;
    if (header && !opts.skipBackup) {
      opts.onPhase?.("backup");
      const old = await readFolderRange(link, folder, 0, FOLDER_SIZE, opts);
      await opts.onBackup!(old); // throws: nothing written
      if (sameBytes(old, data)) {
        return { status: "unchanged", replaced, message: "The folder already holds this; nothing to do." };
      }
    }
    if (opts.confirm && !(await opts.confirm({ replaced }))) {
      return { status: "canceled", replaced, message: "Canceled; nothing was written." };
    }
    opts.onPhase?.("write");
    await writeFolder(link, folder, data, opts);
    if (opts.verify === false) {
      return { status: "unverified", replaced, message: "Written, but not read back (verification was turned off)." };
    }
    opts.onPhase?.("verify");
    let after: Uint8Array;
    try {
      after = await readFolderRange(link, folder, 0, FOLDER_SIZE, opts);
    } catch (e) {
      return { status: "unverified", replaced, message: `Written, but the read-back failed (${(e as Error).message}).` };
    }
    return sameBytes(after, data)
      ? { status: "verified", replaced, message: "Verify OK: the folder matches what was sent." }
      : { status: "mismatch", replaced, message: "MISMATCH: the folder differs from what was sent. Write it again." };
  });
}

/** Erase a folder after handing its contents to `onBackup` (unless `skipBackup`). */
export async function safeEraseFolder(
  link: SerialLink,
  folder: number,
  opts: FolderEraseOptions,
): Promise<FolderResult> {
  folderLetter(folder);
  requireBackupChoice("erase", opts);

  return inFolderMode(link, opts, async (): Promise<FolderResult> => {
    const header = await readHeader(link, folder, opts);
    if (!header) return { status: "unchanged", replaced: null, message: "The folder is already empty." };
    const replaced = header.name;
    if (!opts.skipBackup) {
      opts.onPhase?.("backup");
      await opts.onBackup!(await readFolderRange(link, folder, 0, FOLDER_SIZE, opts));
    }
    if (opts.confirm && !(await opts.confirm({ replaced }))) {
      return { status: "canceled", replaced, message: "Canceled; nothing was erased." };
    }
    opts.onPhase?.("erase");
    await eraseFolder(link, folder, opts);
    opts.onPhase?.("verify");
    try {
      return (await readHeader(link, folder, opts))
        ? { status: "mismatch", replaced, message: "The folder is still not empty." }
        : { status: "verified", replaced, message: "Erased." };
    } catch (e) {
      return { status: "unverified", replaced, message: `Erased, but the folder could not be read back (${(e as Error).message}).` };
    }
  });
}
