// SPDX-License-Identifier: GPL-3.0-or-later
import { ALARMS, BACKLIGHT, listsText } from "@openpsr/core/psr500";
import { getPref, setPref } from "../../../shell/lib/prefs";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { formatDelimited } from "@openpsr/core";
import { formatMHz, pad2, parseIntIn, parseMHz } from "../lib/format";
import {
  type BatchChange,
  type Criteria,
  KINDS,
  KIND_NAMES,
  LIST_ACTIONS,
  type Kind,
  type ListAction,
  type Row,
  type Scope,
  TEXT_MATCHES,
  type TextMatch,
  applyBatch,
  applyListAction,
  countKinds,
  deleteRows,
  everything,
  inScope,
  listObjects,
  listingTable,
  listsAfter,
  matches,
  moveRowsToList,
  removalFor,
} from "../lib/listing";
import { change, useImage } from "../../../shell/lib/useStore";
import { LedSelect } from "../ui/LedSelect";
import { PrintSheetDialog } from "../ui/PrintSheetDialog";
import { Button, Check, ConfirmDialog, DataTable, ListsPicker, Modal, Pill, Segmented, Select, TextInput, toast } from "../../../shell/ui/kit";
import { ScanOrder } from "./ScanOrder";

const SEARCH = "search";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Where the Problems tab sends you: the Scan order view on one scope, with the list of systems in view when `systems` is set. `n` tells one jump from the next. */
export interface ScanOrderJump {
  scope: Scope;
  systems?: boolean;
  n: number;
}

type ListingView = "table" | "order";
const VIEW_KEY = "openpsr-listing-view";

/** The Scanlist mapping tab: the table of every object, or the Scan order of one list. The choice is remembered. */
export function Listing(props: { jump?: ScanOrderJump | null }) {
  const g = useImage().getGeneral();
  const [view, setViewState] = useState<ListingView>(() => (props.jump ? "order" : getPref(VIEW_KEY) === "order" ? "order" : "table"));
  const [scope, setScope] = useState<Scope>(() => props.jump?.scope ?? (g.defaultScanList >= 1 && g.defaultScanList <= 20 ? String(g.defaultScanList) : "1"));
  const setView = (v: ListingView) => {
    setPref(VIEW_KEY, v);
    setViewState(v);
  };
  const viewSwitch = (
    <Segmented<ListingView>
      label="View"
      inline
      value={view}
      options={[
        { value: "table", label: "Table" },
        { value: "order", label: "Scan order" },
      ]}
      onChange={setView}
    />
  );
  return view === "order" ? <ScanOrder viewSwitch={viewSwitch} scope={scope} setScope={setScope} focusSystems={props.jump?.systems ? props.jump.n : 0} /> : <ListingTable viewSwitch={viewSwitch} />;
}

