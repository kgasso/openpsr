// SPDX-License-Identifier: GPL-3.0-or-later
import {
  LED_COLORS,
  LOCKOUT_CAPACITY,
  type LimitSearch,
  SEARCH_MODES,
  SERVICE_GROUPS,
  SERVICE_TYPES,
  type SearchCommon,
  type SearchObject,
  type ServiceSearch,
  defaultLimitSearch,
  defaultServiceSearch,
} from "@openpsr/core/psr500";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { GoTarget } from "../lib/goto";
import { formatMHz, parseMHz } from "../lib/format";
import { change, useImage } from "../../../shell/lib/useStore";
import { HitCount } from "../ui/HitCount";
import { AlertCell, AlertPopover, FlagChips, ListsPopover, RangePopover, SearchFlagsPopover, ServicePopover } from "../ui/CellPopovers";
import { SheetShortcuts } from "../ui/SheetShortcuts";
import { useEditView } from "../ui/useEditView";
import { ledOptions } from "../lib/led";
import { needRoomFor } from "../lib/selection";
import { alertText, listsShort, listsText } from "../lib/sheet";
import { applySearchCell, checkSearchCell, isSearchCell, searchCellText, searchClearedText, searchFlagList, searchSuggestions, type SearchCell } from "../lib/searchSheet";
import type { CellEditor, SheetProps } from "../../../shell/ui/sheet";
import { CopyFromFileButton } from "./CopyFromFile";
import { Button, ConfirmDialog, DataTable, Field, MHzInput, Modal, Segmented, Select, TextInput, toast, SubmitButton } from "../../../shell/ui/kit";
import { CommonSections, Flags, GroupChecks, delayText, flagText, opts } from "./searchCommon";

interface Row {
  h: number;
  o: SearchObject;
}

const kindName = (o: SearchObject) => (o.type === "limit" ? "Limit" : "Service");
const CELL_NAMES: Record<SearchCell, string> = { tag: "name", r: "range or service", m: "mode", d: "delay", fl: "flags", l: "scan lists", al: "alert settings" };

function describe(o: SearchObject): string {
  if (o.type === "limit") return `${formatMHz(o.lowHz)} to ${formatMHz(o.highHz)} MHz`;
  const total = SERVICE_GROUPS[o.serviceType]?.length ?? 0;
  const name = SERVICE_TYPES[o.serviceType] ?? `Service #${o.serviceType}`;
  if (total === 0) return name;
  return `${name} (${o.enabled.filter((n) => n < total).length} of ${total} on)`;
}

