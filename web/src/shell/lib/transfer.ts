// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Keeping a transfer going while the tab is in the background.
 *
 * Browsers throttle `setTimeout` in a background tab to about once a second. The upload paces itself
 * with a ~47 ms timer per block, so a 25 second write would take many minutes (and read timeouts
 * would stretch too). Timers inside a dedicated Web Worker are not throttled, so the transfer's
 * sleeps run there. While a transfer runs we also hold a Web Lock, which stops the browser from
 * freezing the page.
 */
import type { Timing } from "@openpsr/core";

export interface WorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(data: unknown): void;
  terminate(): void;
}

const WORKER_SOURCE = "onmessage=function(e){var id=e.data[0],ms=e.data[1];setTimeout(function(){postMessage(id)},ms)}";

const plainSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface TransferTimer {
  sleep(ms: number): Promise<void>;
  /** true when sleeps run in a worker (false: the plain, throttled `setTimeout`) */
  readonly inWorker: boolean;
  dispose(): void;
}

/**
 * A `sleep` that keeps its pace in a background tab. Falls back to `setTimeout` if workers are
 * unavailable (or fail to start), so a transfer is never blocked by this.
 */
export function createTransferTimer(makeWorker?: () => WorkerLike): TransferTimer {
  let worker: WorkerLike | null = null;
  let url: string | null = null;
  try {
    if (makeWorker) worker = makeWorker();
    else if (typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function") {
      url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
      worker = new Worker(url) as unknown as WorkerLike;
    }
  } catch {
    worker = null;
  }
  if (!worker) return { sleep: plainSleep, inWorker: false, dispose() {} };

  const pending = new Map<number, () => void>();
  let next = 0;
  let broken = false;
  const w = worker;
  w.onmessage = (e) => pending.get(e.data as number)?.();
  // If the worker cannot run (blocked by a content policy, say), finish what is waiting with a
  // normal timer and use that from then on.
  w.onerror = () => {
    broken = true;
    for (const done of [...pending.values()]) done();
  };
  const timer: TransferTimer = {
    inWorker: true,
    sleep(ms) {
      if (broken) return plainSleep(ms);
      return new Promise<void>((resolve) => {
        const id = ++next;
        pending.set(id, () => {
          pending.delete(id);
          resolve();
        });
        try {
          w.postMessage([id, Math.max(0, ms)]);
        } catch {
          pending.delete(id);
          broken = true;
          void plainSleep(ms).then(resolve);
        }
      });
    },
    dispose() {
      w.onmessage = null;
      w.onerror = null;
      w.terminate();
      pending.clear();
      if (url) URL.revokeObjectURL(url);
    },
  };
  return timer;
}

export interface Transfer {
  /** Pass as the `timing` option of the core transfer functions. */
  timing: Partial<Timing>;
  sleep(ms: number): Promise<void>;
  end(): void;
}

interface LockManagerLike {
  request(name: string, callback: () => Promise<void>): Promise<unknown>;
}

let running = 0;

/** True between `beginTransfer()` and `end()`: the page must not be reloaded. */
export const transferRunning = (): boolean => running > 0;

/** Start a transfer: an unthrottled timer, and a Web Lock held until `end()`. */
export function beginTransfer(deps: { makeWorker?: () => WorkerLike; locks?: LockManagerLike | null } = {}): Transfer {
  const timer = createTransferTimer(deps.makeWorker);
  running++;
  const locks = deps.locks === undefined ? (globalThis.navigator as unknown as { locks?: LockManagerLike } | undefined)?.locks : deps.locks;
  let release: (() => void) | null = null;
  let ended = false;
  if (locks) {
    void locks
      .request("openpsr-transfer", () => new Promise<void>((resolve) => (ended ? resolve() : (release = resolve))))
      .catch(() => {
        /* a lock is only a courtesy */
      });
  }
  return {
    timing: { sleep: timer.sleep },
    sleep: timer.sleep,
    end() {
      if (!ended) running--;
      ended = true;
      release?.();
      release = null;
      timer.dispose();
    },
  };
}
