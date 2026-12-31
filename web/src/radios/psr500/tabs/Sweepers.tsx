// SPDX-License-Identifier: GPL-3.0-or-later
import {
  LED_COLORS,
  SWEEPER_ALL_BANDS_GROUPS,
  SWEEPER_PUBLIC_SAFETY_GROUPS,
  SWEEPER_TYPES,
  type SearchCommon,
  type Sweeper,
  defaultSweeper,
} from "@openpsr/core/psr500";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { GoTarget } from "../lib/goto";
import { change, useImage } from "../../../shell/lib/useStore";
import { HitCount } from "../ui/HitCount";
import { AlertCell, AlertPopover, FlagChips, ListsPopover, SearchFlagsPopover, SweeperGroupsPopover } from "../ui/CellPopovers";
import { SheetShortcuts } from "../ui/SheetShortcuts";
import { useEditView } from "../ui/useEditView";
import { ledOptions } from "../lib/led";
import { needRoomFor } from "../lib/selection";
import { alertText, listsShort, listsText } from "../lib/sheet";
import { applySweepCell, checkSweepCell, isSweepCell, searchFlagList, sweepCellText, sweepClearedText, sweepSuggestions, type SweepCell } from "../lib/searchSheet";
import type { CellEditor, SheetProps } from "../../../shell/ui/sheet";
import { CopyFromFileButton } from "./CopyFromFile";
import { Button, Check, ConfirmDialog, DataTable, Modal, Segmented, Select, TextInput, toast, SubmitButton } from "../../../shell/ui/kit";
import { CommonSections, Flags, GroupChecks, delayText, flagText, opts } from "./searchCommon";

interface Row {
  h: number;
  o: Sweeper;
}

/** The groups the sweeper's current type uses; the other type's mask is kept but not shown. */
const active = (s: Sweeper) => (s.sweeperType === 1 ? { on: s.publicSafety, labels: SWEEPER_PUBLIC_SAFETY_GROUPS } : { on: s.allBands, labels: SWEEPER_ALL_BANDS_GROUPS });

const CELL_NAMES: Record<SweepCell, string> = { tag: "name", t: "type", g: "groups", s: "special setting", d: "delay", fl: "flags", l: "scan lists", al: "alert settings" };

