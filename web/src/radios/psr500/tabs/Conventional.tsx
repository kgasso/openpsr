// SPDX-License-Identifier: GPL-3.0-or-later
import {
  ALARMS,
  BACKLIGHT,
  CTCSS_TONES,
  DCS_CODES,
  type Conventional as Conv,
  LED_COLORS,
  MODES,
  SQUELCH_TYPES,
  defaultConventional,
  delaySeconds,
  describeLists,
  describeSquelch,
} from "@openpsr/core/psr500";
import { formatCsv } from "@openpsr/core";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { GoTarget } from "../lib/goto";
import { DELAY_TENTHS, formatDelay, formatMHz, hex } from "../lib/format";
import { channelCsvFor, duplicateMany, nameList, needRoomFor, pickRows, pruneChecked } from "../lib/selection";
import { exportNote } from "../lib/problems";
import { change, store, useImage } from "../../../shell/lib/useStore";
import { downloadFile } from "../../../shell/lib/write";
import { CopyFromFile } from "./CopyFromFile";
import { CsvImport } from "./CsvImport";
import { HitCount } from "../ui/HitCount";
import { LedSelect } from "../ui/LedSelect";
import { AlertCell, AlertPopover, FlagChips, FlagsPopover, ListsPopover } from "../ui/CellPopovers";
import { QuickAddDialog } from "../ui/QuickAddDialog";
import { SheetShortcuts } from "../ui/SheetShortcuts";
import { useEditView } from "../ui/useEditView";
import { ledOptions, type ColorOption } from "../lib/led";
import { quickAdd } from "../lib/quickAdd";
import { alertParts, alertText, applyCell, cellText, checkCell, clearedText, flagList, isChannelCell, listsShort, listsText, suggestions, withNac, type ChannelCell } from "../lib/sheet";
import type { CellEditor, SheetProps } from "../../../shell/ui/sheet";
import { Button, Check, ConfirmDialog, DataTable, ListsPicker, MHzInput, MenuButton, Modal, Pill, Segmented, Select, TextInput, toast, SubmitButton } from "../../../shell/ui/kit";

const opts = (names: readonly string[]) => names.map((label, value) => ({ value, label }));

type Row = { n: number; r: Conv };

/** How each column that can be edited in place opens, and what it suggests. */
const editorFor = (col: ChannelCell): CellEditor<Row> => ({
  initial: (x) => cellText(col, x.r),
  suggestions: suggestions(col).length ? suggestions(col) : undefined,
  refine: col === "sq" ? withNac : undefined,
  clearTo: clearedText(col) ?? undefined,
  maxLength: col === "tag" ? 16 : undefined,
});
const CELL_NAMES: Record<ChannelCell, string> = { tag: "name", f: "frequency", m: "mode", sq: "squelch", d: "delay", l: "scan lists", fl: "flags", al: "alert settings" };

