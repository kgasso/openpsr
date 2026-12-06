// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Remote control: pressing keys, and what the status and screen replies mean
 * (docs/radios/psr500/protocol.md, "Remote control").
 *
 * A key press acts like the scanner's own key. Some keys change its programming,
 * and nothing here backs that up. The scanner does not answer a key press, so the
 * screen is the only way to see what it did.
 */
import { type SerialLink, type Timing, TransportError, withTiming } from "../../shared/link";
import { type Status, frame, getLcd } from "./transport";

export const CODE_KEY = 0x4b; // 'K'

/** Send Key codes from GRE's published table, under the names on the desktop front panel. */
export const KEY_CODES = {
  SCAN: 15, DIM: 32, FUNC: 1, MAN: 3, PRI: 11, WX: 17, PROG: 12, SRCH: 10, TUNE: 16,
  PAUSE: 6, "L/OUT": 5, ATT: 26, FAV: 4, CLR: 36, F1: 31, F2: 25, F3: 19,
  UP: 7, DOWN: 9, LEFT: 14, RIGHT: 2, SEL: 8,
  "0": 30, "1": 33, "2": 27, "3": 21, "4": 34, "5": 28, "6": 22, "7": 35, "8": 29, "9": 23,
  ".": 24, ENT: 18,
} as const;

export type KeyName = keyof typeof KEY_CODES;

/** Other spellings: the handheld's labels and the ones in the published table. */
const SPELLINGS: Readonly<Record<string, KeyName>> = {
  LIGHT: "DIM", PGM: "PROG", PSE: "PAUSE", CL: "CLR", LOUT: "L/OUT", DOT: ".", SEARCH: "SRCH",
};

/** The key a name means, in any case. Throws for anything that is not one key. */
export function keyName(typed: string): KeyName {
  const s = typed.trim().toUpperCase();
  if (Object.hasOwn(KEY_CODES, s)) return s as KeyName;
  if (Object.hasOwn(SPELLINGS, s)) return SPELLINGS[s]!;
  throw new Error(`unknown key "${typed}"`);
}

export function keyFrame(typed: string): Uint8Array {
  return frame(CODE_KEY, Uint8Array.of(KEY_CODES[keyName(typed)]));
}

/** Press one key. There is no reply, so success only means the bytes were sent. */
export async function sendKey(link: SerialLink, typed: string): Promise<void> {
  await link.write(keyFrame(typed));
}

export interface FuncKeyOptions {
  /** How long to wait for the F icon after pressing FUNC. */
  timeoutMs?: number;
  /** How long to wait after F shows before pressing the key (default 200, the shortest gap between two keys). */
  settleMs?: number;
  timing?: Partial<Timing>;
}

/**
 * Press FUNC, then a key: the function printed above that key. The key is only
 * pressed once the screen shows the F icon, so a missed FUNC never turns into the
 * key's ordinary action, and then after a short pause, as between any two keys.
 * (On a PRO-652, FUNC then WX sent as soon as F showed left F lit and WX did
 * nothing, while a second press with F already lit worked; the pause is the
 * attempted fix.) If F is already lit, FUNC is not pressed again (that would
 * cancel it).
 */
export async function sendFuncKey(link: SerialLink, typed: string, opts: FuncKeyOptions = {}): Promise<void> {
  const name = keyName(typed);
  if (name === "FUNC") throw new Error("FUNC cannot follow FUNC");
  const t = withTiming(opts.timing);
  const funcLit = async () => {
    const lcd = await getLcd(link, opts.timing);
    return lcd ? describeIcons(lcd.icons).f : null;
  };
  const lit = await funcLit();
  if (lit === null) throw new TransportError(`the scanner did not answer; ${name} was not sent`);
  if (!lit) {
    await sendKey(link, "FUNC");
    const end = t.now() + (opts.timeoutMs ?? 1000);
    while (!(await funcLit())) {
      if (t.now() >= end) throw new TransportError(`the F icon did not light; ${name} was not sent`);
      await t.sleep(30);
    }
    await t.sleep(opts.settleMs ?? 200);
  }
  await sendKey(link, name);
}

// ------------------------------------------------------------------- replies

/** Values of the status mode byte, in order from 0, as seen on a PRO-652. */
export const MODE_NAMES = ["tune", "scan", "manual", "program", "search", "wx"] as const;
export type ModeName = (typeof MODE_NAMES)[number];

export interface StatusInfo {
  /** null for a value not seen yet. */
  mode: ModeName | null;
  rfSquelch: boolean;
  unmuted: boolean;
  /** Digital voice detected. */
  imbe: boolean;
  /** P25 control channel, or a CTCSS/DCS turn-off code. */
  hd2: boolean;
  /** CTCSS, DCS or NAC detected. */
  tone: boolean;
  /** A base or mobile model rather than a handheld. */
  desktop: boolean;
  /** Backlight set to dim (desktop models). */
  dimmed: boolean;
  externalPower: boolean;
  /** Units unknown, as for `rssi` and `zeromatic`. */
  battery: number;
  rssi: number;
  zeromatic: number;
  /** The color the LED is showing, red, green and blue, 0-255; all zero while it is dark. */
  led: [number, number, number];
  frequencyHz: number;
  /** Meaning unknown. */
  rxMode: number;
}

/**
 * The LED color a status reply stands for, 0-255 per component. The reply gives red
 * and green as the color preset stores them, but only the top four bits of blue
 * (0-15), which are spread over the full range here. A blue above 15 is left alone.
 */
export function ledColor(red: number, green: number, blue: number): [number, number, number] {
  return [red, green, blue <= 15 ? blue * 17 : blue];
}

export function describeStatus(st: Status): StatusInfo {
  const bit = (n: number) => (st.sq & (1 << n)) !== 0;
  return {
    mode: MODE_NAMES[st.mode] ?? null,
    rfSquelch: bit(0),
    unmuted: bit(1),
    imbe: bit(2),
    hd2: bit(3),
    tone: bit(4),
    desktop: bit(5),
    dimmed: bit(6),
    externalPower: (st.battH & 0x80) !== 0,
    battery: ((st.battH & 0x7f) << 8) | st.battL,
    rssi: (st.rssiH << 8) | st.rssiL,
    zeromatic: (st.zmH << 8) | st.zmL,
    led: ledColor(st.ledR, st.ledG, st.ledB),
    frequencyHz: st.freqRaw,
    rxMode: st.rxMode,
  };
}

export interface Icons {
  /** 0-5 */
  signalBars: number;
  s: boolean;
  battery: boolean;
  batteryBlinking: boolean;
  f: boolean;
  g: boolean;
  a: boolean;
  t: boolean;
  up: boolean;
  down: boolean;
  backlight: boolean;
}

/** The two icon bytes that follow the screen text. */
export function describeIcons([first, second]: readonly [number, number]): Icons {
  return {
    signalBars: first & 0x07,
    s: (first & 0x08) !== 0,
    battery: (first & 0x10) !== 0,
    batteryBlinking: (first & 0x20) !== 0,
    f: (second & 0x01) !== 0,
    g: (second & 0x02) !== 0,
    a: (second & 0x04) !== 0,
    t: (second & 0x08) !== 0,
    up: (second & 0x10) !== 0,
    down: (second & 0x20) !== 0,
    backlight: (second & 0x40) !== 0,
  };
}

export type Light = "off" | "dim" | "bright";

export function lightState(status: Pick<StatusInfo, "desktop" | "dimmed">, icons: Pick<Icons, "backlight">): Light {
  if (!icons.backlight) return "off";
  return status.desktop && status.dimmed ? "dim" : "bright";
}
