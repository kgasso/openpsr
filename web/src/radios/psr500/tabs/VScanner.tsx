// SPDX-License-Identifier: GPL-3.0-or-later
import { type SerialLink, type WebSerialLike, type WebSerialPortLike, openWebSerial } from "@openpsr/core";
import { getPref, setPref } from "../../../shell/lib/prefs";
import {
  FOLDER_COUNT, FOLDER_NAME_LENGTH, FOLDER_WRITER_BYTE, type FolderHeader, type FolderResult,
  imageFromFolder, inFolderMode, listFolders, readAllFolders, readFolder, safeEraseFolder, safeWriteFolder,
} from "@openpsr/core/psr500";
import { useRef, useState } from "preact/hooks";
import { loadSession, saveImage } from "../../../shell/backups";
import { radio } from "../../../shell/lib/radio";
import { mayReplaceImage } from "../../../shell/lib/session";
import { type Transfer, beginTransfer } from "../../../shell/lib/transfer";
import { store, useStoreVersion } from "../../../shell/lib/useStore";
import { downloadFile, writeBlockers } from "../../../shell/lib/write";
import { Button, Modal, toast } from "../../../shell/ui/kit";
import {
  type DirectoryHandleLike, type FolderSink, defaultFolderName, directorySink, folderFileName, folderLabel, folderNameError,
  keepFolderBackup, saveFolderTo, stillAsListed,
} from "../lib/folders";
import { pad2 } from "../lib/format";

const BACKUP_PREF = "openpsr-folder-backup";
const VERIFY_PREF = "openpsr-folder-verify";

type Headers = Array<FolderHeader | null>;

const readingText = (folder: number) => `Reading folder ${pad2(folder)} (about 6 seconds, longer just after another folder action)…`;
/** Runs `work` with the serial port open, and closes it again. */
type WithLink = <T>(work: (link: SerialLink, transfer: Transfer) => Promise<T>) => Promise<T>;

/**
 * The list as last read and the port that worked, kept while the page is open so that going to
 * another tab and back does not lose them. Writing and erasing check the folder again first.
 */
const kept: { headers: Headers | null; port: WebSerialPortLike | null } = { headers: null, port: null };

const message = (e: unknown) => {
  const msg = (e as Error).message;
  return /No port selected|NotFound|cancel/i.test(msg) ? "No port was chosen." : msg;
};

/**
 * The scanner's V-Scanner folders over the cable. The port is opened for each action and closed
 * again; the one that last worked is reused. Loading a folder is done on the scanner itself.
 */