export function Conventional(props: { target?: GoTarget | null }) {
  const img = useImage();
  const rows = useMemo(() => img.conventionalObjects().map(([n, r]) => ({ n, r })), [img]);
  const lists = img.getGeneral().scanListNames;
  const ledPresets = img.getGeneral().ledPresets;
  const led = useMemo(() => ledOptions(ledPresets), [ledPresets.map((x) => x.join(",")).join(";")]);
  const [help, setHelp] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const target = props.target?.kind === "channel" ? props.target : null;
  useEffect(() => {
    if (target) setSel(target.index);
  }, [target?.n]);
  const [dlg, setDlg] = useState<{ kind: "edit" | "add"; n?: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [importing, setImporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [quick, setQuick] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [view, chooseView] = useEditView();
  useEffect(() => setChecked((c) => pruneChecked(c, rows.map((x) => x.n))), [img]);
  const cur = rows.find((x) => x.n === sel);
  /** The checked channels, or the selected row when none are checked. */
  const picked = pickRows(rows.map((x) => x.n), checked, sel);
  const pickedRows = rows.filter((x) => picked.includes(x.n));
  const one = pickedRows.length === 1 ? pickedRows[0] : undefined;
  const editing = dlg?.kind === "edit" ? rows.find((x) => x.n === dlg.n) : undefined;

  const duplicate = () => {
    const n = picked.length;
    if (!n) return;
    let made: number[] = [];
    const err = change(n === 1 ? `Duplicate channel ${picked[0]}` : `Duplicate ${n} channels`, (i) => void (made = duplicateMany(i, "channel", picked)));
    if (err) return toast(err, "error");
    if (n > 1) {
      setSel(null);
      setChecked(new Set(made));
      return toast(`Duplicated ${n} channels. The copies are checked.`);
    }
    setChecked(new Set());
    setSel(made[0]!);
    setDlg({ kind: "edit", n: made[0]! });
    toast(`Duplicated as channel ${made[0]}`);
  };
  /** Move up and down act on the selected channel, swapping it with the one before or after it in object order. */
  const MOVE_HINT = "Swap the selected channel with the previous or next one in object order (the order shown when sorted by #). Uncheck all rows first.";
  const at = rows.findIndex((x) => x.n === sel);
  const canMove = (dir: -1 | 1) => checked.size === 0 && at >= 0 && at + dir >= 0 && at + dir < rows.length;
  const move = (dir: -1 | 1) => {
    if (sel === null || !canMove(dir)) return;
    let to: number | null = null;
    const err = change(`Move channel ${dir < 0 ? "up" : "down"}`, (i) => void (to = i.moveObject(sel, dir)));
    if (err) return toast(err, "error");
    if (to !== null) setSel(to);
  };
  const exportCsv = () => {
    const name = store.label.replace(/\.bin$/i, "").replace(/[^\w.-]+/g, "_") || "scanner";
    const csv = channelCsvFor(img.toBytes(), checked);
    const n = csv.length - 1;
    downloadFile(new TextEncoder().encode(formatCsv(csv)), `${name}-channels.csv`);
    const note = exportNote(csv.slice(1).map((r) => img.getConventional(Number(r[0]))));
    toast(`Exported ${n} channel${n === 1 ? "" : "s"}${note && "."}${note}`, note ? "warn" : "info");
  };
  /** The columns that can be edited in place; the scan lists, flags and alert cells open a small editor. */
  const editors: Record<ChannelCell, CellEditor<Row>> = {
    tag: editorFor("tag"),
    f: editorFor("f"),
    m: editorFor("m"),
    sq: editorFor("sq"),
    d: editorFor("d"),
    l: { ...editorFor("l"), typeSeeds: true, popover: (p) => <ListsPopover rec={p.row.r} text={p.text} onText={p.onText} error={p.error} names={lists} /> },
    fl: { ...editorFor("fl"), popover: (p) => <FlagsPopover rec={p.row.r} text={p.text} onText={p.onText} error={p.error} /> },
    al: { ...editorFor("al"), popover: (p) => <AlertPopover rec={p.row.r} text={p.text} onText={p.onText} error={p.error} led={led} /> },
  };
  /** Typing into the table: each cell is checked as the dialog would, and a paste or fill is one undo step. */
  const sheet: SheetProps<Row> | undefined =
    view === "sheet"
      ? {
          onHelp: () => setHelp(true),
          check: (x, col, text) => (isChannelCell(col) ? checkCell(x.r, col, text) : "That column is edited in the dialog."),
          commit: (edits) => {
            const only = edits.length === 1 ? edits[0]! : null;
            const label = only && isChannelCell(only.col) ? `Edit ${CELL_NAMES[only.col]} of channel ${only.row.n}` : `Edit ${edits.length} cells`;
            return change(label, (i) => {
              const made = new Map<number, Conv>();
              for (const e of edits) {
                if (!isChannelCell(e.col)) throw new Error("That column is edited in the dialog.");
                const res = applyCell(made.get(e.row.n) ?? i.getConventional(e.row.n), e.col, e.text);
                if (!res.ok) throw new Error(res.error);
                made.set(e.row.n, res.rec);
              }
              for (const [n, rec] of made) i.setConventional(n, rec);
            });
          },
          newRows: {
            blank: () => (needRoomFor(img, "channel"), { n: -1, r: defaultConventional() }),
            what: () => "channel",
            add: (row, edits) => {
              let made = -1;
              const error = change("Add channel", (i) => {
                let rec = row.r;
                for (const e of edits) {
                  if (!isChannelCell(e.col)) throw new Error("That column is edited in the dialog.");
                  const res = applyCell(rec, e.col, e.text);
                  if (!res.ok) throw new Error(res.error);
                  rec = res.rec;
                }
                made = i.addConventional(rec);
              });
              if (error) return { error };
              setSel(made);
              return { key: made };
            },
          },
        }
      : undefined;
  const remove = () => {
    const n = picked.length;
    if (!n) return;
    const what = n === 1 ? `channel ${picked[0]}` : `${n} channels`;
    const err = change(`Delete ${what}`, (i) => picked.forEach((x) => i.deleteConventional(x)));
    setConfirmDel(false);
    if (err) return toast(err, "error");
    toast(`Deleted ${what}. Undo brings ${n === 1 ? "it" : "them"} back.`);
    setChecked(new Set());
    setSel(null);
  };

  return (
    <>
      <header>
        <div class="grow">
          <h2>Conventional channels</h2>
          <p>
            Frequencies you listen to directly. Select a row, or check several, to duplicate or delete them.{" "}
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
        rowKey={(x) => x.n}
        onEdit={(x) => (setSel(x.n), setDlg({ kind: "edit", n: x.n }))}
        onSelect={(x) => setSel(x.n)}
        selectedKey={sel}
        reveal={target ? { key: target.index, n: target.n } : undefined}
        checked={checked}
        onCheck={(changed, on) => setChecked((c) => { const next = new Set(c); for (const x of changed) on ? next.add(x.n) : next.delete(x.n); return next; })}
        editLabel={(x) => `Edit channel ${x.n} ${x.r.tag}`}
        sheet={sheet}
        filterPlaceholder="Filter by name, frequency, mode…"
        empty="This image has no conventional channels. Add one."
        toolbar={
          <>
            <Button variant="primary" small onClick={() => setDlg({ kind: "add" })}>
              Add channel
            </Button>
            <Button small onClick={() => setQuick(true)} title="Add common channels: FRS/GMRS, MURS, CB, amateur calling and business">
              Quick add…
            </Button>
            <Button small disabled={!picked.length} onClick={duplicate} title="Copy the checked channels, or the selected one, into free slots">
              Duplicate
            </Button>
            <Button small variant="danger" disabled={!picked.length} onClick={() => setConfirmDel(true)} title="Delete the checked channels, or the selected one">
              Delete
            </Button>
            <Button small disabled={!canMove(-1)} onClick={() => move(-1)} title={MOVE_HINT}>
              Move up
            </Button>
            <Button small disabled={!canMove(1)} onClick={() => move(1)} title={MOVE_HINT}>
              Move down
            </Button>
            <MenuButton
              small
              right
              label="CSV"
              title="Channels as a CSV file"
              items={[
                { label: "Export CSV", hint: "The channels, or the checked ones, as a file", disabled: !rows.length, onClick: exportCsv },
                { label: "Import CSV…", hint: "An OpenPSR export, a RadioReference or CHIRP file, or any table", onClick: () => setImporting(true) },
              ]}
            />
            <Button small onClick={() => setCopying(true)} title="Copy channels from another image file into this one">
              Copy from file…
            </Button>
          </>
        }
        columns={[
          { id: "n", header: "#", num: true, cell: (x) => x.n, sort: (x) => x.n, text: (x) => String(x.n) },
          { id: "tag", header: "Name", cell: (x) => x.r.tag || <span class="muted">(no name)</span>, text: (x) => x.r.tag, editor: editors.tag },
          { id: "f", header: "MHz", num: true, cell: (x) => (view === "sheet" && !x.r.frequencyHz ? "" : formatMHz(x.r.frequencyHz)), sort: (x) => x.r.frequencyHz, title: (x) => `${x.r.frequencyHz} Hz`, editor: editors.f },
          { id: "m", header: "Mode", cell: (x) => MODES[x.r.mode] ?? `#${x.r.mode}`, editor: editors.m },
          { id: "sq", header: "Squelch", cell: (x) => describeSquelch(x.r), editor: editors.sq },
          { id: "d", header: "Delay", cell: (x) => { const d = delaySeconds(x.r); return d === null ? "off" : `${d} s`; }, editor: editors.d },
          { id: "l", header: "Lists", cell: (x) => listsShort(x.r), text: (x) => describeLists(x.r), title: (x) => listsText(x.r) || "No scan lists", editor: editors.l },
          view === "sheet"
            ? { id: "fl", header: "Flags", cell: (x) => <FlagChips flags={flagList(x.r)} />, text: (x) => flagText(x.r), title: (x) => flagList(x.r).map((f) => f.word).join(", ") || "No flags set", editor: editors.fl }
            : { id: "fl", header: "Flags", cell: (x) => <Flags r={x.r} />, text: (x) => flagText(x.r) },
          ...(view === "sheet"
            ? [{ id: "al", header: "Alert", cell: (x: Row) => <AlertCell r={x.r} led={led} />, text: (x: Row) => alertText(x.r), title: (x: Row) => alertText(x.r, (i) => (led[i]?.custom ? `Custom (preset ${i})` : (LED_COLORS[i] ?? `#${i}`))) || "No alarm, LED or backlight set", editor: editors.al }]
            : []),
        ]}
      />
      {help ? <SheetShortcuts onClose={() => setHelp(false)} /> : null}
      {importing ? (
        <CsvImport
          kind="channels"
          bytes={store.bytes!}
          listNames={lists}
          onClose={() => setImporting(false)}
          onImport={(image, summary) => {
            const err = change("Import channels", (i) => i.data.set(image));
            if (!err) (setSel(null), setChecked(new Set()), toast(`Channels imported: ${summary}. Undo takes it all back.`));
            return err;
          }}
        />
      ) : null}
      {copying ? (
        <CopyFromFile
          bytes={store.bytes!}
          initial="channels"
          onClose={() => setCopying(false)}
          onImport={(image, summary) => {
            const err = change("Copy from another file", (i) => i.data.set(image));
            if (!err) (setSel(null), setChecked(new Set()), toast(`Copied ${summary} from the other file. Undo takes it all back.`));
            return err;
          }}
        />
      ) : null}
      {quick ? (
        <QuickAddDialog
          listNames={lists}
          onClose={() => setQuick(false)}
          onAdd={(channels, options, setName) => {
            let made: number[] = [];
            const what = `${channels.length} ${setName} channel${channels.length === 1 ? "" : "s"}`;
            const err = change(`Quick add ${what}`, (i) => void (made = quickAdd(i, channels, options)));
            if (!err) (setSel(null), setChecked(new Set(made)), toast(`Added ${what}. The new ones are checked; Undo takes them back.`));
            return err;
          }}
        />
      ) : null}
      {dlg?.kind === "add" ? (
        <ChannelDialog
          title="New channel"
          rec={defaultConventional()}
          listNames={lists}
          onClose={() => setDlg(null)}
          onSave={(d) => {
            let made = -1;
            const err = change("Add channel", (i) => void (made = i.addConventional(d)));
            if (!err) (setSel(made), toast(`Added channel ${made}`));
            return err;
          }}
        />
      ) : null}
      {editing ? (
        <ChannelDialog
          title={`Channel ${editing.n}${editing.r.tag ? `: ${editing.r.tag}` : ""}`}
          rec={editing.r}
          hits={img.hitCount(editing.n)}
          listNames={lists}
          onClose={() => setDlg(null)}
          onSave={(d, clearHits) => {
            const err = change(`Channel ${editing.n}`, (i) => {
              i.setConventional(editing.n, d);
              if (clearHits) i.clearHitCounts([editing.n]);
            });
            if (!err) toast(`Channel ${editing.n} updated`);
            return err;
          }}
        />
      ) : null}
      {confirmDel && picked.length ? (
        <ConfirmDialog title={one ? "Delete channel?" : `Delete ${picked.length} channels?`} confirmLabel="Delete" danger onClose={() => setConfirmDel(false)} onConfirm={remove}>
          {one ? (
            <p>
              Delete channel {one.n}
              {one.r.tag ? ` “${one.r.tag}”` : ""} ({formatMHz(one.r.frequencyHz)} MHz)? You can undo this.
            </p>
          ) : (
            <>
              <p>Delete these {picked.length} channels? You can undo this.</p>
              <p class="small muted">{nameList(pickedRows.map((x) => x.r.tag || `channel ${x.n}`))}</p>
            </>
          )}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

const flagText = (r: Conv): string => [r.priority && "priority", r.lockout && "lockout", r.attenuator && "attenuator", r.audioBoost && "boost", !r.digitalAgc && "noagc"].filter(Boolean).join(" ");

/** Every flag as a chip, for the table in Dialog mode. */
function Flags({ r }: { r: Conv }) {
  return (
    <span class="chips">
      {r.priority ? <Pill kind="accent">Pri</Pill> : null}
      {r.lockout ? <Pill kind="warn">L/O</Pill> : null}
      {r.attenuator ? <Pill>Att</Pill> : null}
      {r.audioBoost ? <Pill>Boost</Pill> : null}
      {!r.digitalAgc ? <Pill>no AGC</Pill> : null}
      {r.backlight ? <Pill>BL {BACKLIGHT[r.backlight] ?? `#${r.backlight}`}</Pill> : null}
    </span>
  );
}

function ChannelDialog(props: { title: string; rec: Conv; hits?: number; listNames: string[]; onClose: () => void; onSave: (d: Conv, clearHits: boolean) => string | null }) {
  const [clearHits, setClearHits] = useState(false);
  const [d, setD] = useState<Conv>({ ...props.rec, scanLists: [...props.rec.scanLists] });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Conv>(k: K, v: Conv[K]) => (setD((x) => ({ ...x, [k]: v })), null);
  const flag = (k: "priority" | "lockout" | "attenuator" | "digitalAgc" | "superTrack" | "audioBoost" | "ledLatch" | "ledFlash", label: string, hint?: string) => (
    <Check label={label} hint={hint} checked={d[k]} onChange={(v) => set(k, v)} />
  );
  const save = () => {
    const err = props.onSave(d, clearHits);
    if (err) return setError(err);
    props.onClose();
  };

  const squelchValue = () => {
    if (d.squelchType === 1) {
      return (
        <Select
          label="CTCSS tone"
          value={d.squelchValue}
          options={CTCSS_TONES.map((t, value) => ({ value, label: t === null ? "Srch" : `${t.toFixed(1)} Hz` }))}
          onChange={(v) => set("squelchValue", v)}
        />
      );
    }
    if (d.squelchType === 3) {
      return (
        <TextInput
          label="NAC"
          value={hex(d.squelchValue, 3)}
          normalize={(v) => (/^[0-9a-f]{1,3}$/i.test(v) ? hex(parseInt(v, 16), 3) : v)}
          maxLength={3}
          mono
          hint="Hexadecimal, 000 to FFF"
          onChange={(v) => (/^[0-9a-f]{1,3}$/i.test(v) ? set("squelchValue", parseInt(v, 16)) : "Enter 1 to 3 hex digits")}
        />
      );
    }
    if (d.squelchType === 2) {
      return (
        <Select
          label="DCS code"
          value={d.squelchValue}
          options={DCS_CODES.map((c, value) => ({ value, label: c === null ? "Srch" : c }))}
          onChange={(v) => set("squelchValue", v)}
        />
      );
    }
    return null;
  };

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
      <div class="section-grid">
        <section class="section">
          <h3>Channel</h3>
          <div class="form-grid">
            <TextInput label="Name" value={d.tag} maxLength={16} onChange={(v) => set("tag", v)} />
            <MHzInput label="Frequency" hz={d.frequencyHz} onChange={(v) => set("frequencyHz", v)} />
            <Select label="Mode" value={d.mode} options={opts(MODES)} onChange={(v) => set("mode", v)} />
          </div>
          <div class="form-grid">
            <Select label="Squelch type" value={d.squelchType} options={opts(SQUELCH_TYPES)} onChange={(v) => set("squelchType", v)} />
            {squelchValue()}
          </div>
          {props.hits !== undefined ? <HitCount count={props.hits} cleared={clearHits} onClear={() => setClearHits(true)} /> : null}
        </section>

        <section class="section">
          <h3>Scanning</h3>
          <Check label="Delay enabled" checked={d.delayEnabled} onChange={(v) => set("delayEnabled", v)} />
          <Select label="Delay time" value={d.delayTenths} disabled={!d.delayEnabled} options={DELAY_TENTHS.map((t) => ({ value: t, label: formatDelay(t) }))} onChange={(v) => set("delayTenths", v)} />
          {flag("priority", "Priority")}
          {flag("lockout", "Lockout")}
          {flag("superTrack", "SuperTrack")}
        </section>

        <section class="section">
          <h3>Audio</h3>
          {flag("digitalAgc", "Digital AGC")}
          {flag("attenuator", "Attenuator")}
          {flag("audioBoost", "Audio boost")}
        </section>

        <section class="section">
          <h3>Alert</h3>
          <div class="form-grid">
            <Select label="Alarm type" value={d.alarm} options={opts(ALARMS)} onChange={(v) => set("alarm", v)} hint="Values confirmed from saved objects; how each sounds is not documented." />
            <Select label="Backlight" value={d.backlight} options={opts(BACKLIGHT)} onChange={(v) => set("backlight", v)} />
            <LedSelect value={d.ledColor} onChange={(v) => set("ledColor", v)} />
          </div>
          {flag("ledLatch", "LED latch")}
          {flag("ledFlash", "LED flash")}
        </section>
      </div>

      <section class="section">
        <h3>Scan lists</h3>
        <ListsPicker
          lists={d.scanLists}
          favorites={d.favorites}
          skywarn={d.skywarn}
          names={props.listNames}
          onChange={(n) => setD((x) => ({ ...x, scanLists: n.lists, favorites: n.favorites, skywarn: n.skywarn }))}
        />
      </section>
    </Modal>
  );
}
