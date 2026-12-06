// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { TransportError, fromHex, toHex } from "../src";
import {
  IMAGE_SIZE,
  KEY_CODES,
  describeIcons,
  describeStatus,
  getLcd,
  keyFrame,
  keyName,
  ledColor,
  lightState,
  parseLcd,
  parseStatus,
  sendFuncKey,
  sendKey,
} from "../src/radios/psr500";
import { FakeScanner, fastTiming, loadVectors } from "./helpers";

const V = loadVectors("remote");
const scanner = () => new FakeScanner(new Uint8Array(IMAGE_SIZE));

describe("remote control vectors", () => {
  it("knows exactly the listed keys", () => {
    expect(Object.keys(KEY_CODES).sort()).toEqual(V.keys.map((k: any) => k.name).sort());
  });

  it.each<any>(V.keys)("key $name", (k: any) => {
    expect(KEY_CODES[keyName(k.name)]).toBe(k.code);
    expect(toHex(keyFrame(k.name))).toBe(k.frameHex);
  });

  it.each<any>(V.spellings)("spelling '$typed'", (v: any) => {
    expect(keyName(v.typed)).toBe(v.name);
  });

  it.each<any>(V.notKeys)("refuses '%s'", (typed: any) => {
    expect(() => keyName(typed)).toThrow(/unknown key/);
  });

  it.each<any>(V.status)("status: $name", (v: any) => {
    expect(describeStatus(parseStatus(fromHex(v.dataHex)))).toEqual(v.expected);
  });

  it.each<any>(V.leds)("LED: $name", (v: any) => {
    const [r, g, b] = v.reported;
    expect(ledColor(r, g, b)).toEqual(v.color);
  });

  it.each<any>(V.icons)("icons: $name", (v: any) => {
    expect(describeIcons([v.first, v.second])).toEqual(v.expected);
  });

  it.each<any>(V.lights)("backlight: $name", (v: any) => {
    const status = describeStatus(parseStatus(Uint8Array.of(0, v.sq, ...new Array(14).fill(0))));
    expect(lightState(status, describeIcons([0, v.second]))).toBe(v.expected);
  });

  it.each<any>(V.screens)("screen: $name", (v: any) => {
    const lcd = parseLcd(fromHex(v.dataHex));
    expect(lcd.text).toBe(v.text);
    expect(lcd.icons).toEqual(v.icons);
    expect(toHex(lcd.bytes)).toBe(v.dataHex.slice(0, 128));
  });
});

describe("pressing keys on a fake scanner", () => {
  it("returns a reply as soon as it is whole, without waiting out the time limit", async () => {
    const timing = fastTiming();
    const start = timing.now();
    expect(await getLcd(scanner(), timing)).not.toBeNull();
    expect(timing.now() - start).toBeLessThan(20);
  });

  it("sends one key frame and nothing else", async () => {
    const s = scanner();
    await sendKey(s, "wx");
    expect(s.writes.map((w) => toHex(w))).toEqual(["024b11035f"]);
    expect(s.keys).toEqual([KEY_CODES.WX]);
  });

  it("writes nothing for an unknown key", async () => {
    const s = scanner();
    await expect(sendKey(s, "volume")).rejects.toThrow(/unknown key/);
    await expect(sendFuncKey(s, "func", { timing: fastTiming() })).rejects.toThrow(/FUNC/);
    expect(s.writes).toEqual([]);
  });

  it("presses FUNC, waits for F, then presses the key", async () => {
    const s = scanner();
    s.funcDelay = 3;
    await sendFuncKey(s, "WX", { timing: fastTiming() });
    expect(s.keys).toEqual([KEY_CODES.FUNC, KEY_CODES.WX]);
    expect(s.keySawFunc).toEqual([false, true]);
    expect(describeIcons((await getLcd(s, fastTiming()))!.icons).f).toBe(false);
  });

  it("pauses after F shows, before the key", async () => {
    const s = scanner();
    s.funcDelay = 1;
    const events: string[] = [];
    const write = s.write.bind(s);
    s.write = async (data: Uint8Array) => {
      if (data.length === 5 && data[1] === 0x4b) events.push(`key ${data[2]}`);
      await write(data);
    };
    const timing = fastTiming();
    const sleep = timing.sleep;
    timing.sleep = async (ms: number) => {
      events.push(`sleep ${ms}`);
      await sleep(ms);
    };
    await sendFuncKey(s, "WX", { timing });
    expect(events[0]).toBe(`key ${KEY_CODES.FUNC}`);
    expect(events.slice(-2)).toEqual(["sleep 200", `key ${KEY_CODES.WX}`]);
  });

  it("does not press FUNC again when F is already lit", async () => {
    const s = scanner();
    s.funcLit = true;
    await sendFuncKey(s, "SCAN", { timing: fastTiming() });
    expect(s.keys).toEqual([KEY_CODES.SCAN]);
  });

  it("holds the key back when F never lights", async () => {
    const s = scanner();
    s.ignoreKeys = true;
    const sent = sendFuncKey(s, "PROG", { timeoutMs: 50, timing: fastTiming() });
    await expect(sent).rejects.toThrow(TransportError);
    expect(s.keys).toEqual([KEY_CODES.FUNC]);
  });

  it("sends no key to a scanner that does not answer", async () => {
    const s = scanner();
    s.silent = true;
    await expect(sendFuncKey(s, "WX", { timing: fastTiming() })).rejects.toThrow(/did not answer/);
    expect(s.keys).toEqual([]);
  });
});
