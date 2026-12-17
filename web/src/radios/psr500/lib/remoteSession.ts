// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * A live connection to the scanner for the Remote tab. One loop asks for the status
 * and the screen over and over and sends queued key presses between those requests,
 * so only one thing ever uses the link at a time. DOM-free.
 */
import { type SerialLink, type Timing, TransportError, withTiming } from "@openpsr/core";
import { type KeyName, type Lcd, type ModeName, type StatusInfo, describeIcons, describeStatus, getLcd, getStatus, sendFuncKey, sendKey } from "@openpsr/core/psr500";
import { CursorFollower, type ScreenCursor, screenCursor } from "./screenCursor";

export interface RemoteSnapshot {
  /** false while neither request is answered; what is shown is then old */
  answering: boolean;
  status: StatusInfo | null;
  lcd: Lcd | null;
  /** worked out here; the scanner does not send it */
  cursor: ScreenCursor | null;
}

export interface RemoteCallbacks {
  onUpdate(snapshot: RemoteSnapshot): void;
  /** a key that was not sent, and why */
  onNotice(message: string): void;
  /** the link failed: the session is over and the link is closed */
  onLost(message: string): void;
}

export interface RemoteOptions {
  timing?: Partial<Timing>;
  /** pause between one status-and-screen round and the next */
  pollGapMs?: number;
  /** shortest time between two key presses */
  keyGapMs?: number;
}

/** Presses waiting to be sent; more than this are refused rather than sent late. */
export const QUEUE_LIMIT = 16;

/** How long a press that needs a mode waits for the scanner to show it before the rest are given up. */
export const MODE_WAIT_MS = 2000;

/** A queued press. */
interface Pending {
  key: KeyName;
  func: boolean;
  /** not sent while the scanner shows this mode (it is already there) */
  skipIf?: ModeName;
  /** sent only while the scanner shows this mode; if it does not within MODE_WAIT_MS, this and what follows are dropped */
  needs?: ModeName;
}

const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;

export class RemoteSession {
  /** Settles when the loop has ended and the link is closed. */
  readonly done: Promise<void>;
  private queue: Pending[] = [];
  /** since when the press at the head of the queue has been waiting for its mode */
  private modeWait: number | null = null;
  private running = true;
  private snapshot: RemoteSnapshot = { answering: true, status: null, lcd: null, cursor: null };
  private readonly follower = new CursorFollower();

  constructor(
    private readonly link: SerialLink,
    private readonly callbacks: RemoteCallbacks,
    private readonly options: RemoteOptions = {},
  ) {
    this.done = this.run();
  }

  /** Queue a key press; with `func`, the function printed by that key (FUNC, then the key). */
  press(key: KeyName, func = false): boolean {
    if (!this.running) return false;
    if (!this.snapshot.answering) {
      this.callbacks.onNotice(`The scanner is not answering; ${key} was not sent.`);
      return false;
    }
    if (this.queue.length >= QUEUE_LIMIT) {
      this.callbacks.onNotice(`Too many keys are waiting; ${key} was not sent.`);
      return false;
    }
    this.queue.push({ key, func });
    return true;
  }

  /**
   * Enter a frequency in Tune: TUNE (unless the scanner is there already), then the
   * digits and point, then ENT. Each digit is sent only while the scanner shows Tune,
   * because digits pressed anywhere else would change something else. Refused while a
   * frequency is already half typed, since the new digits would join it.
   * `digits` holds the digits and the point only.
   */
  tune(digits: readonly KeyName[]): boolean {
    if (!this.running) return false;
    const { status, lcd } = this.snapshot;
    if (!this.snapshot.answering || !status) {
      this.callbacks.onNotice("The scanner is not answering; the frequency was not sent.");
      return false;
    }
    if (this.queue.length + digits.length + 2 > QUEUE_LIMIT) {
      this.callbacks.onNotice("Too many keys are waiting; the frequency was not sent.");
      return false;
    }
    if (status.mode === "tune" && lcd && screenCursor(lcd.bytes, "tune")) {
      this.callbacks.onNotice("A frequency is already being typed on the scanner. Press CLR, then try again.");
      return false;
    }
    this.queue.push({ key: "TUNE", func: false, skipIf: "tune" });
    for (const key of [...digits, "ENT" as const]) this.queue.push({ key, func: false, needs: "tune" });
    return true;
  }

  /** Presses queued and not yet sent. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Stop polling, forget keys not yet sent, and close the link. */
  async stop(): Promise<void> {
    this.running = false;
    this.queue = [];
    this.modeWait = null;
    await this.done;
  }

  private async run(): Promise<void> {
    const t = withTiming(this.options.timing);
    const pollGap = this.options.pollGapMs ?? 5;
    const keyGap = this.options.keyGapMs ?? 200;
    let lastKey = -Infinity;
    try {
      // let the constructor return before anything is reported
      await Promise.resolve();
      while (this.running) {
        if (this.queue.length && t.now() - lastKey >= keyGap) {
          if (await this.sendNext(t.now())) lastKey = t.now();
        }
        if (!this.running) break;
        const status = await getStatus(this.link, this.options.timing);
        if (!this.running) break;
        const lcd = await getLcd(this.link, this.options.timing);
        if (!this.running) break;
        // each request waits a second, so this means two seconds of silence
        const answering = status !== null || lcd !== null;
        // a key must never go out long after it was pressed
        if (!answering && this.queue.length) {
          this.queue = [];
          this.callbacks.onNotice("The scanner stopped answering; keys still waiting were not sent.");
        }
        const info = status ? describeStatus(status) : null;
        const cursor = info && lcd ? this.follower.see(lcd.bytes, info.mode, describeIcons(lcd.icons).f) : this.snapshot.cursor;
        this.snapshot = { answering, status: info ?? this.snapshot.status, lcd: lcd ?? this.snapshot.lcd, cursor };
        this.callbacks.onUpdate(this.snapshot);
        await t.sleep(pollGap);
      }
    } catch (e) {
      if (this.running) {
        this.running = false;
        this.callbacks.onLost(`The serial connection failed: ${(e as Error).message}`);
      }
    } finally {
      this.queue = [];
      try {
        await this.link.close();
      } catch {
        /* already closed */
      }
    }
  }

  /** Send the press at the head of the queue, if it may go now. Returns whether a key went out. */
  private async sendNext(now: number): Promise<boolean> {
    const head = this.queue[0]!;
    const mode = this.snapshot.status?.mode ?? null;
    if (head.skipIf && mode === head.skipIf) {
      this.queue.shift();
      return false;
    }
    if (head.needs && mode !== head.needs) {
      this.modeWait ??= now;
      if (now - this.modeWait >= MODE_WAIT_MS) {
        this.queue = []; // what follows was typed expecting this one to work
        this.modeWait = null;
        this.callbacks.onNotice(`The scanner is not in ${head.needs === "tune" ? "Tune" : head.needs}; the rest of the frequency was not sent.`);
      }
      return false;
    }
    this.modeWait = null;
    const next = this.queue.shift()!;
    try {
      if (next.func) await sendFuncKey(this.link, next.key, { timing: this.options.timing });
      else await sendKey(this.link, next.key);
      this.follower.sent(next.key, next.func);
    } catch (e) {
      if (!(e instanceof TransportError)) throw e;
      this.queue = []; // what follows was typed expecting this one to work
      this.callbacks.onNotice(sentence(e.message));
    }
    return true;
  }
}
