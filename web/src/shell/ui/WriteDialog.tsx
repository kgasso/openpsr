// SPDX-License-Identifier: GPL-3.0-or-later
import { type SerialLink, type UploadResult, type WebSerialLike, openWebSerial, safeUpload, validatedNotice } from "@openpsr/core";
import { getPref, setPref } from "../lib/prefs";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { saveImage } from "../backups";
import { choosePort } from "../lib/port";
import { radio } from "../lib/radio";
import { beginTransfer } from "../lib/transfer";
import { store } from "../lib/useStore";
import { downloadFile, persistBackup, writeBlockers } from "../lib/write";
import { noteWrite } from "../lib/compatReport";
import { Button, Modal } from "./kit";
import { ReportButton } from "./ReportButton";

type Line = { text: string; kind: "" | "ok" | "err" };
type Phase = "idle" | "connecting" | "backup" | "confirm" | "write" | "verify" | "finished";

const BACKUP_PREF = "openpsr-write-backup";
const VERIFY_PREF = "openpsr-write-verify";

const PHASE_TEXT: Record<Phase, string> = {
  idle: "",
  connecting: "Connecting to the scanner…",
  backup: "Reading the scanner's current memory for the backup (about 8 seconds)…",
  confirm: "Waiting for your go-ahead…",
  write: "Writing (about 25 seconds). Do not touch the scanner or the cable.",
  verify: "Reading the scanner back to check it (about 8 seconds)…",
  finished: "",
};

/**
 * Write the working image to the scanner through safeUpload: the image is validated, the scanner's
 * own memory is read and kept first if you ask for a backup (the default; if keeping it fails,
 * nothing is written), you confirm, it is written, and the scanner is read back and compared (also
 * on by default). The upload protocol has no acknowledgments, so the read-back is the only proof
 * that the scanner kept what it was sent; both steps can be turned off here, and the choice is
 * remembered.
 */