export function Search(props: { target?: GoTarget | null }) {
  const img = useImage();
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const h of img.searchObjects()) {
      try {
        out.push({ h, o: img.getSearchObject(h) });
      } catch {
        // reported on the Problems tab
      }
    }
    return out;
  }, [img]);
  const lists = img.getGeneral().scanListNames;
  const ledPresets = img.getGeneral().ledPresets;
  const led = useMemo(() => ledOptions(ledPresets), [ledPresets.map((x) => x.join(",")).join(";")]);
  const [view, chooseView] = useEditView();
  const [help, setHelp] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const target = props.target?.kind === "search" ? props.target : null;
  useEffect(() => {
    if (target) setSel(target.index);
  }, [target?.n]);
  const [dlg, setDlg] = useState<{ kind: "edit" | "add"; type?: "limit" | "service"; h?: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const cur = rows.find((x) => x.h === sel);
  const editing = dlg?.kind === "edit" ? rows.find((x) => x.h === dlg.h) : undefined;

  const duplicate = () => {
    if (!cur) return;
    let made = -1;
    const err = change(`Duplicate search ${cur.h}`, (i) => void (made = i.duplicateSearchObject(cur.h)));
    if (err) return toast(err, "error");
    setSel(made);
    setDlg({ kind: "edit", h: made });
    toast(`Duplicated as search object ${made}`);
  };
  const remove = () => {
    if (!cur) return;
    const err = change(`Delete search ${cur.h}`, (i) => i.deleteSearchObject(cur.h));
    if (err) toast(err, "error");
    else toast(`Deleted search object ${cur.h}. Undo brings it back.`);
    setConfirmDel(false);
    setSel(null);
  };

  const editorFor = (col: SearchCell): CellEditor<Row> => ({
    initial: (x) => searchCellText(col, x.o),
    suggestions: searchSuggestions(col).length ? searchSuggestions(col) : undefined,
    clearTo: searchClearedText(col) ?? undefined,
    maxLength: col === "tag" ? 16 : undefined,
  });
  /** The columns that can be edited in place; the range or service, scan lists, flags and alert cells open a small editor. */
  const editors: Record<SearchCell, CellEditor<Row>> = {
    tag: editorFor("tag"),
    r: {
      ...editorFor("r"),
      popover: (p) => (p.row.o.type === "service" ? <ServicePopover rec={p.row.o} text={p.text} onText={p.onText} error={p.error} /> : <RangePopover rec={p.row.o} text={p.text} onText={p.onText} error={p.error} />),
    },
    m: editorFor("m"),
    d: editorFor("d"),
    l: { ...editorFor("l"), typeSeeds: true, popover: (p) => <ListsPopover rec={p.row.o} text={p.text} onText={p.onText} error={p.error} names={lists} /> },
    fl: { ...editorFor("fl"), popover: (p) => <SearchFlagsPopover rec={p.row.o} text={p.text} onText={p.onText} error={p.error} /> },
    al: { ...editorFor("al"), popover: (p) => <AlertPopover rec={p.row.o} text={p.text} onText={p.onText} error={p.error} led={led} /> },
  };
  /** Typing into the table: each cell is checked as the dialog would, and a paste or fill is one undo step. */
  const sheet: SheetProps<Row> | undefined =
    view === "sheet"
      ? {
          onHelp: () => setHelp(true),
          check: (x, col, text) => (isSearchCell(col) ? checkSearchCell(x.o, col, text) : "That column is edited in the dialog."),
          commit: (edits) => {
            const only = edits.length === 1 ? edits[0]! : null;
            const label = only && isSearchCell(only.col) ? `Edit ${CELL_NAMES[only.col]} of search ${only.row.h}` : `Edit ${edits.length} cells`;
            return change(label, (i) => {
              const made = new Map<number, SearchObject>();
              for (const e of edits) {
                if (!isSearchCell(e.col)) throw new Error("That column is edited in the dialog.");
                const res = applySearchCell(made.get(e.row.h) ?? i.getSearchObject(e.row.h), e.col, e.text);
                if (!res.ok) throw new Error(res.error);
                made.set(e.row.h, res.obj);
              }
              for (const [h, o] of made) i.setSearchObject(h, o);
            });
          },
          newRows: {
            // The same kind of search as the row it follows; the name is left for the user to type.
            blank: (like) => (needRoomFor(img, "search object"), { h: -1, o: { ...(like?.o.type === "service" ? defaultServiceSearch() : defaultLimitSearch()), tag: "" } }),
            what: (row) => (row.o.type === "service" ? "service search" : "limit search"),
            add: (row, edits) => {
              let made = -1;
              const error = change("Add search", (i) => {
                let obj = row.o;
                for (const e of edits) {
                  if (!isSearchCell(e.col)) throw new Error("That column is edited in the dialog.");
                  const res = applySearchCell(obj, e.col, e.text);
                  if (!res.ok) throw new Error(res.error);
                  obj = res.obj;
                }
                made = i.addSearchObject(obj);
              });
              if (error) return { error };
              setSel(made);
              return { key: made };
            },
          },
        }
      : undefined;

  return (
    <>
      <header>
        <div class="grow">
          <h2>Search</h2>
          <p>
            Limit searches sweep a frequency range; service searches sweep a service such as Public Safety or Marine. Select a row to duplicate or delete it.{" "}
            {view === "sheet" ? "Click a cell and type to change it here; press the pencil for everything else." : "Double-click or press the pencil to edit."}
          </p>
        </div>
        <Segmented
          label="Edit in"
          inline
          value={view}
          options={[
            { value: "dialog", label: "Dialog" },
            { value: "sheet", label: "Spreadsheet" },
          ]}
          onChange={chooseView}
          hint={undefined}
        />
        {view === "sheet" ? (
          <Button small onClick={() => setHelp(true)} title="The keys that work in the table (also the ? key)">
            Shortcuts <kbd>?</kbd>
          </Button>
        ) : null}
      </header>
      <DataTable
        rows={rows}
        rowKey={(x) => x.h}
        onEdit={(x) => (setSel(x.h), setDlg({ kind: "edit", h: x.h }))}
        onSelect={(x) => setSel(x.h)}
        selectedKey={sel}
        reveal={target ? { key: target.index, n: target.n } : undefined}
        editLabel={(x) => `Edit search ${x.h} ${x.o.tag}`}
        sheet={sheet}
        filterPlaceholder="Filter by name, range, service…"
        empty="This image has no search objects. Add one."
        toolbar={
          <>
            <Button variant="primary" small onClick={() => setDlg({ kind: "add", type: "limit" })}>
              Add limit search
            </Button>
            <Button variant="primary" small onClick={() => setDlg({ kind: "add", type: "service" })}>
              Add service search
            </Button>
            <CopyFromFileButton initial="searches" />
            <Button small disabled={!cur} onClick={duplicate}>
              Duplicate
            </Button>
            <Button small variant="danger" disabled={!cur} onClick={() => setConfirmDel(true)}>
              Delete
            </Button>
          </>
        }
        columns={[
          { id: "n", header: "#", num: true, cell: (x) => x.h, sort: (x) => x.h, text: (x) => String(x.h) },
          { id: "tag", header: "Name", cell: (x) => x.o.tag || <span class="muted">(no name)</span>, text: (x) => x.o.tag, editor: editors.tag },
          { id: "k", header: "Type", cell: (x) => kindName(x.o) },
          { id: "r", header: "Searches", cell: (x) => describe(x.o), sort: (x) => (x.o.type === "limit" ? x.o.lowHz : -1), editor: editors.r },
          { id: "m", header: "Mode", cell: (x) => SEARCH_MODES[x.o.mode] ?? `#${x.o.mode}`, editor: editors.m },
          { id: "d", header: "Delay", cell: (x) => delayText(x.o), editor: editors.d },
          view === "sheet"
            ? { id: "fl", header: "Flags", cell: (x) => <FlagChips flags={searchFlagList(x.o)} />, text: (x) => flagText(x.o), title: (x) => searchFlagList(x.o).map((f) => f.word).join(", ") || "No flags set", editor: editors.fl }
            : { id: "fl", header: "Flags", cell: (x) => <Flags r={x.o} />, text: (x) => flagText(x.o) },
          ...(view === "sheet"
            ? [
                { id: "l", header: "Lists", cell: (x: Row) => listsShort(x.o), text: (x: Row) => searchCellText("l", x.o), title: (x: Row) => listsText(x.o) || "No scan lists", editor: editors.l },
                { id: "al", header: "Alert", cell: (x: Row) => <AlertCell r={x.o} led={led} />, text: (x: Row) => alertText(x.o), title: (x: Row) => alertText(x.o, (i) => (led[i]?.custom ? `Custom (preset ${i})` : (LED_COLORS[i] ?? `#${i}`))), editor: editors.al },
              ]
            : []),
        ]}
      />
      {help ? <SheetShortcuts onClose={() => setHelp(false)} /> : null}
      {dlg?.kind === "add" ? (
        <SearchDialog
          title={dlg.type === "limit" ? "New limit search" : "New service search"}
          obj={dlg.type === "limit" ? defaultLimitSearch() : defaultServiceSearch()}
          listNames={lists}
          onClose={() => setDlg(null)}
          onSave={(d) => {
            let made = -1;
            const err = change("Add search", (i) => void (made = i.addSearchObject(d)));
            if (!err) (setSel(made), toast(`Added search object ${made}`));
            return err;
          }}
        />
      ) : null}
      {editing ? (
        <SearchDialog
          title={`Search ${editing.h}${editing.o.tag ? `: ${editing.o.tag}` : ""}`}
          obj={editing.o}
          hits={img.hitCount(editing.h)}
          listNames={lists}
          onClose={() => setDlg(null)}
          onSave={(d, clearHits) => {
            const err = change(`Search ${editing.h}`, (i) => {
              i.setSearchObject(editing.h, d);
              if (clearHits) i.clearHitCounts([editing.h]);
            });
            if (!err) toast(`Search ${editing.h} updated`);
            return err;
          }}
        />
      ) : null}
      {confirmDel && cur ? (
        <ConfirmDialog title="Delete search object?" confirmLabel="Delete" danger onClose={() => setConfirmDel(false)} onConfirm={remove}>
          <p>
            Delete search object {cur.h}
            {cur.o.tag ? ` “${cur.o.tag}”` : ""}? You can undo this.
          </p>
        </ConfirmDialog>
      ) : null}
      <Lockouts />
    </>
  );
}

