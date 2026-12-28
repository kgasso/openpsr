// SPDX-License-Identifier: GPL-3.0-or-later
import { type SerialLink, type WebSerialLike, openWebSerial } from "@openpsr/core";
import { getPref, setPref } from "../../../shell/lib/prefs";
import { type KeyName, describeIcons, lightState } from "@openpsr/core/psr500";
import { useEffect, useRef, useState } from "preact/hooks";
import { choosePort } from "../../../shell/lib/port";
import { radio } from "../../../shell/lib/radio";
import { Button, Segmented, toast } from "../../../shell/ui/kit";
import { scannerKey } from "../lib/keyboard";
import { textBytes } from "../lib/lcdFont";
import { type RemoteSnapshot, RemoteSession } from "../lib/remoteSession";
import { DesktopPanel } from "../ui/remote/DesktopPanel";
import { HandheldPanel } from "../ui/remote/HandheldPanel";
import type { ScreenView } from "../ui/remote/parts";
import { TuneBox } from "../ui/remote/TuneBox";

type Panel = "desktop" | "handheld";
type Choice = "auto" | Panel;

const CHOICE_PREF = "openpsr-remote-panel";
const DETECTED_PREF = "openpsr-remote-detected";

const MODE_TEXT = { tune: "Tune", scan: "Scanning", manual: "Manual", program: "Program", search: "Search", wx: "Weather" } as const;

const NOT_CONNECTED: ScreenView = {
  bytes: textBytes(["", " Not connected", "", ""]),
  icons: describeIcons([0, 0]),
  light: "off",
};

const stored = <T extends string>(key: string, values: readonly T[]): T | null => {
  const v = getPref(key);
  return values.includes(v as T) ? (v as T) : null;
};

/**
 * The scanner's screen and keys over the cable. Nothing here reads or writes its
 * memory. `suspended` is true while something else needs the serial port: the
 * connection is dropped then, and the user connects again afterward.
 */