export function WriteDialog(props: {
  onClose: () => void;
  /** what to show at the confirm step: the scanner's memory as read for the backup, and the image about to be written */
  review?: (before: Uint8Array, after: Uint8Array) => ComponentChildren;
}) {
  const serial = (navigator as unknown as { serial?: WebSerialLike }).serial;
  const bytes = store.bytes;
  const blockers = bytes ? writeBlockers(bytes) : ["There is no image to write."];
  const [lines, setLines] = useState<Line[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [changed, setChanged] = useState<number | null>(null);
  /** the scanner's memory and the image being written, kept for the review at the confirm step */
  const [compare, setCompare] = useState<{ before: Uint8Array; after: Uint8Array } | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [backup, setBackup] = useState(() => getPref(BACKUP_PREF) !== "0");
  const [verify, setVerify] = useState(() => getPref(VERIFY_PREF) !== "0");
  /** the last write was started without a backup */
  const [startedWithout, setStartedWithout] = useState(false);
  const answer = useRef<((go: boolean) => void) | null>(null);

  const busy = phase !== "idle" && phase !== "finished" && phase !== "confirm";
  const log = (text: string, kind: Line["kind"] = "") => setLines((l) => [...l, { text: `${new Date().toLocaleTimeString()}  ${text}`, kind }]);

  async function start() {
    if (!serial || !bytes) return;
    const image = Uint8Array.from(bytes); // exactly what was on screen when Write was pressed
    let link: SerialLink | null = null;
    const transfer = beginTransfer();
    setResult(null);
    setStartedWithout(!backup);
    setPhase("connecting");
    try {
      const port = await choosePort(serial);
      if (!port) {
        log("No port was chosen. Nothing was written.", "err");
        setPhase("idle");
        return;
      }
      link = await openWebSerial(port, radio.serial, { sleep: transfer.sleep });
      log("Serial port open (115200 8N1).");
      if (!(await radio.isResponding(link, transfer.timing))) {
        log("The scanner did not answer. Check the crossover cable (scanner tip = TX, ring = RX) and that it is on its normal scan/hold screen, not the Clone menu. Nothing was written.", "err");
        setPhase("idle");
        return;
      }
      log("The scanner answered.", "ok");
      const common = {
        timing: transfer.timing,
        verify,
        onPhase: (p: "backup" | "write" | "verify") => setPhase(p),
        onProgress: (d: number, t: number) => setProgress({ done: d, total: t }),
      };
      const res = await safeUpload(
        radio,
        link,
        image,
        backup
          ? {
              ...common,
              onBackup: async (b) => {
                setCompare({ before: Uint8Array.from(b), after: image });
                await persistBackup(b, { save: (label, copy) => saveImage(label, copy, { radio: radio.id, kind: "backup" }), download: downloadFile, log });
              },
              // With a backup we know how many bytes change, so this is the moment to look.
              confirm: ({ changedBytes }) => {
                setChanged(changedBytes);
                setPhase("confirm");
                return new Promise<boolean>((resolve) => {
                  answer.current = resolve;
                });
              },
            }
          : { ...common, skipBackup: true },
      );
      setResult(res);
      if (res.status === "verified") noteWrite(true);
      else if (res.status === "mismatch" || res.status === "incomplete") noteWrite(false);
      log(res.message, res.status === "verified" || res.status === "unchanged" || res.status === "canceled" ? "ok" : res.status === "unverified" ? "" : "err");
      setPhase("finished");
    } catch (e) {
      log(`Failed: ${(e as Error).message}`, "err");
      setPhase("idle");
    } finally {
      transfer.end();
      setProgress(null);
      try {
        await link?.close();
      } catch {
        /* already closed */
      }
    }
  }

  const decide = (go: boolean) => {
    answer.current?.(go);
    answer.current = null;
    if (go) setPhase("write");
  };

  const finished = phase === "finished";
  const ok = result?.status === "verified" || result?.status === "unchanged";
  const unverified = result?.status === "unverified";
  const incomplete = finished && result?.status === "incomplete";

  return (
    <Modal
      title="Write to scanner"
      size="narrow"
      onClose={() => !busy && phase !== "confirm" && props.onClose()}
      footer={
        phase === "confirm" ? (
          <>
            <Button onClick={() => decide(false)}>Cancel, write nothing</Button>
            <Button variant="danger" onClick={() => decide(true)}>
              Write {changed?.toLocaleString()} changed bytes
            </Button>
          </>
        ) : (
          <>
            {finished ? <ReportButton /> : null}
            <Button onClick={props.onClose} disabled={busy}>
              {finished ? "Close" : "Cancel"}
            </Button>
            {!finished || incomplete ? (
              <Button variant="danger" onClick={start} disabled={busy || !serial || blockers.length > 0 || (!backup && !understood)}>
                {incomplete ? "Write again" : lines.length ? "Try again" : "Choose port and write"}
              </Button>
            ) : null}
          </>
        )
      }
    >
      {!finished && phase === "idle" ? (
        <>
          <p>
            This writes <strong>{store.label}</strong> to the scanner.
            {backup ? " Its current memory is saved first (in this browser and as a downloaded file), then you confirm." : " Its current memory is not saved."}
            {verify ? " The write is read back to check it." : " The write is not read back."}
          </p>
          <label class="check">
            <input
              type="checkbox"
              checked={backup}
              onChange={(e) => {
                setBackup(e.currentTarget.checked);
                setPref(BACKUP_PREF, e.currentTarget.checked ? "1" : "0");
              }}
            />
            <span class="text">
              <span>Back up the scanner's current memory first</span>
              <span class="hint">About 8 seconds. Keeps what is on the scanner now.</span>
            </span>
          </label>
          {!backup ? (
            <div class="banner warn" role="note">
              No backup will be taken. If the write goes wrong, or you change your mind, what was on the scanner cannot be recovered from here unless you have your own copy.
            </div>
          ) : null}
          <label class="check">
            <input
              type="checkbox"
              checked={verify}
              onChange={(e) => {
                setVerify(e.currentTarget.checked);
                setPref(VERIFY_PREF, e.currentTarget.checked ? "1" : "0");
              }}
            />
            <span class="text">
              <span>Read the scanner back afterward to check it</span>
              <span class="hint">About 8 seconds. The only check that the scanner kept the data.</span>
            </span>
          </label>
          {!verify ? (
            <div class="banner warn" role="note">
              The scanner will not be read back. A write that failed silently would go unnoticed until you next read the scanner.
            </div>
          ) : null}
          <p class="muted">Use a crossover cable with the scanner on its normal scan/hold screen, not the Clone menu.</p>
          {blockers.length ? (
            <div class="banner error" role="alert">
              <strong>This image cannot be written:</strong>
              <ul>
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {!serial ? <div class="banner warn">This browser does not support Web Serial. Use Chrome, Edge, Opera or Firefox on a computer.</div> : null}
          <div class="banner warn" role="note">
            Only the {validatedNotice(radio.validatedOn)}. Other scanners in the {radio.name} are supported but not yet validated.
          </div>
          {!backup ? (
            <label class="check">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.currentTarget.checked)} />
              <span class="text">I understand there is no backup of what is on the scanner now.</span>
            </label>
          ) : null}
        </>
      ) : null}
      {PHASE_TEXT[phase] ? <p aria-live="polite">{PHASE_TEXT[phase]}</p> : null}
      {phase === "confirm" ? (
        <div class="banner warn" role="alert">
          The backup is safe. {changed?.toLocaleString()} bytes differ between the scanner and this image. Write now?
        </div>
      ) : null}
      {phase === "confirm" && compare && props.review ? props.review(compare.before, compare.after) : null}
      {progress && (phase === "backup" || phase === "write" || phase === "verify") ? <progress max={progress.total} value={progress.done} aria-label="Progress" /> : null}
      {finished && result ? (
        <div class={`banner ${ok ? "ok" : unverified ? "warn" : "error"}`} role="alert">
          {result.status === "verified"
            ? "Written and verified. The scanner's memory now matches this image."
            : unverified
              ? result.message
            : result.status === "mismatch"
              ? "The scanner read back differently from what was written. Open the backup under Recent downloads, check it, and write it back."
              : result.status === "incomplete" && !startedWithout
                ? `${result.message} The backup is under Recent downloads.`
                : result.message}
        </div>
      ) : null}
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