function SearchDialog(props: { title: string; obj: SearchObject; hits?: number; listNames: string[]; onClose: () => void; onSave: (d: SearchObject, clearHits: boolean) => string | null }) {
  const [clearHits, setClearHits] = useState(false);
  const [d, setD] = useState<SearchObject>({ ...props.obj, scanLists: [...props.obj.scanLists], ...(props.obj.type === "service" ? { enabled: [...props.obj.enabled] } : {}) } as SearchObject);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<SearchObject>) => setD((x) => ({ ...x, ...p }) as SearchObject);
  const save = () => {
    const err = props.onSave(d, clearHits);
    if (err) return setError(err);
    props.onClose();
  };
  const svc = d.type === "service" ? (d as ServiceSearch) : null;
  const lim = d.type === "limit" ? (d as LimitSearch) : null;

  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <SubmitButton variant="primary" onClick={save}>
            Save
          </SubmitButton>
        </>
      }
    >
      {error ? (
        <div class="banner error" role="alert">
          {error}
        </div>
      ) : null}
      <section class="section">
        <h3>{lim ? "Limit search" : "Service search"}</h3>
        <div class="form-grid">
          <TextInput label="Name" value={d.tag} maxLength={16} onChange={(v) => (patch({ tag: v }), null)} />
          <Select label="Mode" value={d.mode} options={opts(SEARCH_MODES)} onChange={(v) => (patch({ mode: v }), null)} />
          {lim ? (
            <>
              <MHzInput label="Low frequency" hz={lim.lowHz} onChange={(v) => (patch({ lowHz: v }), null)} />
              <MHzInput label="High frequency" hz={lim.highHz} onChange={(v) => (patch({ highHz: v }), null)} />
            </>
          ) : null}
          {svc ? (
            <Select
              label="Service type"
              value={svc.serviceType}
              options={opts(SERVICE_TYPES)}
              hint="Changing the type turns every group back on."
              onChange={(v) => (patch({ serviceType: v, enabled: Array.from({ length: 64 }, (_, i) => i) } as Partial<SearchObject>), null)}
            />
          ) : null}
        </div>
        {props.hits !== undefined ? <HitCount count={props.hits} cleared={clearHits} onClear={() => setClearHits(true)} /> : null}
      </section>
      {svc ? (
        <GroupChecks
          title={`${SERVICE_TYPES[svc.serviceType] ?? "Service"} ${svc.serviceType === 3 || svc.serviceType === 4 || svc.serviceType === 5 ? "channels" : "groups"}`}
          labels={SERVICE_GROUPS[svc.serviceType] ?? []}
          on={svc.enabled}
          onChange={(enabled) => patch({ enabled } as Partial<SearchObject>)}
          note={svc.serviceType >= 3 && svc.serviceType <= 5 ? "Check the channels to search. Their frequencies are not shown yet." : "Check the ones to search."}
        />
      ) : null}
      <CommonSections d={d as SearchCommon} patch={(p) => patch(p as Partial<SearchObject>)} listNames={props.listNames} />
    </Modal>
  );
}