export function Remote(props: { suspended: boolean }) {
  const serial = (navigator as unknown as { serial?: WebSerialLike }).serial;
  const [phase, setPhase] = useState<"off" | "connecting" | "on">("off");
  const [snapshot, setSnapshot] = useState<RemoteSnapshot | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [choice, setChoice] = useState<Choice>(() => stored(CHOICE_PREF, ["auto", "desktop", "handheld"]) ?? "auto");
  const [detected, setDetected] = useState<Panel | null>(() => stored(DETECTED_PREF, ["desktop", "handheld"]));
  const session = useRef<RemoteSession | null>(null);
  /** bumped to abandon a connection that is still being made */
  const attempt = useRef(0);

  async function disconnect(why?: string) {
    attempt.current++;
    const s = session.current;
    session.current = null;
    setPhase("off");
    setSnapshot(null);
    setMessage(why ? { text: why } : null);
    await s?.stop();
  }

  async function connect() {
    if (!serial || props.suspended) return;
    const mine = ++attempt.current;
    const abandoned = () => mine !== attempt.current;
    let link: SerialLink | null = null;
    setPhase("connecting");
    setMessage(null);
    try {
      const port = await choosePort(serial);
      if (abandoned()) return;
      if (!port) {
        setPhase("off");
        setMessage({ text: "No port was chosen." });
        return;
      }
      link = await openWebSerial(port, radio.serial);
      const answered = !abandoned() && (await radio.isResponding(link));
      if (abandoned()) return;
      if (!answered) {
        setPhase("off");
        setMessage({ text: "The scanner did not answer. Check the crossover cable (scanner tip = TX, ring = RX) and that it is on.", error: true });
        return;
      }
      const lost = (text: string) => {
        if (abandoned()) return;
        session.current = null;
        setPhase("off");
        setSnapshot(null);
        setMessage({ text, error: true });
      };
      session.current = new RemoteSession(link, { onUpdate: (s) => !abandoned() && setSnapshot(s), onNotice: (m) => toast(m, "error"), onLost: lost });
      link = null; // the session closes it
      setPhase("on");
    } catch (e) {
      if (abandoned()) return;
      setPhase("off");
      setMessage({ text: `Could not connect: ${(e as Error).message}`, error: true });
    } finally {
      try {
        await link?.close();
      } catch {
        /* already closed */
      }
    }
  }

  // Leaving the tab lets go of the port.
  useEffect(
    () => () => {
      attempt.current++;
      void session.current?.stop();
      session.current = null;
    },
    [],
  );

  useEffect(() => {
    if (props.suspended && (session.current || phase === "connecting")) void disconnect("Disconnected so that the scanner can be read or written. Connect again when that is done.");
  }, [props.suspended]);

  // The computer's keyboard presses the scanner's keys while connected (lib/keyboard.ts).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const live = session.current;
      if (!live) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      const found = scannerKey(e, {
        editable: !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)),
        clickable: !!el && !!el.closest("button, a, summary, [role='button'], [role='tab']"),
        dialogOpen: !!document.querySelector("[aria-modal='true']"),
      });
      if (!found) return;
      e.preventDefault();
      // a held arrow goes on pressing, but never faster than the scanner is sent keys
      if (e.repeat && (!found.repeats || live.waiting > 0)) return;
      live.press(found.key);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const status = snapshot?.status ?? null;
  useEffect(() => {
    if (!status) return;
    const found: Panel = status.desktop ? "desktop" : "handheld";
    setPref(DETECTED_PREF, found);
    setDetected(found);
  }, [status?.desktop]);

  const panel: Panel = choice === "auto" ? (detected ?? "desktop") : choice;

  function press(key: KeyName, func?: boolean) {
    if (!session.current) return setMessage({ text: "Connect to the scanner first." });
    session.current.press(key, func);
  }

  function tune(digits: KeyName[]): boolean {
    if (!session.current) {
      setMessage({ text: "Connect to the scanner first." });
      return false;
    }
    return session.current.tune(digits);
  }

  let screen = NOT_CONNECTED;
  if (snapshot?.lcd && status) {
    const icons = describeIcons(snapshot.lcd.icons);
    screen = { bytes: snapshot.lcd.bytes, icons, light: lightState(status, icons), cursor: snapshot.cursor };
  }
  const led = status && status.led.some((v) => v > 0) ? status.led : null;
  const stale = phase === "on" && snapshot !== null && !snapshot.answering;

  const state =
    phase === "connecting"
      ? "Connecting…"
      : phase === "off"
        ? "Not connected"
        : stale
          ? "The scanner is not answering. The picture is old."
          : status
            ? `Connected · ${status.mode ? MODE_TEXT[status.mode] : "Unknown mode"} · ${(status.frequencyHz / 1e6).toFixed(6)} MHz · ${status.unmuted ? "audio on" : "quiet"}`
            : "Connected";

  const Face = panel === "handheld" ? HandheldPanel : DesktopPanel;

  return (
    <>
      <header>
        <div class="grow">
          <h2>Remote control</h2>
          <p>See the scanner's screen and press its keys over the cable. Nothing here reads or writes its memory.</p>
        </div>
      </header>

      {!serial ? <div class="banner warn">This browser does not support Web Serial. Use Chrome, Edge, Opera or Firefox on a computer.</div> : null}

      <div class="remote-bar">
        {phase === "on" ? (
          <Button onClick={() => void disconnect()}>Disconnect</Button>
        ) : (
          <Button variant="primary" onClick={() => void connect()} disabled={!serial || phase === "connecting" || props.suspended}>
            Connect
          </Button>
        )}
        <Segmented<Choice>
          label="Front panel"
          value={choice}
          options={[
            { value: "auto", label: "Automatic" },
            { value: "desktop", label: "Desktop" },
            { value: "handheld", label: "Handheld" },
          ]}
          onChange={(v) => (setPref(CHOICE_PREF, v), setChoice(v))}
        />
        <p class={`remote-state ${phase === "on" && !stale ? "on" : ""}`}>{state}</p>
      </div>

      {message ? (
        <div class={`banner ${message.error ? "error" : ""}`} role="status">
          <div class="body">{message.text}</div>
        </div>
      ) : null}

      <TuneBox enabled={phase === "on" && !stale} onGo={tune} />

      <div class={`remote-face ${panel} ${stale ? "stale" : ""}`}>
        <Face screen={screen} led={led} onKey={press} />
      </div>

      <ul class="remote-notes small muted">
        <li>
          <strong>Keys act like the scanner's own.</strong> Some change its programming (for example L/OUT, PRI, ATT, or anything under {panel === "handheld" ? "PGM" : "PROG"}), with no backup and no
          undo.
        </li>
        <li>
          The keyboard presses keys too while you are connected: the arrow keys (a held arrow goes on repeating), digits and the point (also on the number pad), Enter for ENT, the space bar for SEL
          and Esc for CLR.
        </li>
        <li>The symbols and words printed beside some keys can be pressed too.</li>
        <li>
          <strong>Tune to</strong> enters a frequency for you: it presses TUNE (unless the scanner is in Tune already), the digits and ENT. The digits go out only while the screen shows Tune, and
          not while a frequency is half typed there.
        </li>
        <li>
          The scanner does not send its cursor, so it is placed from what the screen shows, in Tune and in settings menus. Along the contrast digits and in the text editor there is a faint line, and a
          steady one under the likely character, estimated from Left and Right pressed here. Keys pressed on the scanner itself are not seen. Other screens may have a cursor that is not shown.
        </li>
        <li>Volume and squelch cannot be set from here.</li>
      </ul>
    </>
  );
}