function ListingTable(props: { viewSwitch: ComponentChildren }) {
  const img = useImage();
  const g = img.getGeneral();
  const all = useMemo(() => listObjects(img), [img]);
  const [scope, setScope] = useState<Scope>("all");
  const [criteria, setCriteria] = useState<Criteria | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [dlg, setDlg] = useState<"search" | "batch" | "delete" | "lists" | "moveto" | "print" | null>(null);
  useEffect(() => setChecked(new Set()), [scope, criteria]);

  const view = all.filter((r) => (scope === SEARCH ? !!criteria && matches(r, criteria) : inScope(r, scope)));
  const picked = view.filter((r) => checked.has(r.index));
  const counts = countKinds(view);
  const listNumber = /^\d+$/.test(scope) ? Number(scope) : null;
  const removal = removalFor(scope);

  const views = [
    { value: "all", label: "All scannable objects" },
    ...g.scanListNames.map((n, i) => ({ value: String(i + 1), label: `${pad2(i + 1)} – ${n.trimEnd()}` })),
    { value: "fav", label: "Favorites" },
    { value: "sky", label: "Skywarn" },
    { value: "none", label: "Unassigned objects" },
    ...(criteria ? [{ value: SEARCH, label: "Search results" }] : []),
  ];

  const act = (label: string, fn: Parameters<typeof change>[1], done: string) => {
    const err = change(label, fn);
    if (err) return err;
    setChecked(new Set());
    toast(done);
    return null;
  };
  const removeFromList = () => {
    if (!removal) return;
    const n = picked.length;
    const err = act(`Remove ${plural(n, "object")} from a list`, (i) => applyBatch(i, picked, { lists: removal }), `Removed ${plural(n, "object")} from this list`);
    if (err) toast(err, "error");
  };
  const counted = picked.filter((r) => r.hits > 0);
  const clearHits = () => {
    const n = counted.length;
    const err = act(`Clear the hit count of ${plural(n, "object")}`, (i) => i.clearHitCounts(counted.map((r) => r.index)), `Cleared ${plural(n, "hit count")}. Undo brings ${n === 1 ? "it" : "them"} back.`);
    if (err) toast(err, "error");
  };
  const copy = () => {
    const text = formatDelimited(listingTable(picked.length ? picked : view), "\t");
    const n = picked.length || view.length;
    (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"))).then(
      () => toast(`Copied ${plural(n, "row")} to the clipboard`),
      () => toast("The browser did not allow writing to the clipboard.", "error"),
    );
  };

  return (
    <>
      <header>
        <div class="grow">
          <h2>Scanlist mapping</h2>
          <p>Every scannable object in one place, by scan list or by search. Check rows to change their lists and alerts, clear their hit counts, remove them from a list, or delete them.</p>
        </div>
      </header>

      <div class="toolbar">
        {props.viewSwitch}
        <Select label="Show" value={scope} options={views} onChange={(v) => (setScope(v), null)} />
        {listNumber ? (
          <Check
            label="List enabled"
            checked={g.scanListEnabled[listNumber - 1]!}
            onChange={(v) => change(`Scan lists: list ${listNumber}`, (i) => i.setGeneral({ ...i.getGeneral(), scanListEnabled: i.getGeneral().scanListEnabled.map((e, k) => (k === listNumber - 1 ? v : e)) }))}
          />
        ) : null}
        <span class="grow" />
        <Button small onClick={() => setDlg("lists")} title="Copy, move or swap everything on one scan list with another">
          Copy, move or swap lists…
        </Button>
        <Button small onClick={() => setDlg("search")}>
          Search objects…
        </Button>
        <Button small onClick={() => setDlg("print")} title="A page of what is on each scan list, to print or save as a PDF">
          Print sheet…
        </Button>
      </div>
      <div class="toolbar" aria-label="Object counts">
        {KINDS.map((k) => (
          <Pill key={k}>
            {KIND_NAMES[k]} {counts[k]}
          </Pill>
        ))}
        <Pill>Total {view.length}</Pill>
      </div>

      <DataTable<Row>
        rows={view}
        rowKey={(r) => r.index}
        checked={checked}
        onCheck={(rows, on) =>
          setChecked((c) => {
            const n = new Set(c);
            for (const r of rows) on ? n.add(r.index) : n.delete(r.index);
            return n;
          })
        }
        filterPlaceholder="Filter these rows…"
        empty={scope === SEARCH ? "Nothing matches that search." : "No objects here."}
        toolbar={
          <>
            <Button small variant="primary" disabled={!picked.length} onClick={() => setDlg("batch")}>
              Edit lists and alerts…
            </Button>
            <Button small disabled={!picked.length || !listNumber} onClick={() => setDlg("moveto")} title={listNumber ? "Take the checked objects off the list being shown and put them on another" : "Choose a numbered scan list first"}>
              Move to list…
            </Button>
            <Button small disabled={!picked.length || !removal} onClick={removeFromList} title={removal ? "Take the checked objects off the list being shown" : "Choose a scan list, Favorites or Skywarn first"}>
              Remove from this list
            </Button>
            <Button small disabled={!counted.length} onClick={clearHits} title={counted.length ? "Reset the hit counts of the checked objects to 0" : "Check objects that have hits"}>
              Clear hit counts
            </Button>
            <Button small variant="danger" disabled={!picked.length} onClick={() => setDlg("delete")}>
              Delete
            </Button>
            <Button small disabled={!view.length} onClick={copy} title="Copy the checked rows, or all shown, as tab-separated text">
              Copy
            </Button>
          </>
        }
        columns={[
          { id: "ix", header: "Object", num: true, cell: (r) => String(r.index).padStart(4, "0"), sort: (r) => r.index },
          { id: "kind", header: "Type", cell: (r) => KIND_NAMES[r.kind] },
          { id: "value", header: "Frequency / ID", cell: (r) => r.value || <span class="muted">—</span>, text: (r) => r.value, sort: (r) => r.sortValue },
          { id: "tag", header: "Name", cell: (r) => r.tag || <span class="muted">(no name)</span>, text: (r) => r.tag },
          { id: "comment", header: "Squelch / system / search", cell: (r) => r.comment },
          { id: "delay", header: "Delay", cell: (r) => (r.delayEnabled ? `${(r.delayTenths / 10).toFixed(1)} s` : "off"), sort: (r) => (r.delayEnabled ? r.delayTenths : -1) },
          { id: "flags", header: "Flags", cell: (r) => [r.priority ? "Pri" : "", r.lockout ? "L/O" : ""].filter(Boolean).join(" ") },
          { id: "mode", header: "Mode", cell: (r) => r.mode },
          { id: "lists", header: "Scan lists", cell: (r) => <span class="mono">{listsText(r)}</span>, text: (r) => listsText(r) },
          { id: "hits", header: "Hits", num: true, cell: (r) => r.hits, sort: (r) => r.hits },
        ]}
      />

      {dlg === "print" ? <PrintSheetDialog onClose={() => setDlg(null)} /> : null}
      {dlg === "search" ? (
        <SearchDialog
          initial={criteria ?? everything()}
          onClose={() => setDlg(null)}
          onSearch={(c) => (setCriteria(c), setScope(SEARCH), setDlg(null))}
        />
      ) : null}
      {dlg === "batch" && picked.length ? (
        <BatchDialog
          rows={picked}
          names={g.scanListNames}
          onClose={() => setDlg(null)}
          onApply={(c) => act(`Edit lists and alerts of ${plural(picked.length, "object")}`, (i) => applyBatch(i, picked, c), `Changed ${plural(picked.length, "object")}`)}
        />
      ) : null}
      {dlg === "lists" ? (
        <ListActionsDialog
          rows={all}
          names={g.scanListNames}
          start={listNumber}
          onClose={() => setDlg(null)}
          onApply={(action, a, b, names) => {
            let n = 0;
            const verb = { copy: "Copied", move: "Moved", swap: "Swapped" }[action];
            const err = act(`${verb} scan lists ${a} and ${b}`, (i) => void (n = applyListAction(i, action, a, b, names)), `${verb} scan lists ${a} and ${b}. Undo takes it back.`);
            if (!err && n === 0) toast("No object was on the first list, so nothing changed apart from any names.");
            return err;
          }}
        />
      ) : null}
      {dlg === "moveto" && picked.length && listNumber ? (
        <MoveToListDialog
          count={picked.length}
          from={listNumber}
          names={g.scanListNames}
          onClose={() => setDlg(null)}
          onApply={(to) => act(`Move ${plural(picked.length, "object")} to scan list ${to}`, (i) => moveRowsToList(i, picked, listNumber, to), `Moved ${plural(picked.length, "object")} from list ${listNumber} to list ${to}`)}
        />
      ) : null}
      {dlg === "delete" && picked.length ? (
        <ConfirmDialog
          title="Delete objects?"
          confirmLabel="Delete"
          danger
          onClose={() => setDlg(null)}
          onConfirm={() => {
            const err = act(`Delete ${plural(picked.length, "object")}`, (i) => deleteRows(i, picked), `Deleted ${plural(picked.length, "object")}. Undo brings ${picked.length === 1 ? "it" : "them"} back.`);
            if (err) toast(err, "error");
            setDlg(null);
          }}
        >
          <p>Delete {plural(picked.length, "checked object")}? You can undo this.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ search

function SearchDialog(props: { initial: Criteria; onClose: () => void; onSearch: (c: Criteria) => void }) {
  const i = props.initial;
  const mhz = (hz: number) => formatMHz(hz);
  const [lockout, setLockout] = useState(i.lockout);
  const [kinds, setKinds] = useState<ReadonlySet<Kind>>(i.kinds);
  const [useFreq, setUseFreq] = useState(!!i.freq);
  const [fLo, setFLo] = useState(i.freq ? mhz(i.freq.lo) : "");
  const [fHi, setFHi] = useState(i.freq && i.freq.hi !== i.freq.lo ? mhz(i.freq.hi) : "");
  const [useTg, setUseTg] = useState(!!i.tg);
  const [tLo, setTLo] = useState(i.tg ? String(i.tg.lo) : "");
  const [tHi, setTHi] = useState(i.tg && i.tg.hi !== i.tg.lo ? String(i.tg.hi) : "");
  const [useText, setUseText] = useState(!!i.text);
  const [match, setMatch] = useState<TextMatch>(i.text?.match ?? "contains");
  const [value, setValue] = useState(i.text?.value ?? "");
  const [caseSensitive, setCaseSensitive] = useState(i.text?.caseSensitive ?? false);
  const [error, setError] = useState<string | null>(null);

  const range = (lo: string, hi: string, parse: (s: string) => { ok: true; value: number } | { ok: false; error: string }, what: string) => {
    const a = parse(lo.trim());
    if (!a.ok) return `${what}: ${a.error}`;
    if (hi.trim() === "" || Number(hi) === 0) return { lo: a.value, hi: a.value };
    const b = parse(hi.trim());
    if (!b.ok) return `${what}: ${b.error}`;
    if (b.value < a.value) return `${what}: the high end is below the low end`;
    return { lo: a.value, hi: b.value };
  };

  const search = () => {
    const c: Criteria = { lockout, kinds };
    if (useFreq) {
      const r = range(fLo, fHi, parseMHz, "Frequency");
      if (typeof r === "string") return setError(r);
      c.freq = r;
    }
    if (useTg) {
      const r = range(tLo, tHi, (s) => parseIntIn(s, 0, 65535), "Talkgroup ID");
      if (typeof r === "string") return setError(r);
      c.tg = r;
    }
    if (useText) c.text = { match, value, caseSensitive };
    props.onSearch(c);
  };

  return (
    <Modal
      title="Search objects"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={kinds.size === 0} onClick={search}>
            Search
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <div class="section-grid">
        <section class="section">
          <h3>Lockout and types</h3>
          <Select
            label="Lockout status"
            value={lockout}
            options={[
              { value: "all", label: "All objects" },
              { value: "locked", label: "Locked out only" },
              { value: "active", label: "Active only" },
            ]}
            onChange={(v) => (setLockout(v as Criteria["lockout"]), null)}
          />
          {KINDS.map((k) => (
            <Check
              key={k}
              label={KIND_NAMES[k]}
              checked={kinds.has(k)}
              onChange={(on) => (setKinds((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; }), null)}
            />
          ))}
        </section>
        <section class="section">
          <h3>Frequency range</h3>
          <Check label="Search a frequency range (conventional only)" checked={useFreq} onChange={(v) => (setUseFreq(v), null)} />
          <div class="form-grid">
            <TextInput label="Low (MHz)" value={fLo} mono disabled={!useFreq} onChange={(v) => (setFLo(v), null)} />
            <TextInput label="High (MHz)" value={fHi} mono disabled={!useFreq} hint="Blank for a single frequency" onChange={(v) => (setFHi(v), null)} />
          </div>
        </section>
        <section class="section">
          <h3>Talkgroup range</h3>
          <Check label="Search a talkgroup ID range (trunked only)" checked={useTg} onChange={(v) => (setUseTg(v), null)} />
          <div class="form-grid">
            <TextInput label="Low ID" value={tLo} mono disabled={!useTg} onChange={(v) => (setTLo(v), null)} />
            <TextInput label="High ID" value={tHi} mono disabled={!useTg} hint="Blank for a single ID; IDs are the decimal values, across all systems" onChange={(v) => (setTHi(v), null)} />
          </div>
        </section>
        <section class="section">
          <h3>Name</h3>
          <Check label="Search the name" checked={useText} onChange={(v) => (setUseText(v), null)} />
          <div class="form-grid">
            <Select label="Name" value={match} disabled={!useText} options={TEXT_MATCHES} onChange={(v) => (setMatch(v), null)} />
            <TextInput label="This text" value={value} disabled={!useText} onChange={(v) => (setValue(v), null)} />
          </div>
          <Check label="Case sensitive" checked={caseSensitive} disabled={!useText} onChange={(v) => (setCaseSensitive(v), null)} />
        </section>
      </div>
    </Modal>
  );
}

// -------------------------------------------------------------- whole lists

const listOptions = (names: readonly string[]) => Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: `${pad2(i + 1)} – ${(names[i] ?? "").trimEnd() || `List ${i + 1}`}` }));

function ListActionsDialog(props: {
  rows: readonly Row[];
  names: string[];
  /** the list being shown, to start from */
  start: number | null;
  onClose: () => void;
  onApply: (action: ListAction, a: number, b: number, names: boolean) => string | null;
}) {
  const [action, setAction] = useState<ListAction>("copy");
  const [a, setA] = useState(props.start ?? 1);
  const [b, setB] = useState(props.start === 2 ? 3 : props.start ? 2 : 2);
  const [names, setNames] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = LIST_ACTIONS.find((x) => x.value === action)!;
  const onA = props.rows.filter((r) => r.scanLists.includes(a)).length;
  const onB = props.rows.filter((r) => r.scanLists.includes(b)).length;
  const touched = a === b ? 0 : props.rows.filter((r) => listsAfter(r.scanLists, action, a, b).join() !== r.scanLists.join()).length;
  const run = () => {
    const err = props.onApply(action, a, b, names && action !== "move");
    if (err) return setError(err);
    props.onClose();
  };
  return (
    <Modal
      title="Copy, move or swap scan lists"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={a === b} onClick={run}>
            {info.label}
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <Select label="Action" value={action} options={LIST_ACTIONS.map((x) => ({ value: x.value, label: x.label }))} onChange={(v) => (setAction(v as ListAction), null)} hint={info.hint} />
      <Select label={action === "swap" ? "First list" : "From list"} value={a} options={listOptions(props.names)} onChange={(v) => (setA(Number(v)), null)} />
      <Select label={action === "swap" ? "Second list" : "To list"} value={b} options={listOptions(props.names)} onChange={(v) => (setB(Number(v)), null)} />
      {a === b ? <div class="banner warn" role="note">Choose two different lists.</div> : null}
      {action !== "move" ? <Check label={action === "swap" ? "Swap the two names too" : "Copy the name too"} checked={names} onChange={(v) => (setNames(v), null)} /> : null}
      <p class="muted small">
        List {a} has {plural(onA, "object")} and list {b} has {plural(onB, "object")}; this changes {plural(touched, "object")}. It covers channels, talkgroups, searches and sweepers. Favorites,
        Skywarn and whether a list is enabled are not changed. Undo takes it back.
      </p>
    </Modal>
  );
}

function MoveToListDialog(props: { count: number; from: number; names: string[]; onClose: () => void; onApply: (to: number) => string | null }) {
  const [to, setTo] = useState(props.from === 1 ? 2 : 1);
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    const err = props.onApply(to);
    if (err) return setError(err);
    props.onClose();
  };
  return (
    <Modal
      title={`Move ${plural(props.count, "object")} to another list`}
      size="narrow"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={to === props.from} onClick={run}>
            Move
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">The checked objects are taken off list {props.from} and put on the list below. Their other lists, Favorites and Skywarn stay as they are.</p>
      <Select label="To list" value={to} options={listOptions(props.names)} onChange={(v) => (setTo(Number(v)), null)} />
      {to === props.from ? <div class="banner warn" role="note">Choose a different list.</div> : null}
    </Modal>
  );
}

