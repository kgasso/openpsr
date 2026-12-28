// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The only supported way to write an image to a radio: refuse unknown or broken
 * images, take a fresh backup and hand it to the caller to persist (unless the caller
 * explicitly opts out with `skipBackup`), write, then read the scanner back and
 * compare (unless the caller opts out with `verify: false`). The upload protocol
 * has no acknowledgments, so the read-back is the only proof that the scanner
 * kept what it was sent; without it the result is "unverified".
 */
import { ImageError } from "./errors";
import { type Progress, type SerialLink, type Timing, WriteInterruptedError, withTiming } from "./link";
import type { RadioDefinition } from "./radio";

export type UploadStatus =
  | "unchanged" // scanner already matches; nothing written
  | "canceled" // caller declined at the confirm step; nothing written
  | "verified" // written and read back identical
  | "mismatch" // written, but read-back differs
  | "unverified" // written, but the scanner could not be read back
  | "incomplete"; // the link failed partway through the write

export interface UploadResult {
  status: UploadStatus;
  /** bytes that differ between the scanner's old memory and the new image; null when the backup was skipped, so the old memory was never read */
  changedBytes: number | null;
  /** read-back bytes that differ from the image (status "mismatch") */
  mismatchBytes?: number;
  message: string;
}

export interface UploadOptions {
  /**
   * Called with the scanner's current memory BEFORE anything is written. If
   * this throws or rejects, the upload aborts and nothing is written. Persist
   * the backup somewhere durable before resolving. Required unless `skipBackup`
   * is set.
   */
  onBackup?: (backup: Uint8Array) => Promise<void> | void;
  /**
   * Write without reading the scanner's memory first (saves about eight seconds, but there is
   * then no backup and no count of changed bytes). It must be an explicit choice by the user:
   * leaving out `onBackup` without it is refused.
   */
  skipBackup?: boolean;
  /** Ask the user before writing. Return false to cancel. `changedBytes` is null when the backup was skipped. */
  confirm?: (info: { changedBytes: number | null }) => Promise<boolean> | boolean;
  /**
   * Read the scanner back and compare after writing (default true, about eight seconds). Passing false
   * is an explicit choice by the user: the result is then "unverified", since nothing else confirms the write.
   */
  verify?: boolean;
  onPhase?: (phase: "backup" | "write" | "verify") => void;
  onProgress?: Progress;
  timing?: Partial<Timing>;
}

function countDiff(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) n++;
  return n + Math.abs(a.length - b.length);
}

export async function safeUpload(
  radio: RadioDefinition,
  link: SerialLink,
  image: Uint8Array,
  opts: UploadOptions,
): Promise<UploadResult> {
  const t = withTiming(opts.timing);
  const problems = radio.writeBlockers(image);
  if (problems.length) throw new ImageError(`refusing to upload: ${problems.join("; ")}`);

  if (!opts.skipBackup && !opts.onBackup) {
    throw new Error("refusing to upload: no backup handler was given (pass skipBackup: true to write without a backup)");
  }

  let changedBytes: number | null = null;
  if (!opts.skipBackup) {
    opts.onPhase?.("backup");
    const before = await radio.readImage(link, { timing: opts.timing }); // throws TransportError: nothing written
    await opts.onBackup!(before); // throws: nothing written
    changedBytes = countDiff(before, image);
    if (changedBytes === 0) {
      return { status: "unchanged", changedBytes, message: "Scanner already matches this image; nothing to do." };
    }
  }
  if (opts.confirm && !(await opts.confirm({ changedBytes }))) {
    return { status: "canceled", changedBytes, message: "Canceled; nothing was written." };
  }
  await t.sleep(1000);

  opts.onPhase?.("write");
  try {
    await radio.writeImage(link, image, { onProgress: opts.onProgress, timing: opts.timing });
  } catch (e) {
    if (!(e instanceof WriteInterruptedError)) throw e; // the scanner never said ready: nothing written
    return {
      status: "incomplete",
      changedBytes,
      message: `The write did not finish: ${e.message}. The scanner's memory may be incomplete. Check the cable, then write the image again${opts.skipBackup ? "" : " or write the backup back"}.`,
    };
  }

  if (opts.verify === false) {
    return { status: "unverified", changedBytes, message: "Written, but not read back (verification was turned off), so nothing confirms the scanner kept it." };
  }
  opts.onPhase?.("verify");
  let after: Uint8Array;
  try {
    if (!(await radio.waitForScanner(link, 20000, opts.timing))) {
      return {
        status: "unverified",
        changedBytes,
        message: "Written, but the scanner is not answering yet. Download again later and compare.",
      };
    }
    after = await radio.readImage(link, { timing: opts.timing });
  } catch (e) {
    return {
      status: "unverified",
      changedBytes,
      message: `Written, but the read-back failed (${(e as Error).message}). Download and compare by hand.`,
    };
  }
  const mismatchBytes = countDiff(after, image);
  if (mismatchBytes === 0) {
    return { status: "verified", changedBytes, message: "Verify OK: scanner memory matches the file." };
  }
  return {
    status: "mismatch",
    changedBytes,
    mismatchBytes,
    message: `MISMATCH: ${mismatchBytes} bytes differ after writing. Restore from the backup.`,
  };
}