export function Sweepers(props: { target?: GoTarget | null }) {
  const img = useImage();
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const h of img.sweepers()) {
      try {
        out.push({ h, o: img.getSweeper(h) });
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
  const target = props.target?.kind === "sweeper" ? props.target : null;
  useEffect(() => {
    if (target) setSel(target.index);
  }, [target?.n]);
  const [dlg, setDlg] = useState<{ kind: "edit" | "add"; h?: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const cur = rows.find((x) => x.h === sel);
  const editing = dlg?.kind === "edit" ? rows.find((x) => x.h === dlg.h) : undefined;

  const duplicate = () => {
    if (!cur) return;
    let made = -1;
    const err = change(`Duplicate sweeper ${cur.h}`, (i) => void (made = i.duplicateSweeper(cur.h)));
    if (err) return toast(err, "error");
    setSel(made);
    setDlg({ kind: "edit", h: made });
    toast(`Duplicated as sweeper ${made}`);
  };
  const remove = () => {
    if (!cur) return;
    const err = change(`Delete sweeper ${cur.h}`, (i) => i.deleteSweeper(cur.h));
    if (err) toast(err, "error");
    else toast(`Deleted sweeper ${cur.h}. Undo brings it back.`);
    setConfirmDel(false);
    setSel(null);
  };

  const editorFor = (col: SweepCell): CellEditor<Row> => ({
    initial: (x) => sweepCellText(col, x.o),
    suggestions: sweepSuggestions(col).length ? sweepSuggestions(col) : undefined,
    clearTo: sweepClearedText(col) ?? undefined,
    maxLength: col === "tag" ? 16 : undefined,
  });
  /** The columns that can be edited in place; the groups, scan lists, flags and alert cells open a small editor. */
  const editors: Record<SweepCell, CellEditor<Row>> = {
    tag: editorFor("tag"),
    t: editorFor("t"),
    g: { ...editorFor("g"), popover: (p) => <SweeperGroupsPopover rec={p.row.o} text={p.text} onText={p.onText} error={p.error} /> },
    s: editorFor("s"),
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
          check: (x, col, text) => (isSweepCell(col) ? checkSweepCell(x.o, col, text) : "That column is edited in the dialog."),
          commit: (edits) => {
            const only = edits.length === 1 ? edits[0]! : null;
            const label = only && isSweepCell(only.col) ? `Edit ${CELL_NAMES[only.col]} of sweeper ${only.row.h}` : `Edit ${edits.length} cells`;
            return change(label, (i) => {
              const made = new Map<number, Sweeper>();
              for (const e of edits) {
                if (!isSweepCell(e.col)) throw new Error("That column is edited in the dialog.");
                const res = applySweepCell(made.get(e.row.h) ?? i.getSweeper(e.row.h), e.col, e.text);
                if (!res.ok) throw new Error(res.error);
                made.set(e.row.h, res.obj);
              }
              for (const [h, o] of made) i.setSweeper(h, o);
            });
          },
          newRows: {
            blank: () => (needRoomFor(img, "sweeper"), { h: -1, o: { ...defaultSweeper(), tag: "" } }),
            what: () => "sweeper",
            add: (row, edits) => {
              let made = -1;
              const error = change("Add sweeper", (i) => {
                let obj = row.o;
                for (const e of edits) {
                  if (!isSweepCell(e.col)) throw new Error("That column is edited in the dialog.");
                  const res = applySweepCell(obj, e.col, e.text);
                  if (!res.ok) throw new Error(res.error);
                  obj = res.obj;
                }
                made = i.addSweeper(obj);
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
          <h2>Sweepers</h2>
          <p>
            Spectrum sweepers step through whole bands, either every band the radio covers or just the public safety ones. Select a row to duplicate or delete it.{" "}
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
        editLabel={(x) => `Edit sweeper ${x.h} ${x.o.tag}`}
        sheet={sheet}
        filterPlaceholder="Filter by name or type…"
        empty="This image has no sweepers. Add one."
        toolbar={
          <>
            <Button variant="primary" small onClick={() => setDlg({ kind: "add" })}>
              Add sweeper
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
          { id: "t", header: "Type", cell: (x) => SWEEPER_TYPES[x.o.sweeperType] ?? `#${x.o.sweeperType}`, editor: editors.t },
          { id: "g", header: "Groups", cell: (x) => `${active(x.o).on.length} of ${active(x.o).labels.length} on`, sort: (x) => active(x.o).on.length, editor: editors.g },
          { id: "s", header: "Special", cell: (x) => (x.o.special ? "yes" : ""), editor: editors.s },
          { id: "d", header: "Delay", cell: (x) => delayText(x.o), editor: editors.d },
          view === "sheet"
            ? { id: "fl", header: "Flags", cell: (x) => <FlagChips flags={searchFlagList(x.o)} />, text: (x) => flagText(x.o), title: (x) => searchFlagList(x.o).map((f) => f.word).join(", ") || "No flags set", editor: editors.fl }
            : { id: "fl", header: "Flags", cell: (x) => <Flags r={x.o} />, text: (x) => flagText(x.o) },
          ...(view === "sheet"
            ? [
                { id: "l", header: "Lists", cell: (x: Row) => listsShort(x.o), text: (x: Row) => sweepCellText("l", x.o), title: (x: Row) => listsText(x.o) || "No scan lists", editor: editors.l },
                { id: "al", header: "Alert", cell: (x: Row) => <AlertCell r={x.o} led={led} />, text: (x: Row) => alertText(x.o), title: (x: Row) => alertText(x.o, (i) => (led[i]?.custom ? `Custom (preset ${i})` : (LED_COLORS[i] ?? `#${i}`))), editor: editors.al },
              ]
            : []),
        ]}
      />
      {help ? <SheetShortcuts onClose={() => setHelp(false)} /> : null}
      {dlg?.kind === "add" ? (
        <SweeperDialog
          title="New sweeper"
          obj={defaultSweeper()}
          listNames={lists}
          onClose={() => setDlg(null)}
          onSave={(d) => {
            let made = -1;
            const err = change("Add sweeper", (i) => void (made = i.addSweeper(d)));
            if (!err) (setSel(made), toast(`Added sweeper ${made}`));
            return err;
          }}
        />
      ) : null}
      {editing ? (
        <SweeperDialog
          title={`Sweeper ${editing.h}${editing.o.tag ? `: ${editing.o.tag}` : ""}`}
          obj={editing.o}
          hits={img.hitCount(editing.h)}
          listNames={lists}
          onClose={() => setDlg(null)}
          onSave={(d, clearHits) => {
            const err = change(`Sweeper ${editing.h}`, (i) => {
              i.setSweeper(editing.h, d);
              if (clearHits) i.clearHitCounts([editing.h]);
            });
            if (!err) toast(`Sweeper ${editing.h} updated`);
            return err;
          }}
        />
      ) : null}
      {confirmDel && cur ? (
        <ConfirmDialog title="Delete sweeper?" confirmLabel="Delete" danger onClose={() => setConfirmDel(false)} onConfirm={remove}>
          <p>
            Delete sweeper {cur.h}
            {cur.o.tag ? ` “${cur.o.tag}”` : ""}? You can undo this.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function SweeperDialog(props: { title: string; obj: Sweeper; hits?: number; listNames: string[]; onClose: () => void; onSave: (d: Sweeper, clearHits: boolean) => string | null }) {
  const [clearHits, setClearHits] = useState(false);
  const [d, setD] = useState<Sweeper>({ ...props.obj, scanLists: [...props.obj.scanLists], allBands: [...props.obj.allBands], publicSafety: [...props.obj.publicSafety] });
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<Sweeper>) => setD((x) => ({ ...x, ...p }));
  const save = () => {
    const err = props.onSave(d, clearHits);
    if (err) return setError(err);
    props.onClose();
  };
  const publicSafety = d.sweeperType === 1;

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
        <h3>Sweeper</h3>
        <div class="form-grid">
          <TextInput label="Name" value={d.tag} maxLength={16} onChange={(v) => (patch({ tag: v }), null)} />
          <Select label="Search type" value={d.sweeperType} options={opts(SWEEPER_TYPES)} onChange={(v) => (patch({ sweeperType: v }), null)} />
        </div>
        <Check label="Special" checked={d.special} onChange={(v) => (patch({ special: v }), null)} />
        {props.hits !== undefined ? <HitCount count={props.hits} cleared={clearHits} onClear={() => setClearHits(true)} /> : null}
      </section>
      <GroupChecks
        title={publicSafety ? "Public Safety groups" : "All Bands frequency groups"}
        labels={publicSafety ? SWEEPER_PUBLIC_SAFETY_GROUPS : SWEEPER_ALL_BANDS_GROUPS}
        on={publicSafety ? d.publicSafety : d.allBands}
        onChange={(next) => patch(publicSafety ? { publicSafety: next } : { allBands: next })}
        note="Each type keeps its own choices; switching type does not change the other list."
      />
      <CommonSections d={d as SearchCommon} patch={(p) => patch(p as Partial<Sweeper>)} listNames={props.listNames} />
    </Modal>
  );
}