// ------------------------------------------------------------------- batch

function BatchDialog(props: { rows: Row[]; names: string[]; onClose: () => void; onApply: (c: BatchChange) => string | null }) {
  const img = useImage();
  const one = props.rows.length === 1 ? props.rows[0]! : null;
  const first = one ? (one.kind === "CONV" ? img.getConventional(one.index) : one.kind === "TGRP" ? img.getTalkgroup(one.index) : one.kind === "SRCH" ? img.getSearchObject(one.index) : img.getSweeper(one.index)) : null;
  const [on, setOn] = useState({ lists: false, alarm: false, backlight: false, ledColor: false, ledLatch: false, ledFlash: false });
  const [how, setHow] = useState<"add" | "remove" | "set">(one ? "set" : "add");
  const [lists, setLists] = useState({ lists: first ? [...first.scanLists] : ([] as number[]), favorites: first?.favorites ?? false, skywarn: first?.skywarn ?? false });
  const [alarm, setAlarm] = useState(first?.alarm ?? 0);
  const [backlight, setBacklight] = useState(first?.backlight ?? 0);
  const [ledColor, setLedColor] = useState(first?.ledColor ?? 0);
  const [ledLatch, setLedLatch] = useState(first?.ledLatch ?? false);
  const [ledFlash, setLedFlash] = useState(first?.ledFlash ?? false);
  const [error, setError] = useState<string | null>(null);

  const part = (k: keyof typeof on, label: string) => <Check label={label} checked={on[k]} onChange={(v) => (setOn((o) => ({ ...o, [k]: v })), null)} />;
  const run = () => {
    const c: BatchChange = {};
    if (on.lists) c.lists = { how, scanLists: lists.lists, favorites: lists.favorites, skywarn: lists.skywarn };
    if (on.alarm) c.alarm = alarm;
    if (on.backlight) c.backlight = backlight;
    if (on.ledColor) c.ledColor = ledColor;
    if (on.ledLatch) c.ledLatch = ledLatch;
    if (on.ledFlash) c.ledFlash = ledFlash;
    const err = props.onApply(c);
    if (err) return setError(err);
    props.onClose();
  };
  const nothing = !Object.values(on).some(Boolean);
  return (
    <Modal
      title={`Lists and alerts: ${plural(props.rows.length, "object")}`}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={nothing} onClick={run}>
            Apply
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">Only the parts you check are changed, on every selected object.</p>
      <section class="section">
        {part("lists", "Change scan lists")}
        <Select
          label="How"
          value={how}
          disabled={!on.lists}
          options={[
            { value: "add", label: "Add these lists" },
            { value: "remove", label: "Remove these lists" },
            { value: "set", label: "Use exactly these lists" },
          ]}
          onChange={(v) => (setHow(v as typeof how), null)}
        />
        <fieldset class="group" disabled={!on.lists}>
          <ListsPicker lists={lists.lists} favorites={lists.favorites} skywarn={lists.skywarn} names={props.names} onChange={setLists} />
        </fieldset>
      </section>
      <section class="section">
        <h3>Alerts</h3>
        {part("alarm", "Change alarm type")}
        <Select label="Alarm type" value={alarm} disabled={!on.alarm} options={ALARMS.map((label, value) => ({ value, label }))} onChange={(v) => (setAlarm(v), null)} />
        {part("backlight", "Change backlight")}
        <Select label="Backlight" value={backlight} disabled={!on.backlight} options={BACKLIGHT.map((label, value) => ({ value, label }))} onChange={(v) => (setBacklight(v), null)} />
        {part("ledColor", "Change LED color")}
        <fieldset class="group" disabled={!on.ledColor}>
          <LedSelect value={ledColor} onChange={(v) => (setLedColor(v), null)} />
        </fieldset>
        {part("ledLatch", "Change LED latch")}
        <Check label="LED latch" checked={ledLatch} disabled={!on.ledLatch} onChange={(v) => (setLedLatch(v), null)} />
        {part("ledFlash", "Change LED flash")}
        <Check label="LED flash" checked={ledFlash} disabled={!on.ledFlash} onChange={(v) => (setLedFlash(v), null)} />
      </section>
    </Modal>
  );
}
