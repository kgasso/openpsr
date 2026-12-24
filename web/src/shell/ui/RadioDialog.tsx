// SPDX-License-Identifier: GPL-3.0-or-later
import { type SerialLink, type WebSerialLike, type WebSerialPortLike, openWebSerial } from "@openpsr/core";
import { useRef, useState } from "preact/hooks";
import { loadSession, saveImage } from "../backups";
import { radio } from "../lib/radio";
import { mayReplaceImage } from "../lib/session";
import { beginTransfer } from "../lib/transfer";
import { store } from "../lib/useStore";
import { noteRead } from "../lib/compatReport";
import { Button, Modal } from "./kit";
import { ReportButton } from "./ReportButton";

type Line = { text: string; kind: "" | "ok" | "err" };

/**
 * Read from the scanner: choose the port, confirm the link, download, keep a backup copy,
 * and load the result. The port is closed afterward so the scanner is not held open.
 */
export function RadioDialog(props: { onClose: () => void; onLoaded: () => void }) {
  const serial = (navigator as unknown as { serial?: WebSerialLike }).serial;
  const [lines, setLines] = useState<Line[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // the same lines, kept for a compatibility report
  const said = useRef<string[]>([]);
  const log = (text: string, kind: Line["kind"] = "") => {
    const line = `${new Date().toLocaleTimeString()}  ${text}`;
    said.current.push(line);
    setLines((l) => [...l, { text: line, kind }]);
  };

  async function start() {
    if (!serial) return;
    setBusy(true);
    let link: SerialLink | null = null;
    let read = false;
    let tried = false;
    const transfer = beginTransfer();
    try {
      const port: WebSerialPortLike = await serial.requestPort();
      // Asked after the port picker, which has to follow the click directly.
      if (!(await mayReplaceImage(store, loadSession, confirm))) {
        log("Nothing was read. Your unsaved changes are kept.");
        return;
      }
      tried = true;
      link = await openWebSerial(port, radio.serial, { sleep: transfer.sleep });
      log("Serial port open (115200 8N1).");
      if (!(await radio.isResponding(link, transfer.timing))) {
        log("The scanner did not answer. Check the crossover cable (scanner tip = TX, ring = RX) and that it is on its normal scan/hold screen, not the Clone menu.", "err");
        return;
      }
      log("The scanner answered. Downloading its memory (about 8 seconds)…", "ok");
      const bytes = await radio.readImage(link, { timing: transfer.timing, onProgress: (d, t) => setProgress({ done: d, total: t }) });
      const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
      await saveImage(`download ${stamp}`, bytes, { radio: radio.id, kind: "read" }).catch(() => log("Could not keep a local backup copy (browser storage unavailable).", "err"));
      store.load(bytes, `download ${stamp}`);
      store.markSaved();
      log(`Done: ${bytes.length} bytes. A copy is kept in this browser.`, "ok");
      read = true;
      setDone(true);
      props.onLoaded();
    } catch (e) {
      const msg = (e as Error).message;
      log(/No port selected|NotFound|cancel/i.test(msg) ? "No port was chosen." : `Failed: ${msg}`, "err");
    } finally {
      if (tried) noteRead(said.current, read);
      transfer.end();
      try {
        await link?.close();
      } catch {
        /* already closed */
      }
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Modal
      title="Read from scanner"
      size="narrow"
      onClose={() => !busy && props.onClose()}
      footer={
        <>
          {lines.length && !busy ? <ReportButton /> : null}
          <Button onClick={props.onClose} disabled={busy}>
            {done ? "Close" : "Cancel"}
          </Button>
          {!done ? (
            <Button variant="primary" onClick={start} disabled={busy || !serial}>
              {lines.length ? "Try again" : "Choose port and read"}
            </Button>
          ) : null}
        </>
      }
    >
      <p class="muted">Use a crossover cable with the scanner on its normal scan/hold screen. Do not use the scanner's Clone menu. Nothing is written to the scanner.</p>
      {!serial ? <div class="banner warn">This browser does not support Web Serial. Use Chrome, Edge, Opera or Firefox on a computer. You can still open image files.</div> : null}
      {progress ? <progress max={progress.total} value={progress.done} aria-label="Download progress" /> : null}
      {lines.length ? (
        <pre class="log" aria-live="polite">
          {lines.map((l, i) => (
            <span key={i} class={l.kind}>
              {l.text + "\n"}
            </span>
          ))}
        </pre>
      ) : null}
    </Modal>
  );
}
