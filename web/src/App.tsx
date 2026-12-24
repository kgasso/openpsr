// SPDX-License-Identifier: GPL-3.0-or-later
import { validatedNotice } from "@openpsr/core";
import { getPref, setPref } from "./shell/lib/prefs";
import { imageFromFileBytes, isGr5, toStreamFile } from "@openpsr/core/psr500";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type StoredSession, clearSession, loadSession, saveSession } from "./shell/backups";
import { type TabId, findFixableProblems } from "./radios/psr500/lib/problems";
import type { GoHit, GoTarget } from "./radios/psr500/lib/goto";
import { GoToDialog } from "./radios/psr500/ui/GoToDialog";
import { keyLabel, onMac } from "./shell/lib/keys";
import { radio } from "./shell/lib/radio";
import { askBeforeLeaving, mayReplaceImage } from "./shell/lib/session";
import { transferRunning } from "./shell/lib/transfer";
import { FIX_FIRST, Validity } from "./shell/lib/validity";
import { downloadFile } from "./shell/lib/write";
import { store, useStoreVersion } from "./shell/lib/useStore";
import { Advanced } from "./radios/psr500/tabs/Advanced";
import { Conventional } from "./radios/psr500/tabs/Conventional";
import { General } from "./radios/psr500/tabs/General";
import { Listing, type ScanOrderJump } from "./radios/psr500/tabs/Listing";
import { Problems } from "./radios/psr500/tabs/Problems";
import { Remote } from "./radios/psr500/tabs/Remote";
import { ScanLists } from "./radios/psr500/tabs/ScanLists";
import { Search } from "./radios/psr500/tabs/Search";
import { Sweepers } from "./radios/psr500/tabs/Sweepers";
import { Trunking } from "./radios/psr500/tabs/Trunking";
import { VScanner } from "./radios/psr500/tabs/VScanner";
import { Weather } from "./radios/psr500/tabs/Weather";
import { CompatibleScanners } from "./radios/psr500/ui/CompatibleScanners";
import { BackupsDialog } from "./shell/ui/BackupsDialog";
import { CompareDialog } from "./radios/psr500/ui/CompareDialog";
import { InstallButton } from "./shell/ui/InstallButton";
import { RadioDialog } from "./shell/ui/RadioDialog";
import { UpdateNotice, useUpdateState } from "./shell/ui/UpdateNotice";
import { WriteDialog } from "./shell/ui/WriteDialog";
import { ChangeList } from "./radios/psr500/ui/ChangeList";
import { Button, FormContext, Icon, Toasts, toast, useInvalid, useTheme } from "./shell/ui/kit";

const NOTICE_KEY = "openpsr-hide-prealpha"; // named when the app was pre-alpha; kept so a dismissal lasts

const REPO = "https://github.com/kgasso/openpsr";

/** The build's version and, when it has one, the commit it was built from: "0.4.0 (8a9e7f5)" is split at the bracket. */
const [buildVersion, buildCommit] = (() => {
  const m = /^(.*?) \((.+)\)$/.exec(__APP_VERSION__);
  return m ? [m[1], m[2]] : [__APP_VERSION__, ""];
})();

/** The tabs that show the image, and the V-Scanner and Remote tabs, which need only the cable. */
type AppTab = TabId | "vscanner" | "remote";

const safeName = (s: string) => s.replace(/\.bin$/i, "").replace(/[^\w.-]+/g, "_") || "scanner";

/** A dialog is in front of the page: commands for the page behind it wait. */
const dialogOpen = () => document.querySelector(".scrim") !== null;

