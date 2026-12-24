// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { isWebSerialSupported, openWebSerial, type WebSerialPortLike } from "../src";
import { PSR500, getStatus, frame } from "../src/radios/psr500";

/** A fake Web Serial port whose far end answers Get Status. */
function fakePort() {
  const log = { opened: null as any, signals: null as any, written: [] as Uint8Array[], closed: false };
  let push!: (b: Uint8Array) => void;
  let end!: () => void;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      push = (b) => c.enqueue(b);
      end = () => c.close();
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      log.written.push(chunk);
      if (chunk.length === 4 && chunk[1] === 0x41) {
        const reply = frame(0x41, new Uint8Array(16));
        // deliver in two pieces to exercise reassembly across reads
        push(reply.slice(0, 7));
        setTimeout(() => push(reply.slice(7)), 5);
      }
    },
  });
  const port: WebSerialPortLike = {
    async open(o) { log.opened = o; },
    async close() { log.closed = true; },
    async setSignals(s) { log.signals = s; },
    readable,
    writable,
  };
  return { port, log, end };
}

describe("openWebSerial", () => {
  it("opens 115200 8N1 with DTR and RTS asserted", async () => {
    const { port, log, end } = fakePort();
    const link = await openWebSerial(port, PSR500.serial);
    expect(log.opened).toMatchObject({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
    expect(log.signals).toEqual({ dataTerminalReady: true, requestToSend: true });
    end();
    await link.close();
    expect(log.closed).toBe(true);
  });

  it("closes the port again when it cannot be set up, so that the next try can open it", async () => {
    const noSignals = fakePort();
    noSignals.port.setSignals = () => Promise.reject(new Error("Failed to set control signals."));
    await expect(openWebSerial(noSignals.port, PSR500.serial)).rejects.toThrow("control signals");
    expect(noSignals.log.closed).toBe(true);
    const noStreams = fakePort();
    await expect(openWebSerial({ ...noStreams.port, readable: null }, PSR500.serial)).rejects.toThrow("no streams");
    expect(noStreams.log.closed).toBe(true);
  });

  it("talks the protocol through a real stream pair", async () => {
    const { port, log } = fakePort();
    const link = await openWebSerial(port, PSR500.serial);
    const status = await getStatus(link);
    expect(status).not.toBeNull();
    expect(Array.from(log.written[0]!)).toEqual([0x02, 0x41, 0x03, 0x44]);
    await link.close();
  });

  it("read() returns empty on timeout instead of hanging", async () => {
    const { port } = fakePort();
    const link = await openWebSerial(port, PSR500.serial);
    const t0 = Date.now();
    expect((await link.read(30)).length).toBe(0);
    expect(Date.now() - t0).toBeLessThan(500);
    await link.close();
  });
});

describe("isWebSerialSupported", () => {
  it("detects navigator.serial", () => {
    expect(isWebSerialSupported({ serial: {} })).toBe(true);
    expect(isWebSerialSupported({})).toBe(false);
    expect(isWebSerialSupported(undefined)).toBe(false);
  });
});