export function VScanner(props: { onOpened: () => void }) {
  useStoreVersion();
  const serial = (navigator as unknown as { serial?: WebSerialLike }).serial;
  const [headers, showHeaders] = useState<Headers | null>(kept.headers);
  const setHeaders = (list: Headers | null) => {
    kept.headers = list;
    showHeaders(list);
  };
  const [busy, setBusy] = useState<{ text: string; done: number; total: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // `listed` is kept with the dialog, so that it stays open to explain itself if the list is dropped
  const [dialog, setDialog] = useState<{ action: "write" | "erase"; folder: number; listed: FolderHeader | null } | null>(null);
  const [saveAll, setSaveAll] = useState(false);

  const withLink: WithLink = async (work) => {
    // The port picker has to follow the click directly, so nothing is awaited before it.
    const chosen = kept.port ?? (await serial!.requestPort());
    const transfer = beginTransfer();
    let link: SerialLink | null = null;
    try {
      link = await openWebSerial(chosen, radio.serial, { sleep: transfer.sleep });
      const out = await work(link, transfer);
      kept.port = chosen;
      return out;
    } catch (e) {
      kept.port = null; // ask again next time: the wrong port is the likeliest cause
      throw e;
    } finally {
      transfer.end();
      try {
        await link?.close();
      } catch {
        /* already closed */
      }
    }
  };

  async function run(text: string, action: () => Promise<void>) {
    setProblem(null);
    setBusy({ text, done: 0, total: 1 });
    try {
      await action();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(null);
    }
  }

  const readList = () =>
    run("Reading the folder list…", async () => {
      const list = await withLink((link, t) => {
        const io = { timing: t.timing };
        return inFolderMode(link, io, () =>
          listFolders(link, { ...io, onProgress: (done, total) => setBusy({ text: "Reading the folder list…", done, total }) }),
        );
      });
      setHeaders(list);
    });

  /** Read one folder; `before` may call it off once the port is chosen. */
  const fetchFolder = (folder: number, text: string, before?: () => Promise<boolean>) =>
    withLink(async (link, t) => {
      if (before && !(await before())) return undefined;
      const io = { timing: t.timing };
      return inFolderMode(link, io, () =>
        readFolder(link, folder, { ...io, onProgress: (done, total) => setBusy({ text, done, total }) }),
      );
    });

  const setHeader = (folder: number, header: FolderHeader | null) => {
    if (kept.headers) setHeaders(kept.headers.map((h, n) => (n === folder ? header : h)));
  };

  const open = (folder: number) => {
    const text = readingText(folder);
    return run(text, async () => {
      const content = await fetchFolder(folder, text, () => mayReplaceImage(store, loadSession, confirm));
      if (content === undefined) return;
      if (content === null) return setHeader(folder, null);
      const { name, image } = imageFromFolder(content);
      const label = folderLabel(folder, name);
      await saveImage(label, image, { radio: radio.id, kind: "read" }).catch(() => toast("Could not keep a local copy (browser storage unavailable).", "error"));
      store.load(image, label);
      store.markSaved();
      toast(`Opened folder ${pad2(folder)}. The scanner's memory has not changed.`);
      props.onOpened();
    });
  };

  const save = (folder: number) => {
    const text = readingText(folder);
    return run(text, async () => {
      const content = await fetchFolder(folder, text);
      if (!content) return setHeader(folder, null);
      const { name, image } = imageFromFolder(content);
      downloadFile(image, folderFileName(folder, name));
    });
  };

  const idle = busy === null;

  return (
    <div style="display:flex;flex-direction:column;gap:0.75rem">
      <h2>V-Scanner folders</h2>
      <p class="muted">
        V-Scanner folders allow you to quickly save and load different complete programming sets into the scanner memory. The scanner keeps {FOLDER_COUNT} saved copies of memory for you to load/save to. In this interface, you can see their names, open or save one as an image, write the open image to one, and erase one. None of this changes the active memory the scanner is using. To load one of these V-Scanner folders into memory, use the scanner itself: FUNC, then the VS key (PROG).
      </p>
      <div class="banner warn" role="note">
        Use a crossover cable with the scanner on its normal scan/hold screen.
      </div>
      {!serial ? <div class="banner warn">This browser does not support Web Serial. Use Chrome, Edge, Opera or Firefox on a computer.</div> : null}
      <div class="toolbar">
        <Button variant="primary" onClick={readList} disabled={!serial || !idle}>
          {headers ? "Read the list again" : "Read folder list"}
        </Button>
        <Button onClick={() => setSaveAll(true)} disabled={!serial || !idle}>
          Save all folders…
        </Button>
        {!store.loaded ? <span class="muted small">Open or read an image to write one to a folder.</span> : null}
      </div>
      {busy ? (
        <div aria-live="polite">
          <p>{busy.text}</p>
          <progress max={busy.total} value={busy.done} aria-label="Progress" />
        </div>
      ) : null}
      {problem ? (
        <div class="banner error" role="alert">
          {problem}
        </div>
      ) : null}
      {headers ? (
        <div class="table-wrap">
          <table class="data folders">
            <thead>
              <tr>
                <th scope="col">Folder</th>
                <th scope="col">Name</th>
                <th scope="col" class="actions">
                  <span class="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {headers.map((header, n) => (
                <tr key={n}>
                  <td class="mono">{pad2(n)}</td>
                  <td class="name">
                    {header ? header.name : <span class="muted">Empty</span>}
                    {header?.problems.length ? <span class="muted small"> (not understood: {header.problems.join("; ")})</span> : null}
                  </td>
                  <td class="actions">
                    <div class="folder-actions">
                      <Button small onClick={() => open(n)} disabled={!idle || !header || header.problems.length > 0} aria-label={`Open folder ${pad2(n)}`}>
                        Open
                      </Button>
                      <Button small onClick={() => save(n)} disabled={!idle || !header || header.problems.length > 0} aria-label={`Save folder ${pad2(n)} to a file`}>
                        Save file
                      </Button>
                      <Button small onClick={() => setDialog({ action: "write", folder: n, listed: header })} disabled={!idle || !store.loaded} aria-label={`Write the open image to folder ${pad2(n)}`}>
                        Write here
                      </Button>
                      <Button small variant="ghost" onClick={() => setDialog({ action: "erase", folder: n, listed: header })} disabled={!idle || !header} aria-label={`Erase folder ${pad2(n)}`}>
                        Erase
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {saveAll ? <SaveAllDialog withLink={withLink} onClose={() => setSaveAll(false)} /> : null}
      {dialog ? (
        <FolderDialog
          action={dialog.action}
          folder={dialog.folder}
          listed={dialog.listed}
          withLink={withLink}
          onChanged={(header) => (header === undefined ? setHeaders(null) : setHeader(dialog.folder, header))}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

type Line = { text: string; kind: "" | "ok" | "err" };

type DirectoryPicker = (options: { mode: "readwrite" }) => Promise<DirectoryHandleLike>;

/**
 * Read every folder that holds something and keep each as its own file. Reads only. The files go
 * into a new directory inside one the user chooses (Chrome and Edge allow that); a browser that
 * cannot keeps the copies in the browser instead (Recent downloads).
 */
function SaveAllDialog(props: { withLink: WithLink; onClose: () => void }) {
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  const [parent, setParent] = useState<DirectoryHandleLike | null>(null);
  const [folder, setFolder] = useState<number | null>(null);
  const [reached, setReached] = useState(0);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [finished, setFinished] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const stop = useRef(false);

  const log = (text: string, kind: Line["kind"] = "") => setLines((l) => [...l, { text: `${new Date().toLocaleTimeString()}  ${text}`, kind }]);

  async function choose() {
    try {
      setParent(await picker!({ mode: "readwrite" }));
    } catch (e) {
      if ((e as Error).name !== "AbortError") log(message(e), "err");
    }
  }

  async function start() {
    setRunning(true);
    setFinished(false);
    setStopping(false);
    setReached(0);
    setLines([]);
    stop.current = false;
    let saved = 0;
    let empty = 0;
    let where = "";
    try {
      // the port picker has to follow the click directly, so the directory is made inside the work
      const done = await props.withLink(async (link, t) => {
        let sink: FolderSink;
        if (parent) {
          const made = await directorySink(parent);
          sink = made.sink;
          where = `${parent.name} / ${made.name}`;
        } else {
          sink = { save: (_file, image, label) => saveImage(label, image, { radio: radio.id, kind: "folder" }) };
          where = "this browser (Recent downloads)";
        }
        const io = { timing: t.timing };
        return inFolderMode(link, io, () =>
          readAllFolders(link, {
            ...io,
            stop: () => stop.current,
            onStart: setFolder,
            onFolder: async (n, content) => {
              const result = await saveFolderTo(sink, n, content);
              setReached(n + 1);
              if (result.status === "saved") {
                saved++;
                log(`Folder ${pad2(n)} ${result.name} saved as ${result.fileName}`, "ok");
              } else if (result.status === "empty") {
                empty++;
              } else {
                log(`Folder ${pad2(n)} was read but is not understood (${result.message}), so it was not saved.`, "err");
              }
            },
          }),
        );
      });
      const stoppedEarly = done.length < FOLDER_COUNT;
      log(
        `${stoppedEarly ? (done.length ? `Stopped after folder ${pad2(done.length - 1)}. ` : "Stopped before any folder was read. ") : ""}Saved ${saved} folder${saved === 1 ? "" : "s"} to ${where}. ${empty} empty folder${empty === 1 ? " was" : "s were"} skipped.`,
        saved || !stoppedEarly ? "ok" : "",
      );
    } catch (e) {
      log(`${message(e)} ${saved} folder${saved === 1 ? " was" : "s were"} saved before that.`, "err");
    } finally {
      setRunning(false);
      setFolder(null);
      setFinished(true);
    }
  }

  return (
    <Modal
      title="Save all folders"
      size="narrow"
      onClose={() => !running && props.onClose()}
      footer={
        <>
          {running ? (
            <Button onClick={() => ((stop.current = true), setStopping(true))} disabled={stopping}>
              {stopping ? "Stopping after this folder…" : "Stop after this folder"}
            </Button>
          ) : (
            <>
              <Button onClick={props.onClose}>{finished ? "Close" : "Cancel"}</Button>
              <Button variant="primary" onClick={start} disabled={picker !== undefined && !parent}>
                {finished ? "Save again" : "Save all folders"}
              </Button>
            </>
          )}
        </>
      }
    >
      <p>
        This reads every folder that holds something and saves each as its own image file. Reading takes about 6 seconds per folder in use. The scanner&apos;s memory and its folders are not changed.
      </p>
      {picker ? (
        <div class="field">
          <label for="save-all-where">Save in</label>
          <div style="display:flex;gap:0.5rem;align-items:center">
            <span id="save-all-where" class={parent ? "" : "muted"}>
              {parent ? parent.name : "No directory chosen"}
            </span>
            <Button small onClick={choose} disabled={running}>
              Choose…
            </Button>
          </div>
          <span class="hint">
            The browser does not let a page use Downloads, Documents, Desktop or your user folder themselves: choose or create a directory inside one (the picker has a New folder button). A new directory named openpsr-folders-… is made inside it, so nothing already there is replaced.
          </span>
        </div>
      ) : (
        <div class="banner warn" role="note">
          This browser cannot save into a directory, so the copies are kept in the browser instead. Open them later from Recent downloads.
        </div>
      )}
      {running ? (
        <div aria-live="polite">
          <p>{folder === null ? "Connecting to the scanner…" : `Reading folder ${pad2(folder)} (${reached} of ${FOLDER_COUNT} checked)…`}</p>
          <progress max={FOLDER_COUNT} value={reached} aria-label="Progress" />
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

const PHASE_TEXT = {
  connecting: "Connecting to the scanner…",
  backup: "Reading the folder for the backup (about 6 seconds)…",
  write: "Writing (about 6 seconds). Do not touch the scanner or the cable.",
  erase: "Erasing…",
  verify: "Reading the folder back to check it…",
} as const;

const remembered = (key: string) => getPref(key) !== "0";

/** Write the open image to a folder, or erase a folder: choices, progress and the result. */
function FolderDialog(props: {
  action: "write" | "erase";
  folder: number;
  /** what the list on screen says the folder holds */
  listed: FolderHeader | null;
  withLink: WithLink;
  /** the folder's new header, null if now empty, undefined if the list can no longer be trusted */
  onChanged: (header: FolderHeader | null | undefined) => void;
  onClose: () => void;
}) {
  const writing = props.action === "write";
  const nn = pad2(props.folder);
  // exactly what is open as the dialog opens
  const [image] = useState(() => (writing && store.bytes ? Uint8Array.from(store.bytes) : null));
  // a folder being replaced keeps its name unless the user changes it
  const [name, setName] = useState(() => (image ? props.listed?.name || defaultFolderName(image, props.folder) : ""));
  const [backup, setBackup] = useState(() => remembered(BACKUP_PREF));
  const [verify, setVerify] = useState(() => remembered(VERIFY_PREF));
  const [phase, setPhase] = useState<keyof typeof PHASE_TEXT | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<FolderResult | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  const log = (text: string, kind: Line["kind"] = "") => setLines((l) => [...l, { text: `${new Date().toLocaleTimeString()}  ${text}`, kind }]);
  const blockers = image ? writeBlockers(image) : [];
  const nameError = writing ? folderNameError(name) : null;
  const busy = phase !== null;
  const held = props.listed;

  async function start() {
    setPhase("connecting");
    setLines([]);
    try {
      const res = await props.withLink((link, t) => {
        const common = {
          timing: t.timing,
          onPhase: (p: "backup" | "write" | "erase" | "verify") => (setPhase(p), setProgress(null)),
          onProgress: (done: number, total: number) => setProgress({ done, total }),
          // the list may be old: go ahead only if the folder still holds what was shown
          confirm: ({ replaced }: { replaced: string | null }) => stillAsListed(held, replaced),
          ...(backup
            ? {
                onBackup: (content: Uint8Array) =>
                  keepFolderBackup(content, props.folder, { save: (label, copy) => saveImage(label, copy, { radio: radio.id, kind: "backup" }), download: downloadFile, log }),
              }
            : { skipBackup: true }),
        };
        return writing ? safeWriteFolder(link, props.folder, image!, name, { ...common, verify }) : safeEraseFolder(link, props.folder, common);
      });
      setResult(res);
      if (res.status === "canceled") {
        log("The folder no longer holds what the list showed, so nothing was changed. Read the list again.", "err");
        props.onChanged(undefined);
      } else {
        log(res.message, res.status === "mismatch" ? "err" : "ok");
        if (res.status === "mismatch") props.onChanged(undefined);
        else if (res.status !== "unchanged") props.onChanged(writing ? { name: name.replace(/ +$/, ""), writer: FOLDER_WRITER_BYTE, problems: [] } : null);
        else if (!writing) props.onChanged(null);
      }
    } catch (e) {
      log(message(e), "err");
    } finally {
      setPhase(null);
      setProgress(null);
    }
  }

  const choice = (label: string, hint: string, value: boolean, key: string, set: (v: boolean) => void) => (
    <label class="check">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => {
          set(e.currentTarget.checked);
          setPref(key, e.currentTarget.checked ? "1" : "0");
        }}
      />
      <span class="text">
        <span>{label}</span>
        <span class="hint">{hint}</span>
      </span>
    </label>
  );

  return (
    <Modal
      title={writing ? `Write to folder ${nn}` : `Erase folder ${nn}`}
      size="narrow"
      onClose={() => !busy && props.onClose()}
      footer={
        <>
          <Button onClick={props.onClose} disabled={busy}>
            {result ? "Close" : "Cancel"}
          </Button>
          {!result ? (
            <Button variant="danger" onClick={start} disabled={busy || blockers.length > 0 || nameError !== null}>
              {writing ? (held ? `Replace folder ${nn}` : `Write folder ${nn}`) : `Erase folder ${nn}`}
            </Button>
          ) : null}
        </>
      }
    >
      {!result && !busy ? (
        <>
          {writing ? (
            <>
              <p>
                This saves <strong>{store.label}</strong> in folder {nn}. {held ? <>It replaces <strong>{held.name}</strong>.</> : "The folder is empty."} The memory the scanner is using is not changed.
              </p>
              <div class="field">
                <label for="folder-name">Folder name</label>
                <input id="folder-name" class={`input ${nameError ? "invalid" : ""}`} value={name} maxLength={FOLDER_NAME_LENGTH} aria-invalid={nameError !== null} onInput={(e) => setName(e.currentTarget.value)} />
                {nameError ? <span class="error">{nameError}</span> : null}
              </div>
            </>
          ) : (
            <p>
              This empties folder {nn}, which holds <strong>{held?.name}</strong>. The memory the scanner is using is not changed.
            </p>
          )}
          {held
            ? choice("Back up the folder first", "About 6 seconds. Recommended: it is the only way to get the folder back. Your choice is remembered.", backup, BACKUP_PREF, setBackup)
            : null}
          {held && !backup ? (
            <div class="banner warn" role="note">
              No backup will be taken. What is in the folder cannot be recovered from here unless you have your own copy.
            </div>
          ) : null}
          {writing ? choice("Read the folder back afterward to check it", "About 6 seconds. Recommended. Your choice is remembered.", verify, VERIFY_PREF, setVerify) : null}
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
        </>
      ) : null}
      {phase ? <p aria-live="polite">{PHASE_TEXT[phase]}</p> : null}
      {progress && busy ? <progress max={progress.total} value={progress.done} aria-label="Progress" /> : null}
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