// ------------------------------------------------------------------ lockouts

function Lockouts() {
  const img = useImage();
  const freqs = img.getLockouts();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const add = () => {
    const p = parseMHz(text);
    if (!p.ok) return setError(p.error);
    const err = change("Add lockout", (i) => i.setLockouts([...i.getLockouts(), p.value]));
    if (err) return setError(err);
    setError(null);
    setText("");
    toast(`Locked out ${formatMHz(p.value)} MHz`);
  };
  const remove = (hz: number) => {
    const err = change(`Remove lockout ${formatMHz(hz)}`, (i) => i.setLockouts(i.getLockouts().filter((f) => f !== hz)));
    if (err) toast(err, "error");
  };

  return (
    <section class="section lockouts" aria-label="Search and sweeper lockouts">
      <h3>Search and sweeper lockouts</h3>
      <p class="small muted">
        Frequencies that every search and sweeper skips. The radio keeps them in order, so the list is sorted for you. Room for {LOCKOUT_CAPACITY}.
      </p>
      <div class="toolbar">
        <Field label="Frequency to lock out (MHz)" id="lockout-add" error={error} hint="For example 162.55">
          <input
            id="lockout-add"
            class="input mono"
            inputMode="decimal"
            value={text}
            onInput={(e) => (setText(e.currentTarget.value), setError(null))}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
        </Field>
        <Button small variant="primary" onClick={add} disabled={text.trim() === ""}>
          Add
        </Button>
        <span class="grow" />
        <span class="muted small">
          {freqs.length} of {LOCKOUT_CAPACITY}
        </span>
        <Button small variant="danger" disabled={freqs.length === 0} onClick={() => setConfirmClear(true)}>
          Clear all
        </Button>
      </div>
      {freqs.length === 0 ? (
        <p class="muted">No frequencies are locked out.</p>
      ) : (
        <ul class="lockout-list">
          {freqs.map((hz) => (
            <li key={hz}>
              <span class="mono">{formatMHz(hz)} MHz</span>
              <Button small variant="ghost" aria-label={`Remove ${formatMHz(hz)} MHz`} title="Remove" onClick={() => remove(hz)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {confirmClear ? (
        <ConfirmDialog
          title="Clear every lockout?"
          confirmLabel="Clear all"
          danger
          onClose={() => setConfirmClear(false)}
          onConfirm={() => {
            const err = change("Clear lockouts", (i) => i.setLockouts([]));
            if (err) toast(err, "error");
            else toast("Cleared the lockout list. Undo brings it back.");
            setConfirmClear(false);
          }}
        >
          <p>Remove all {freqs.length} locked-out frequencies? You can undo this.</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
