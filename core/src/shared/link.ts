// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The serial link and timing that every radio type's transfer code runs on.
 *
 * Transfer code talks to a `SerialLink`, a tiny async interface, so it runs
 * unchanged against Web Serial in the browser, a Node serial library, or the
 * fake scanner used in tests.
 */

/** A byte pipe to the scanner. Implementations: webserial.ts, test fakes. */
export interface SerialLink {
  write(data: Uint8Array): Promise<void>;
  /** Wait up to `timeoutMs` for input; return all buffered bytes (empty on timeout). */
  read(timeoutMs: number): Promise<Uint8Array>;
  /** Drop anything received but not yet read. */
  discardInput(): Promise<void>;
  close(): Promise<void>;
}

export interface Timing {
  sleep(ms: number): Promise<void>;
  now(): number;
  /** Pause between the C frame, the P frame and the raw 'E' (~110 ms seen on the wire). */
  frameGapMs: number;
  /** Minimum time per upload block (~47 ms seen on the wire; required by flash writes). */
  uploadGapMs: number;
  /** How long to wait for the scanner's 'E' (ready) before an upload. */
  readyTimeoutMs: number;
  /** End a download after this long without data once data has started. */
  idleMs: number;
  /** Give up on a download if nothing at all arrives within this time. */
  firstByteTimeoutMs: number;
}

export const defaultTiming: Timing = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  frameGapMs: 110,
  uploadGapMs: 50,
  readyTimeoutMs: 2000,
  idleMs: 3000,
  firstByteTimeoutMs: 5000,
};

export function withTiming(t?: Partial<Timing>): Timing {
  return { ...defaultTiming, ...t };
}

export type Progress = (done: number, total: number) => void;

export class TransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransportError";
  }
}

/** The link failed after a write had begun, so the scanner may hold only part of what was sent. */
export class WriteInterruptedError extends TransportError {
  constructor(message: string) {
    super(message);
    this.name = "WriteInterruptedError";
  }
}
