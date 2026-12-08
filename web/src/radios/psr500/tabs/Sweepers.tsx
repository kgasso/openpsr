// SPDX-License-Identifier: GPL-3.0-or-later
import {
  SWEEPER_ALL_BANDS_GROUPS,
  SWEEPER_PUBLIC_SAFETY_GROUPS,
  SWEEPER_TYPES,
  type SearchCommon,
  type Sweeper,
  defaultSweeper,
} from "@openpsr/core/psr500";
import { useMemo, useState } from "preact/hooks";
import { change, useImage } from "../../../shell/lib/useStore";
import { HitCount } from "../ui/HitCount";
import { CopyFromFileButton } from "./CopyFromFile";
import { Button, Check, ConfirmDialog, DataTable, Modal, Select, TextInput, toast, SubmitButton } from "../../../shell/ui/kit";
import { CommonSections, Flags, GroupChecks, delayText, flagText, opts } from "./searchCommon";

interface Row {
  h: number;
  o: Sweeper;
}

/** The groups the sweeper's current type uses; the other type's mask is kept but not shown. */
const active = (s: Sweeper) => (s.sweeperType === 1 ? { on: s.publicSafety, labels: SWEEPER_PUBLIC_SAFETY_GROUPS } : { on: s.allBands, labels: SWEEPER_ALL_BANDS_GROUPS });

export function Sweepers() {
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
  const [sel, setSel] = useState<number | null>(null);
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

  return (
    <>
      <header>
        <div class="grow">
          <h2>Sweepers</h2>
          <p>Spectrum sweepers step through whole bands, either every band the radio covers or just the public safety ones. Select a row to duplicate or delete it, double-click or press the pencil to edit.</p>
        </div>
      </header>
      <DataTable
        rows={rows}
        rowKey={(x) => x.h}
        onEdit={(x) => (setSel(x.h), setDlg({ kind: "edit", h: x.h }))}
        onSelect={(x) => setSel(x.h)}
        selectedKey={sel}
        editLabel={(x) => `Edit sweeper ${x.h} ${x.o.tag}`}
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
          { id: "tag", header: "Name", cell: (x) => x.o.tag || <span class="muted">(no name)</span>, text: (x) => x.o.tag },
          { id: "t", header: "Type", cell: (x) => SWEEPER_TYPES[x.o.sweeperType] ?? `#${x.o.sweeperType}` },
          { id: "g", header: "Groups", cell: (x) => `${active(x.o).on.length} of ${active(x.o).labels.length} on`, sort: (x) => active(x.o).on.length },
          { id: "s", header: "Special", cell: (x) => (x.o.special ? "yes" : "") },
          { id: "d", header: "Delay", cell: (x) => delayText(x.o) },
          { id: "fl", header: "Flags", cell: (x) => <Flags r={x.o} />, text: (x) => flagText(x.o) },
        ]}
      />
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