export function App() {
  const version = useStoreVersion();
  const [tab, setTab] = useState<AppTab>("general");
  /** a link from the Problems tab into the Scan order view; dropped when you leave the Scanlist mapping tab */
  const [jump, setJump] = useState<ScanOrderJump | null>(null);
  useEffect(() => {
    if (tab !== "listing") setJump(null);
  }, [tab]);
  const [goOpen, setGoOpen] = useState(false);
  /** the row the Go to box asked for; dropped when you leave its tab */
  const [target, setTarget] = useState<GoTarget | null>(null);
  useEffect(() => {
    if (target && tab !== target.tab) setTarget(null);
  }, [tab]);
  const [radioOpen, setRadioOpen] = useState(false);
  const [writeOpen, setWriteOpen] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [menu, setMenu] = useState<"open" | "save" | null>(null);
  const [restore, setRestore] = useState<StoredSession | null>(null);
  const [hidePre, setHidePre] = useState(() => getPref(NOTICE_KEY) === "1");
  const [dragging, setDragging] = useState(false);
  const [theme, toggleTheme] = useTheme();
  const updateState = useUpdateState();
  const [updateLater, setUpdateLater] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const openMenu = useRef<HTMLDivElement>(null);
  const saveMenu = useRef<HTMLDivElement>(null);
  // The fields of the open tab. While one holds an unusable entry, saving, writing and leaving the tab wait.
  const tabForm = useMemo(() => new Validity(), []);
  const invalid = useInvalid(tabForm);

  const loaded = store.loaded;
  const img = store.image;
  const problems = useMemo(() => (store.bytes ? findFixableProblems(store.bytes) : []), [version]);
  const counts = useMemo(
    () => ({
      conventional: img ? img.conventionalObjects().length : 0,
      trunking: img ? img.trunkSystems().length : 0,
      search: img ? img.searchObjects().length : 0,
      sweepers: img ? img.sweepers().length : 0,
    }),
    [version],
  );

  // Offer the previous working copy once, on start-up.
  useEffect(() => {
    loadSession().then((s) => s && !store.loaded && setRestore(s), () => {});
  }, []);

  // The store version the autosave last kept, for the question asked when the page is left.
  const keptVersion = useRef(-1);
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!askBeforeLeaving({ transferring: transferRunning(), dirty: store.loaded && store.dirty, kept: keptVersion.current === store.version })) return;
      e.preventDefault();
      e.returnValue = true; // older browsers want this too
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  // Keep the working copy in this browser so a reload or crash loses nothing.
  useEffect(() => {
    if (!store.bytes) return;
    const t = setTimeout(() => {
      const saving = store.version;
      saveSession({ label: store.label, dirty: store.dirty, bytes: store.bytes!.slice().buffer }).then(() => void (keptVersion.current = saving), () => {});
    }, 800);
    return () => clearTimeout(t);
  }, [version]);

  // Ctrl/Cmd+Z and Ctrl+Y outside text fields, and not behind an open dialog, which holds its own copy of what it edits.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !(e.ctrlKey || e.metaKey) || dialogOpen()) return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) (e.preventDefault(), store.undo());
      else if (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey)) (e.preventDefault(), store.redo());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl/Cmd+K opens Go to, from text fields too, unless another dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k" || !store.loaded) return;
      e.preventDefault();
      if (!dialogOpen()) setGoOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Close the open menu or the save menu on outside click.
  useEffect(() => {
    if (!menu) return;
    const ref = menu === "open" ? openMenu : saveMenu;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setMenu(null);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [menu]);

  async function openFile(f: File | undefined) {
    if (!f) return;
    // an ARC500 file holds no complete image, so it is copied from rather than opened
    if (isGr5(new Uint8Array(await f.slice(0, 8).arrayBuffer()))) {
      return toast(`${f.name} is an ARC500 file. Open or read your scanner's memory, then use "Copy from file" on the Conventional, Trunking, Search or Sweepers tab.`, "error");
    }
    if (!(await mayReplaceImage(store, loadSession, confirm))) return;
    try {
      const bytes = imageFromFileBytes(new Uint8Array(await f.arrayBuffer()));
      store.load(bytes, f.name);
      setRestore(null);
      setTab("general");
      toast(`Opened ${f.name}`);
    } catch (e) {
      toast(`${f.name}: ${(e as Error).message}`, "error");
    }
  }

  function goTab(next: AppTab) {
    if (next === tab) return;
    if (!tabForm.ok) return toast(FIX_FIRST, "error");
    if (tab === "vscanner" && transferRunning()) return toast("Wait for the folder transfer to finish.", "error");
    setTab(next);
  }

  function goToHit(hit: GoHit) {
    setGoOpen(false);
    if (hit.tab !== tab) {
      if (!tabForm.ok) return toast(FIX_FIRST, "error");
      if (tab === "vscanner" && transferRunning()) return toast("Wait for the folder transfer to finish.", "error");
    }
    setTarget({ ...hit, n: Date.now() });
    setTab(hit.tab);
  }

  function saveAs(kind: "image" | "stream") {
    const b = store.bytes;
    if (!b || !tabForm.ok) return;
    const base = safeName(store.label);
    downloadFile(kind === "stream" ? toStreamFile(b) : b, `${base}${kind === "stream" ? "_psredit" : ""}.bin`);
    store.markSaved();
    setMenu(null);
  }

  const tabs: Array<{ id: AppTab; label: string; badge?: number; kind?: "warn" | "error" }> = !loaded
    ? [
        { id: "general", label: "Start" },
        { id: "vscanner", label: "V-Scanner" },
        { id: "remote", label: "Remote" },
      ]
    : [
    { id: "general", label: "General" },
    { id: "scanlists", label: "Scan lists" },
    { id: "weather", label: "Weather" },
    { id: "advanced", label: "Advanced" },
    { id: "conventional", label: "Conventional", badge: counts.conventional },
    { id: "trunking", label: "Trunking", badge: counts.trunking },
    { id: "search", label: "Search", badge: counts.search },
    { id: "sweepers", label: "Sweepers", badge: counts.sweepers },
    { id: "listing", label: "Scanlist mapping" },
    {
      id: "problems",
      label: "Problems",
      badge: problems.length,
      kind: problems.some((p) => p.severity === "error") ? "error" : problems.some((p) => p.severity === "warning") ? "warn" : undefined,
    },
    { id: "vscanner", label: "V-Scanner" },
    { id: "remote", label: "Remote" },
  ];

  return (
    <div
      onDragOver={(e) => (e.preventDefault(), setDragging(true))}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (dialogOpen()) return toast("Close the dialog first, then drop the file.", "error");
        void openFile(e.dataTransfer?.files?.[0]);
      }}
    >
      <header class="app-header">
        <div class="inner">
          <a class="brand" href="./" aria-label="OpenPSR home">
            {Icon.logo()}
            <span>
              OpenPSR <small>scanner programming</small>
            </span>
          </a>
          <span class="spacer" />
          {updateState === "ready" && updateLater ? (
            <Button small variant="primary" onClick={() => setUpdateLater(false)} title="A new version of OpenPSR is ready">
              Update ready
            </Button>
          ) : null}
          <InstallButton />
          {loaded ? (
            <Button small variant="ghost" onClick={() => setGoOpen(true)} title="Find a channel, talkgroup, system, search or sweeper">
              Go to… <kbd class="label-long">{keyLabel("Mod+K", onMac())}</kbd>
            </Button>
          ) : null}
          <span class="pill warn" title={`Only the ${validatedNotice(radio.validatedOn)}`}>
            Beta
          </span>
          <Button variant="ghost" icon={theme === "dark" ? Icon.sun() : Icon.moon()} onClick={toggleTheme} aria-label="Switch light and dark" title="Switch light and dark" />
        </div>
      </header>

      <main class="page">
        {!hidePre ? (
          <div class="banner warn" role="note">
            <div class="body">
              <strong>Beta.</strong> Only some models have been validated. Keep a backup of your configuration before making changes!
            </div>
            <button class="close" aria-label="Dismiss" onClick={() => (setPref(NOTICE_KEY, "1"), setHidePre(true))}>
              ×
            </button>
          </div>
        ) : null}

        <section class="card command-bar" aria-label="File and radio commands">
          <div class="command-row">
            <input ref={fileInput} type="file" accept=".bin,.img" hidden onChange={(e) => (void openFile(e.currentTarget.files?.[0]), (e.currentTarget.value = ""))} />
            <div class="menu" ref={openMenu}>
              <Button icon={Icon.open()} onClick={() => setMenu((m) => (m === "open" ? null : "open"))}>
                Open ▾
              </Button>
              {menu === "open" ? (
                <div class="menu-list" role="menu">
                  <button role="menuitem" onClick={() => (setMenu(null), fileInput.current?.click())}>
                    Open file…
                    <small>An image or a PSREdit500 file (or drag one onto the page)</small>
                  </button>
                  <button role="menuitem" onClick={() => (setMenu(null), setBackupsOpen(true))}>
                    Recent downloads…
                    <small>Copies kept in this browser from your reads</small>
                  </button>
                  <button role="menuitem" disabled={!loaded || invalid} title={invalid ? FIX_FIRST : loaded ? undefined : "Open an image first"} onClick={() => (setMenu(null), setCompareOpen(true))}>
                    Compare with another file…
                    <small>See what differs from this image</small>
                  </button>
                </div>
              ) : null}
            </div>
            <div class="menu" ref={saveMenu}>
              <Button icon={Icon.save()} disabled={!loaded || invalid} title={invalid ? FIX_FIRST : undefined} onClick={() => setMenu((m) => (m === "save" ? null : "save"))}>
                Save ▾
              </Button>
              {menu === "save" && !invalid ? (
                <div class="menu-list" role="menu">
                  <button role="menuitem" onClick={() => saveAs("image")}>
                    Image file (.bin)
                    <small>Plain 65,408-byte image</small>
                  </button>
                  <button role="menuitem" onClick={() => saveAs("stream")}>
                    PSREdit500 file (.bin)
                    <small>Opens in PSREdit500</small>
                  </button>
                </div>
              ) : null}
            </div>
            <span class="divider" />
            <Button variant="primary" icon={Icon.radio()} onClick={() => setRadioOpen(true)}>
              Read from radio
            </Button>
            <Button icon={Icon.write()} disabled={!loaded || invalid} onClick={() => setWriteOpen(true)} title={invalid ? FIX_FIRST : loaded ? "Replace the scanner's memory with this image (a backup is taken first)" : "Open an image first"}>
              Write to radio
            </Button>
            <Button icon={Icon.remote()} aria-pressed={tab === "remote"} onClick={() => goTab("remote")} title="See the scanner's screen and press its keys over the cable">
              Remote control
            </Button>
            <Button icon={Icon.folders()} aria-pressed={tab === "vscanner"} onClick={() => goTab("vscanner")} title="The scanner's saved copies of memory">
              V-Scanner
            </Button>
            <span class="divider" />
            <Button icon={Icon.undo()} disabled={!store.canUndo} onClick={() => store.undo()} title={store.undoLabel ? `Undo: ${store.undoLabel}` : "Nothing to undo"}>
              Undo
            </Button>
            <Button icon={Icon.redo()} disabled={!store.canRedo} onClick={() => store.redo()} title={store.redoLabel ? `Redo: ${store.redoLabel}` : "Nothing to redo"}>
              Redo
            </Button>
            <span class={`status ${store.dirty || invalid ? "dirty" : ""}`} aria-live="polite">
              <span class="dot" />
              <span class="name">{loaded ? store.label : "No image"}</span>
              <span>·</span>
              <span>{!loaded ? "open a file or read a radio" : invalid ? FIX_FIRST : store.dirty ? "Unsaved changes" : "No unsaved changes"}</span>
            </span>
          </div>
        </section>

        {restore && !loaded ? (
          <div class="banner" role="status">
            <div class="body">
              Your previous session ({restore.label}, {new Date(restore.savedAt).toLocaleString()}
              {restore.dirty ? ", with unsaved changes" : ""}) is available.
            </div>
            <Button
              small
              variant="primary"
              onClick={() => {
                try {
                  store.load(new Uint8Array(restore.bytes), restore.label, { unsaved: restore.dirty });
                  if (restore.dirty) toast("Restored with your unsaved changes. Save to a file to keep them; Undo only covers edits made from now on.");
                } catch (e) {
                  toast((e as Error).message, "error");
                }
                setRestore(null);
              }}
            >
              Restore
            </Button>
            <Button small onClick={() => (void clearSession(), setRestore(null))}>
              Discard
            </Button>
          </div>
        ) : null}

        {!loaded && tab !== "remote" && tab !== "vscanner" ? (
          <section class={`card welcome ${dragging ? "drag" : ""}`}>
            {Icon.logo()}
            <h1>Free programming software for the PSR-500 scanner family</h1>
            <p class="intro">
              OpenPSR is a free, open-source programming tool for GRE PSR-500-family scanners, including the PSR-500, PSR-500C, PSR-600, PSR-600C, RadioShack PRO-106, PRO-197, PRO-651 and PRO-652, and Whistler WS1040 and WS1065. Read your scanner over a serial cable, edit channels and trunking systems in Chrome, Edge, Opera or Firefox, and write it back with a backup and a read-back check. Nothing leaves your computer.
            </p>
            <h2>Open a scanner image to begin</h2>
            <p>
              Read the memory from your scanner with an appropriate serial cable, or open a saved image from this tool (or a PSREdit500 <span class="mono">.bin</span>). You can also drag a supported file onto this page. Everything stays local in your browser.
            </p>
            <div class="command-row" style="justify-content:center">
              <Button variant="primary" icon={Icon.radio()} onClick={() => setRadioOpen(true)}>
                Read from radio
              </Button>
              <Button icon={Icon.open()} onClick={() => fileInput.current?.click()}>
                Open file
              </Button>
              <Button icon={Icon.remote()} onClick={() => goTab("remote")} title="See the scanner's screen and press its keys over the cable">
                Remote control
              </Button>
            </div>
            <CompatibleScanners />
          </section>
        ) : (
          <div class="workspace">
            <nav class="card sidebar" aria-label="Sections">
              <div class="tablist" role="tablist" aria-orientation="vertical">
                {tabs.map((t) => (
                  <button key={t.id} role="tab" class="tab" aria-selected={tab === t.id} onClick={() => goTab(t.id)}>
                    <span>{t.label}</span>
                    {t.badge !== undefined ? <span class={`badge ${t.kind ?? ""}`}>{t.badge}</span> : null}
                  </button>
                ))}
              </div>
            </nav>
            <section class="card panel" role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label}>
              {tab === "remote" ? (
                <Remote suspended={radioOpen || writeOpen} />
              ) : tab === "vscanner" ? (
                <VScanner onOpened={() => (setTab("general"), setRestore(null))} />
              ) : (
                <FormContext.Provider value={tabForm} key={store.loads}>
                  {tab === "general" && <General />}
                  {tab === "scanlists" && <ScanLists />}
                  {tab === "weather" && <Weather />}
                  {tab === "advanced" && <Advanced />}
                  {tab === "conventional" && <Conventional target={target} />}
                  {tab === "trunking" && <Trunking target={target} />}
                  {tab === "search" && <Search target={target} />}
                  {tab === "sweepers" && <Sweepers target={target} />}
                  {tab === "listing" && <Listing jump={jump} />}
                  {tab === "problems" && (
                    <Problems
                      problems={problems}
                      go={setTab}
                      goScanOrder={(link) => {
                        setJump({ ...link, n: Date.now() });
                        setTab("listing");
                      }}
                    />
                  )}
                </FormContext.Provider>
              )}
            </section>
          </div>
        )}
      </main>

      <footer class="app-footer">
        <ul class="footer-line">
          <li>
            OpenPSR{" "}
            <a href={`${REPO}/releases`} target="_blank" rel="noopener noreferrer" title="Release notes">
              {buildVersion}
            </a>
            {buildCommit ? <span class="build-id"> ({buildCommit})</span> : null}
          </li>
          <li>
            <a href="https://kameron.gasso.org/" target="_blank" rel="noopener noreferrer">
              Kameron Gasso (W7KRG)
            </a>
          </li>
        </ul>
        <nav aria-label="Project links">
          <ul class="footer-line">
            <li>
              <a href={REPO} target="_blank" rel="noopener noreferrer">
                Source code
              </a>
            </li>
            <li>
              <a href={`${REPO}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer" title="GPL-3.0-or-later">
                License
              </a>
            </li>
            <li>
              <a href={`${REPO}/blob/main/docs/web-app.md`} target="_blank" rel="noopener noreferrer">
                User guide
              </a>
            </li>
            <li>
              <a href={`${REPO}/issues`} target="_blank" rel="noopener noreferrer">
                Problems or questions
              </a>
            </li>
          </ul>
        </nav>
        <p>Unaffiliated with GRE, RadioShack, or Whistler. All processing and data stay in your browser.</p>
      </footer>

      {writeOpen ? <WriteDialog onClose={() => setWriteOpen(false)} review={(before, after) => <ChangeList before={before} after={after} />} /> : null}
      {radioOpen ? <RadioDialog onClose={() => setRadioOpen(false)} onLoaded={() => (setTab("general"), setRestore(null))} /> : null}
      {compareOpen && store.bytes ? <CompareDialog current={store.bytes} currentName={store.label} onClose={() => setCompareOpen(false)} /> : null}
      {goOpen && img ? <GoToDialog img={img} onPick={goToHit} onClose={() => setGoOpen(false)} /> : null}
      {backupsOpen ? <BackupsDialog onClose={() => setBackupsOpen(false)} onOpened={() => (setBackupsOpen(false), setTab("general"))} /> : null}
      {updateState === "applying" || (updateState === "ready" && !updateLater) ? <UpdateNotice state={updateState} onLater={() => setUpdateLater(true)} /> : null}
      <Toasts />
    </div>
  );
}
