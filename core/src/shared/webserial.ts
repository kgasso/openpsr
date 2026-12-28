// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Web Serial adapter (Chrome, Edge, Opera and Firefox).
 *
 * Structural types are declared locally so this file needs no extra @types
 * package and the rest of core stays free of browser dependencies.
 */
import { concat } from "./bytes";
import type { SerialLink } from "./link";
import type { SerialSettings } from "./radio";

export interface WebSerialPortLike {
  open(options: {
    baudRate: number;
    dataBits?: number;
    stopBits?: number;
    parity?: "none" | "even" | "odd";
    flowControl?: "none" | "hardware";
    bufferSize?: number;
  }): Promise<void>;
  close(): Promise<void>;
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}

export interface WebSerialLike {
  requestPort(options?: unknown): Promise<WebSerialPortLike>;
  getPorts(): Promise<WebSerialPortLike[]>;
}

export function isWebSerialSupported(nav: object | undefined = globalThis.navigator): boolean {
  return !!nav && "serial" in nav && !!(nav as { serial?: unknown }).serial;
}

export interface OpenWebSerialOptions {
  /**
   * Used for the read timeout and the settle delay. Pass a timer that is not throttled in a
   * background tab (see web/src/shell/lib/transfer.ts); the default is `setTimeout`.
   */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Open `port` with a radio type's serial settings and return a SerialLink. A
 * background pump keeps reading into a queue so that read() timeouts never
 * cancel an in-flight stream read.
 */
export async function openWebSerial(
  port: WebSerialPortLike,
  settings: SerialSettings,
  options: OpenWebSerialOptions = {},
): Promise<SerialLink> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  await port.open({
    baudRate: settings.baudRate,
    dataBits: settings.dataBits,
    stopBits: settings.stopBits,
    parity: settings.parity,
    flowControl: settings.flowControl,
    bufferSize: 1 << 16, // a full PSR-500-family download is ~67 KB arriving in ~7.6 s
  });
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  let writer: WritableStreamDefaultWriter<Uint8Array>;
  try {
    await port.setSignals({ dataTerminalReady: settings.dataTerminalReady, requestToSend: settings.requestToSend });
    if (!port.readable || !port.writable) throw new Error("serial port has no streams");
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
  } catch (e) {
    await port.close().catch(() => {}); // left open, the next try would be refused as "already open"
    throw e;
  }
  let queue: Uint8Array[] = [];
  let wake: Array<() => void> = [];
  let failure: unknown = null;
  let closed = false;

  const notify = () => {
    const w = wake;
    wake = [];
    w.forEach((f) => f());
  };

  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.length) {
          queue.push(value);
          notify();
        }
      }
    } catch (e) {
      if (!closed) failure = e;
    } finally {
      notify();
    }
  })();

  const drain = (): Uint8Array => {
    const out = concat(...queue);
    queue = [];
    return out;
  };

  const link: SerialLink = {
    async write(data) {
      if (failure) throw failure;
      await writer.write(data);
    },
    async read(timeoutMs) {
      if (!queue.length) {
        if (failure) throw failure;
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          void sleep(timeoutMs).then(finish);
          wake.push(finish);
        });
      }
      if (!queue.length && failure) throw failure;
      return drain();
    },
    async discardInput() {
      queue = [];
    },
    async close() {
      closed = true;
      try {
        await reader.cancel();
      } catch {
        /* already closed */
      }
      await pump;
      reader.releaseLock();
      try {
        await writer.close();
      } catch {
        /* already closed */
      }
      writer.releaseLock();
      await port.close();
    },
  };

  // Let the lines settle, then drop any power-on noise (matches the CLI prototype).
  await sleep(200);
  await link.discardInput();
  return link;
}
