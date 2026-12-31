// SPDX-License-Identifier: GPL-3.0-or-later
import {
  ALARMS,
  BACKLIGHT,
  CUSTOM_TABLE_COUNT,
  type CustomTable,
  FLEET_BLOCK_MAX,
  FLEET_PRESET_CUSTOM,
  LED_COLORS,
  MULTI_SITE_MODES,
  ScannerImage,
  SYSTEM_TYPES,
  TABLE_STEP_MAX_HZ,
  type Talkgroup,
  TG_OBJECT_PRIVATE,
  TG_OBJECT_TALKGROUP,
  TRUNKING_TABLES,
  type TrunkSystem,
  defaultTrunkSystem,
  encodeTalkgroup,
  setFleetBlock,
  p25OffsetsPreset,
  rebanded800Preset,
  systemEnables,
  tableForType,
  talkgroupExportRows,
} from "@openpsr/core/psr500";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { GoTarget } from "../lib/goto";
import { DELAY_TENTHS, edacsAfs, formatDelay, formatMHz, ltrParts, pad2, parseIntIn, parseMHz, talkgroupIdText } from "../lib/format";
import { clipText, getClip, setClip } from "../lib/clipboard";
import { duplicateMany, nameList, pickRows, pruneChecked } from "../lib/selection";
import { exportNote } from "../lib/problems";
import { DuplicatesDialog } from "./Duplicates";
import { formatCsv } from "@openpsr/core";
import { downloadFile } from "../../../shell/lib/write";
import { CsvImport } from "./CsvImport";
import { CopyFromFile } from "./CopyFromFile";
import { RrSystemImport } from "./RrSystemImport";
import { change, useImage } from "../../../shell/lib/useStore";
import { HitCount } from "../ui/HitCount";
import { LedSelect } from "../ui/LedSelect";
import { ledOptions } from "../lib/led";
import { alertText, listsShort, listsText } from "../lib/sheet";
import { applyTgCell, checkTgCell, isTgCell, tgCellText, tgClearedText, tgFlagList, tgSuggestions, type TgCell } from "../lib/tgSheet";
import { applySysCell, checkSysCell, isSysCell, roamApplies, sysCellText, sysClearedText, sysSuggestions, type SysCell } from "../lib/sysSheet";
import { AlertCell, AlertPopover, FlagChips, LcnPopover, ListsPopover, TgFlagsPopover } from "../ui/CellPopovers";
import { SheetShortcuts } from "../ui/SheetShortcuts";
import { useEditView } from "../ui/useEditView";
import type { CellEditor, SheetProps } from "../../../shell/ui/sheet";
import { type Column, Button, Check, ConfirmDialog, DataTable, ListsPicker, MHzInput, MenuButton, Modal, NumberInput, Pill, Section, Segmented, Select, TextInput, toast, useDraft, SubmitButton } from "../../../shell/ui/kit";

const opts = (names: readonly string[]) => names.map((label, value) => ({ value, label }));
const FLEET_PRESETS = ["Type II", ...Array.from({ length: 16 }, (_, i) => `E1P${i + 1}`), "Custom"];
const FLEET_BLOCKS = Array.from({ length: FLEET_BLOCK_MAX + 1 }, (_, i) => ({ value: i, label: `S${pad2(i)}` }));
const family = (t: number) => (t <= 3 ? 0 : 1);

type TgRow = { index: number; tg: Talkgroup };

/** How each talkgroup column that can be edited in place opens, and what it suggests. */
const tgEditorFor = (col: TgCell): CellEditor<TgRow> => ({
  initial: (x) => tgCellText(col, x.tg),
  suggestions: tgSuggestions(col).length ? tgSuggestions(col) : undefined,
  clearTo: tgClearedText(col) ?? undefined,
  maxLength: col === "tag" ? 16 : undefined,
});
/** How each systems-table column that can be edited in place opens, and what it suggests. */
const sysEditorFor = (col: SysCell): CellEditor<{ head: number; sys: TrunkSystem }> => ({
  initial: (x) => sysCellText(col, x.sys),
  suggestions: sysSuggestions(col).length ? sysSuggestions(col) : undefined,
  clearTo: sysClearedText(col) ?? undefined,
  maxLength: col === "tag" ? 16 : undefined,
});
const SYS_CELL_NAMES: Record<SysCell, string> = { tag: "name", dw: "control channel dwell", ms: "multi site mode", rl: "ROAM low threshold", rh: "ROAM high threshold", tb: "trunking tables", lcn: "LCNs", lo: "lockout" };
const TG_CELL_NAMES: Record<TgCell, string> = { id: "ID", tag: "name", ty: "type", d: "delay", l: "scan lists", fl: "flags", al: "alert settings" };

export function Trunking(props: { target?: GoTarget | null }) {
  const img = useImage();
  const heads = img.trunkSystems();
  const systems = useMemo(() => heads.map((h) => ({ head: h, sys: img.getTrunkSystem(h) })), [img]);
  const tgs = useMemo(() => img.talkgroups().map((i) => ({ index: i, tg: img.getTalkgroup(i) })), [img]);
  const [sel, setSel] = useState<number | null>(heads[0] ?? null);
  const [sysDlg, setSysDlg] = useState<"edit" | "add" | null>(null);
  const [tgDlg, setTgDlg] = useState<{ kind: "edit" | "add"; index?: number; wildcard?: boolean } | null>(null);
  const [tgSel, setTgSel] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<"system" | "talkgroup" | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [cmd, setCmd] = useState<"copy" | "move" | "renumber" | null>(null);
  const [csvOpen, setCsvOpen] = useState(false);
  const [rrOpen, setRrOpen] = useState<{ text: string; name: string } | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const [, setClipSerial] = useState(0);
  const [view, chooseView] = useEditView();
  const [help, setHelp] = useState(false);
  const [orphanSel, setOrphanSel] = useState<number | null>(null);
  const [orphanChecked, setOrphanChecked] = useState<ReadonlySet<number>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const [orphanDelete, setOrphanDelete] = useState(false);
  const ledPresets = img.getGeneral().ledPresets;
  const led = useMemo(() => ledOptions(ledPresets), [ledPresets.map((x) => x.join(",")).join(";")]);
  useEffect(() => {
    if (sel === null || !heads.includes(sel)) setSel(heads[0] ?? null);
  }, [img]);
  useEffect(() => setChecked(new Set()), [sel]);
  /** A jump from the Go to box: to a system, or to a talkgroup in its system or among the unassigned ones. */
  const target = props.target?.kind === "system" || props.target?.kind === "talkgroup" ? props.target : null;
  const toSystem = target?.kind === "system" ? { key: target.index, n: target.n } : undefined;
  const toTalkgroup = target?.kind === "talkgroup" && target.system !== undefined ? { key: target.index, n: target.n } : undefined;
  const toOrphan = target?.kind === "talkgroup" && target.system === undefined ? { key: target.index, n: target.n } : undefined;
  useEffect(() => {
    if (!target) return;
    if (target.kind === "system") {
      setSel(target.index);
      const item = document.querySelector<HTMLElement>(`.sys-item[data-key="${target.index}"]`);
      item?.scrollIntoView({ block: "center" });
      item?.focus({ preventScroll: true });
    } else if (target.system !== undefined) {
      setSel(target.system);
      setTgSel(target.index);
    } else setOrphanSel(target.index);
  }, [target?.n]);
  useEffect(() => setChecked((c) => pruneChecked(c, tgs.map((t) => t.index))), [img]);
  useEffect(() => setOrphanChecked((c) => pruneChecked(c, tgs.filter((t) => !heads.includes(t.tg.systemIndex)).map((t) => t.index))), [img]);

  const cur = systems.find((s) => s.head === sel);
  type SysRow = { head: number; sys: TrunkSystem };
  const sysSheet: SheetProps<SysRow> | undefined =
    view === "sheet"
      ? {
          onHelp: () => setHelp(true),
          check: (x, col, text) => (isSysCell(col) ? checkSysCell(x.sys, col, text) : "The system type is changed in the dialog."),
          commit: (edits) => {
            const only = edits.length === 1 ? edits[0]! : null;
            const label = only && isSysCell(only.col) ? `Edit ${SYS_CELL_NAMES[only.col]} of system "${only.row.sys.tag || only.row.head}"` : `Edit ${edits.length} cells`;
            return change(label, (i) => {
              const made = new Map<number, TrunkSystem>();
              for (const e of edits) {
                if (!isSysCell(e.col)) throw new Error("That column is edited in the dialog.");
                const res = applySysCell(made.get(e.row.head) ?? i.getTrunkSystem(e.row.head), e.col, e.text);
                if (!res.ok) throw new Error(res.error);
                made.set(e.row.head, res.sys);
              }
              for (const [head, sys] of made) i.setTrunkSystem(head, sys);
            });
          },
        }
      : undefined;
  const sysEditors: Record<SysCell, CellEditor<SysRow>> = {
    tag: sysEditorFor("tag"),
    dw: sysEditorFor("dw"),
    ms: sysEditorFor("ms"),
    rl: sysEditorFor("rl"),
    rh: sysEditorFor("rh"),
    tb: sysEditorFor("tb"),
    lcn: { ...sysEditorFor("lcn"), popover: (p) => <LcnPopover rec={p.row.sys} text={p.text} onText={p.onText} error={p.error} /> },
    lo: sysEditorFor("lo"),
  };
  /** A setting that does not apply to a system's type shows as n/a, as the dialog greys it out. */
  const na = (text: string) => (text === "n/a" ? <span class="muted">n/a</span> : text);
  const sysColumns: Column<SysRow>[] = [
    { id: "n", header: "#", num: true, cell: (x) => x.head, sort: (x) => x.head, text: (x) => String(x.head) },
    { id: "tag", header: "Name", cell: (x) => x.sys.tag || <span class="muted">(no name)</span>, text: (x) => x.sys.tag, editor: sysEditors.tag },
    { id: "ty", header: "Type", cell: (x) => SYSTEM_TYPES[x.sys.systemType] ?? `Type ${x.sys.systemType}`, title: () => "Change the type in the dialog (the pencil)" },
    { id: "dw", header: "Dwell", num: true, cell: (x) => x.sys.ccDwell, sort: (x) => x.sys.ccDwell, title: () => "Control channel dwell, in units of 100 ms", editor: sysEditors.dw },
    { id: "ms", header: "Multi site", cell: (x) => na(sysCellText("ms", x.sys)), text: (x) => sysCellText("ms", x.sys), editor: sysEditors.ms },
    { id: "rl", header: "ROAM low", num: true, cell: (x) => na(sysCellText("rl", x.sys)), text: (x) => sysCellText("rl", x.sys), title: (x) => (roamApplies(x.sys) ? "ROAM threshold low" : "Applies when Multi site mode is ROAM"), editor: sysEditors.rl },
    { id: "rh", header: "ROAM high", num: true, cell: (x) => na(sysCellText("rh", x.sys)), text: (x) => sysCellText("rh", x.sys), title: (x) => (roamApplies(x.sys) ? "ROAM threshold high" : "Applies when Multi site mode is ROAM"), editor: sysEditors.rh },
    { id: "tb", header: "Tables", cell: (x) => na(sysCellText("tb", x.sys)), text: (x) => sysCellText("tb", x.sys), editor: sysEditors.tb },
    { id: "lcn", header: "LCNs", num: true, cell: (x) => `${x.sys.frequenciesHz.filter((f) => f > 0).length}`, sort: (x) => x.sys.frequenciesHz.filter((f) => f > 0).length, text: (x) => sysCellText("lcn", x.sys), title: (x) => sysCellText("lcn", x.sys) || "No LCNs", editor: sysEditors.lcn },
    { id: "lo", header: "Locked out", cell: (x) => (x.sys.lockout ? "yes" : ""), text: (x) => sysCellText("lo", x.sys), editor: sysEditors.lo },
  ];
  const mine = tgs.filter((t) => t.tg.systemIndex === sel);
  const orphans = tgs.filter((t) => !heads.includes(t.tg.systemIndex));
  const tgCur = tgDlg?.kind === "edit" ? tgs.find((t) => t.index === tgDlg.index) : undefined;
  const tgSelected = tgs.find((t) => t.index === tgSel);
  /** The checked talkgroups of this system, or the clicked row when none are checked; in list (index) order. */
  const picked = pickRows(mine.map((t) => t.index), checked, tgSel);
  const otherSystems = systems.filter((s) => s.head !== sel);
  /** Move up and down act on the selected talkgroup, swapping it with the one before or after it in this system's object order. */
  const MOVE_HINT = "Swap the selected talkgroup with the previous or next one in this system, in object order (the order they are listed in before you sort by a column). Uncheck all rows first.";
  const tgAt = mine.findIndex((t) => t.index === tgSel);
  const canMoveTg = (dir: -1 | 1) => checked.size === 0 && tgAt >= 0 && tgAt + dir >= 0 && tgAt + dir < mine.length;
  const moveTg = (dir: -1 | 1) => {
    if (tgSel === null || !canMoveTg(dir)) return;
    let to: number | null = null;
    const err = change(`Move talkgroup ${dir < 0 ? "up" : "down"}`, (i) => void (to = i.moveObject(tgSel, dir)));
    if (err) return toast(err, "error");
    if (to !== null) setTgSel(to);
  };
  const pickedTgs = () => picked.map((i) => ({ index: i, tg: img.getTalkgroup(i) }));
  const onlyPicked = picked.length === 1 ? mine.find((t) => t.index === picked[0]) : undefined;
  /** Keeps the picked talkgroups for Paste, and offers them as text to other programs. */
  const copyPicked = () => {
    const items = pickedTgs();
    setClip(items.map((t) => img.rawRecord(t.index)), items.map((t) => t.tg));
    setClipSerial((n) => n + 1);
    navigator.clipboard?.writeText(clipText(items.map((t) => t.tg))).catch(() => undefined);
    return items.length;
  };
  const copyTg = () => {
    const n = copyPicked();
    toast(`Copied ${n} talkgroup${n === 1 ? "" : "s"}`);
  };
  const cutTg = () => {
    const gone = [...picked];
    const n = copyPicked();
    const err = change(`Cut ${n} talkgroup${n === 1 ? "" : "s"}`, (i) => gone.forEach((x) => i.deleteTalkgroup(x)));
    if (err) return toast(err, "error");
    setChecked(new Set());
    setTgSel(null);
    toast(`Cut ${n} talkgroup${n === 1 ? "" : "s"}. Paste puts them back; Undo does too.`);
  };
  const pasteTg = () => {
    const clip = getClip();
    if (!clip || !cur) return;
    const n = clip.records.length;
    let made: number[] = [];
    const err = change(`Paste ${n} talkgroup${n === 1 ? "" : "s"}`, (i) => void (made = i.pasteTalkgroups(clip.records, cur.head)));
    if (err) return toast(err, "error");
    setChecked(new Set(made));
    toast(`Pasted ${n} talkgroup${n === 1 ? "" : "s"} into \"${cur.sys.tag || cur.head}\"`);
  };
  const exportCsv = () => {
    if (!cur) return;
    const rows = checked.size ? mine.filter((t) => checked.has(t.index)) : mine;
    const name = (cur.sys.tag || `system-${cur.head}`).trim().replace(/[^A-Za-z0-9._-]+/g, "_");
    downloadFile(new TextEncoder().encode(formatCsv(talkgroupExportRows(rows))), `${name}-talkgroups.csv`);
    const note = exportNote(rows.map((r) => r.tg));
    toast(`Exported ${rows.length} talkgroup${rows.length === 1 ? "" : "s"}${note && "."}${note}`, note ? "warn" : "info");
  };

  const dupSystem = () => {
    if (!cur) return;
    let made = -1;
    const err = change(`Duplicate system "${cur.sys.tag}"`, (i) => void (made = i.duplicateTrunkSystem(cur.head)));
    if (err) return toast(err, "error");
    setSel(made);
    setSysDlg("edit");
    toast("Duplicated. Talkgroups are not copied.");
  };
  const delSystem = () => {
    if (!cur) return;
    const n = mine.length;
    const err = change(`Delete system "${cur.sys.tag}"`, (i) => i.deleteTrunkSystem(cur.head));
    if (err) toast(err, "error");
    else toast(`Deleted "${cur.sys.tag}"${n ? ` and ${n} talkgroup${n === 1 ? "" : "s"}` : ""}. Undo brings it back.`);
    setConfirm(null);
  };
  const dupTg = () => {
    const n = picked.length;
    if (!n) return;
    let made: number[] = [];
    const label = n === 1 ? `Duplicate talkgroup "${tgs.find((t) => t.index === picked[0])?.tg.tag ?? picked[0]}"` : `Duplicate ${n} talkgroups`;
    const err = change(label, (i) => void (made = duplicateMany(i, "talkgroup", picked)));
    if (err) return toast(err, "error");
    if (n > 1) {
      setTgSel(null);
      setChecked(new Set(made));
      return toast(`Duplicated ${n} talkgroups. The copies are checked.`);
    }
    setChecked(new Set());
    setTgSel(made[0]!);
    setTgDlg({ kind: "edit", index: made[0]! });
  };
  /** The columns that can be edited in place; the scan lists, flags and alert cells open a small editor. */
  const listNames = img.getGeneral().scanListNames;
  const tgEditors: Record<TgCell, CellEditor<TgRow>> = {
    id: tgEditorFor("id"),
    tag: tgEditorFor("tag"),
    ty: tgEditorFor("ty"),
    d: tgEditorFor("d"),
    l: { ...tgEditorFor("l"), typeSeeds: true, popover: (p) => <ListsPopover rec={p.row.tg} text={p.text} onText={p.onText} error={p.error} names={listNames} /> },
    fl: { ...tgEditorFor("fl"), popover: (p) => <TgFlagsPopover rec={p.row.tg} text={p.text} onText={p.onText} error={p.error} /> },
    al: { ...tgEditorFor("al"), popover: (p) => <AlertPopover rec={p.row.tg} text={p.text} onText={p.onText} error={p.error} led={led} /> },
  };
  /** Typing into the table: each cell is checked as the dialog would, and a paste or fill is one undo step. */
  /** The talkgroup table's columns; `sysType` decides how an ID is shown. */
  const tgColumns = (sysType: number): Column<TgRow>[] => [
      { id: "id", header: "ID", num: true, cell: (t) => talkgroupIdText(sysType, t.tg.talkgroupId, t.tg.wildcard), sort: (t) => (t.tg.wildcard ? -1 : t.tg.talkgroupId), text: (t) => talkgroupIdText(sysType, t.tg.talkgroupId, t.tg.wildcard), editor: tgEditors.id },
      { id: "tag", header: "Name", cell: (t) => t.tg.tag || <span class="muted">(no name)</span>, text: (t) => t.tg.tag, editor: tgEditors.tag },
      { id: "ty", header: "Type", cell: (t) => (t.tg.objectType === TG_OBJECT_PRIVATE ? "Private" : t.tg.objectType === TG_OBJECT_TALKGROUP ? "Talkgroup" : `#${t.tg.objectType}`), editor: tgEditors.ty },
      { id: "d", header: "Delay", cell: (t) => (t.tg.delayEnabled ? formatDelay(t.tg.delayTenths) : "off"), sort: (t) => (t.tg.delayEnabled ? t.tg.delayTenths : -1), editor: tgEditors.d },
      view === "sheet"
        ? { id: "fl", header: "Flags", cell: (t: TgRow) => <FlagChips flags={tgFlagList(t.tg)} />, text: (t: TgRow) => tgFlagList(t.tg).map((f) => f.word).join(" "), title: (t: TgRow) => tgFlagList(t.tg).map((f) => f.word).join(", ") || "No flags set", editor: tgEditors.fl }
        : {
            id: "fl",
            header: "Flags",
            cell: (t: TgRow) => (
              <span class="chips">
                {t.tg.priority ? <Pill kind="accent">Pri</Pill> : null}
                {t.tg.lockout ? <Pill kind="warn">L/O</Pill> : null}
                {t.tg.audioBoost ? <Pill>Boost</Pill> : null}
              </span>
            ),
            text: (t: TgRow) => [t.tg.priority && "priority", t.tg.lockout && "lockout"].filter(Boolean).join(" "),
          },
      { id: "l", header: "Lists", cell: (t) => listsShort(t.tg), text: (t) => t.tg.scanLists.join(" "), title: (t) => listsText(t.tg) || "No scan lists", editor: tgEditors.l },
      ...(view === "sheet"
        ? [{ id: "al", header: "Alert", cell: (t: TgRow) => <AlertCell r={t.tg} led={led} />, text: (t: TgRow) => tgCellText("al", t.tg), title: (t: TgRow) => alertText(t.tg, (i) => (led[i]?.custom ? `Custom (preset ${i})` : (LED_COLORS[i] ?? `#${i}`))) || "No alarm, LED or backlight set", editor: tgEditors.al }]
        : []),
  ];
  const sheetFor = (sysType: number): SheetProps<TgRow> | undefined =>
    view === "sheet"
      ? {
          onHelp: () => setHelp(true),
          check: (x, col, text) => {
            if (!isTgCell(col)) return "That column is edited in the dialog.";
            const r = applyTgCell(x.tg, col, text, sysType);
            if (!r.ok) return r.error;
            try {
              if (x.index < 0) new ScannerImage(img.toBytes()).addTalkgroup(r.tg);
              else encodeTalkgroup(r.tg, img.toBytes(), x.index);
              return null;
            } catch (e) {
              return e instanceof Error ? e.message : String(e);
            }
          },
          commit: (edits) => {
            const only = edits.length === 1 ? edits[0]! : null;
            const label = only && isTgCell(only.col) ? `Edit ${TG_CELL_NAMES[only.col]} of talkgroup "${only.row.tg.tag || only.row.index}"` : `Edit ${edits.length} cells`;
            return change(label, (i) => {
              const made = new Map<number, Talkgroup>();
              for (const e of edits) {
                if (!isTgCell(e.col)) throw new Error("That column is edited in the dialog.");
                const res = applyTgCell(made.get(e.row.index) ?? i.getTalkgroup(e.row.index), e.col, e.text, sysType);
                if (!res.ok) throw new Error(res.error);
                made.set(e.row.index, res.tg);
              }
              for (const [n, tg] of made) i.setTalkgroup(n, tg);
            });
          },
        }
      : undefined;
  const mineSheet = cur ? sheetFor(cur.sys.systemType) : undefined;
  /** The system's own talkgroups also take new rows. */
  const tgSheet: SheetProps<TgRow> | undefined =
    cur && mineSheet
      ? {
          ...mineSheet,
          newRows: {
            blank: () => ({ index: -1, tg: img.defaultTalkgroup(cur.head) }),
            what: () => "talkgroup",
            add: (row, edits) => {
              let made = -1;
              const error = change("Add talkgroup", (i) => {
                let tg: Talkgroup = { ...row.tg, systemIndex: cur.head };
                for (const e of edits) {
                  if (!isTgCell(e.col)) throw new Error("That column is edited in the dialog.");
                  const res = applyTgCell(tg, e.col, e.text, cur.sys.systemType);
                  if (!res.ok) throw new Error(res.error);
                  tg = res.tg;
                }
                made = i.addTalkgroup(tg);
              });
              if (error) return { error };
              setTgSel(made);
              return { key: made };
            },
          },
        }
      : undefined;
  /** The checked unassigned talkgroups, or the clicked row when none are checked. */
  const orphanPicked = pickRows(orphans.map((t) => t.index), orphanChecked, orphanSel);
  const assignOrphans = (target: number) => {
    const n = orphanPicked.length;
    const name = systems.find((s) => s.head === target)?.sys.tag || `System ${target}`;
    const err = change(`Assign ${n} talkgroup${n === 1 ? "" : "s"} to "${name}"`, (i) => i.moveTalkgroups(orphanPicked, target));
    if (err) return err;
    setOrphanChecked(new Set());
    setOrphanSel(null);
    setSel(target);
    toast(`Assigned ${n} talkgroup${n === 1 ? "" : "s"} to "${name}". Undo takes ${n === 1 ? "it" : "them"} back.`);
    return null;
  };
  const delOrphans = () => {
    const gone = [...orphanPicked];
    const n = gone.length;
    if (!n) return;
    const err = change(`Delete ${n} unassigned talkgroup${n === 1 ? "" : "s"}`, (i) => gone.forEach((x) => i.deleteTalkgroup(x)));
    setOrphanDelete(false);
    if (err) return toast(err, "error");
    setOrphanChecked(new Set());
    setOrphanSel(null);
    toast(`Deleted ${n} unassigned talkgroup${n === 1 ? "" : "s"}. Undo brings ${n === 1 ? "it" : "them"} back.`);
  };
  const delTg = () => {
    const gone = [...picked];
    const n = gone.length;
    if (!n) return;
    const err = change(onlyPicked ? `Delete talkgroup "${onlyPicked.tg.tag}"` : `Delete ${n} talkgroups`, (i) => gone.forEach((x) => i.deleteTalkgroup(x)));
    setConfirm(null);
    if (err) return toast(err, "error");
    toast(n === 1 ? "Talkgroup deleted. Undo brings it back." : `Deleted ${n} talkgroups. Undo brings them back.`);
    setChecked(new Set());
    setTgSel(null);
  };

  return (
    <>
      <header>
        <div class="grow">
          <h2>Trunking</h2>
          <p>Trunked radio systems and their talkgroups. Select a system to duplicate or delete it. Select a talkgroup, or check several, to do the same with talkgroups. Changing a system between Motorola/P25 and EDACS/LTR reorganizes its stored data and drops settings the other kind does not have.</p>
        </div>
      </header>

      <div class="toolbar">
        <Button variant="primary" small onClick={() => setSysDlg("add")}>
          Add system
        </Button>
        <Button small onClick={() => setCsvOpen(true)} title="Make a system from a RadioReference sites file and its talkgroups file, or add, change and delete talkgroups from a CSV file">
          Import CSV…
        </Button>
        <Button small onClick={() => setCopyOpen(true)} title="Copy systems with their talkgroups, or talkgroups, from another image file into this one">
          Copy from file…
        </Button>
        <Button small disabled={!cur} onClick={dupSystem}>
          Duplicate system
        </Button>
        <Button small variant="danger" disabled={!cur} onClick={() => setConfirm("system")}>
          Delete system
        </Button>
      </div>

      {systems.length === 0 ? (
        <p class="muted">This image has no trunking systems. Add one, or use Import CSV… with a RadioReference system's sites file and talkgroups file to make one with its talkgroups.</p>
      ) : (
        <div class={view === "sheet" ? undefined : "split"} style={view === "sheet" ? "display:flex;flex-direction:column;gap:1rem;min-width:0" : undefined}>
          {view === "sheet" ? (
            <DataTable
              rows={systems}
              sheet={sysSheet}
              rowKey={(x) => x.head}
              onEdit={(x) => (setSel(x.head), setSysDlg("edit"))}
              onSelect={(x) => setSel(x.head)}
              selectedKey={sel}
              reveal={toSystem}
              editLabel={(x) => `Edit system ${x.sys.tag}`}
              filterPlaceholder="Filter systems…"
              empty="This image has no trunking systems."
              columns={sysColumns}
            />
          ) : (
            <div class="sys-list" role="list" aria-label="Trunking systems">
              {systems.map(({ head, sys }) => (
                <button key={head} data-key={head} class="sys-item" aria-pressed={sel === head} onClick={() => setSel(head)}>
                  <span class="name">{sys.tag || `System ${head}`}</span>
                  <span class="meta">
                    {SYSTEM_TYPES[sys.systemType] ?? `Type ${sys.systemType}`} · {tgs.filter((t) => t.tg.systemIndex === head).length} talkgroups
                  </span>
                </button>
              ))}
            </div>
          )}

          {cur ? (
            <div style="display:flex;flex-direction:column;gap:0.75rem;min-width:0">
              <div class="toolbar">
                <h2 class="grow">{cur.sys.tag || `System ${cur.head}`}</h2>
                <Button icon={undefined} onClick={() => setSysDlg("edit")}>
                  Edit system
                </Button>
              </div>
              <div class="chips">
                <Pill kind="accent">{SYSTEM_TYPES[cur.sys.systemType]}</Pill>
                {family(cur.sys.systemType) === 0 ? <Pill>Multi site: {MULTI_SITE_MODES[cur.sys.multiSiteMode] ?? "?"}</Pill> : null}
                <Pill>{cur.sys.frequenciesHz.filter((f) => f > 0).length} LCNs</Pill>
                <Pill>Dwell {cur.sys.ccDwell}</Pill>
                {cur.sys.lockout ? <Pill kind="warn">Lockout</Pill> : null}
              </div>
              <div class="toolbar">
                <span class="grow" />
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
              </div>
              <DataTable
                rows={mine}
                sheet={tgSheet}
                rowKey={(t) => t.index}
                onEdit={(t) => (setTgSel(t.index), setTgDlg({ kind: "edit", index: t.index }))}
                onSelect={(t) => setTgSel(t.index)}
                selectedKey={tgSel}
                reveal={toTalkgroup}
                checked={checked}
                onCheck={(rows, on) => setChecked((c) => { const n = new Set(c); for (const r of rows) on ? n.add(r.index) : n.delete(r.index); return n; })}
                toolbar={
                  <>
                    <Button variant="primary" small onClick={() => setTgDlg({ kind: "add" })}>
                      Add talkgroup
                    </Button>
                    <Button small onClick={() => setTgDlg({ kind: "add", wildcard: true })} title="A talkgroup that matches any ID on this system">
                      Add wildcard
                    </Button>
                    <Button small disabled={!picked.length} onClick={dupTg} title="Copy the checked talkgroups, or the selected one, within this system">
                      Duplicate
                    </Button>
                    <Button small variant="danger" disabled={!picked.length} onClick={() => setConfirm("talkgroup")} title="Delete the checked talkgroups, or the selected one">
                      Delete
                    </Button>
                    <Button small disabled={!picked.length || !otherSystems.length} onClick={() => setCmd("copy")} title="Copy the checked talkgroups into another system">
                      Copy to…
                    </Button>
                    <Button small disabled={!picked.length || !otherSystems.length} onClick={() => setCmd("move")} title="Move the checked talkgroups to another system">
                      Move to…
                    </Button>
                    <Button small disabled={!picked.length} onClick={() => setCmd("renumber")} title="Give the checked talkgroups consecutive object IDs">
                      Renumber…
                    </Button>
                    <Button small disabled={!canMoveTg(-1)} onClick={() => moveTg(-1)} title={MOVE_HINT}>
                      Move up
                    </Button>
                    <Button small disabled={!canMoveTg(1)} onClick={() => moveTg(1)} title={MOVE_HINT}>
                      Move down
                    </Button>
                    <Button small disabled={!picked.length} onClick={cutTg} title="Take the checked talkgroups out, to paste somewhere else">
                      Cut
                    </Button>
                    <Button small disabled={!picked.length} onClick={copyTg} title="Copy the checked talkgroups">
                      Copy
                    </Button>
                    <Button small disabled={!getClip()} onClick={pasteTg} title={getClip() ? `Add the ${getClip()!.records.length} cut or copied talkgroup(s) to this system` : "Cut or copy talkgroups first"}>
                      Paste
                    </Button>
                    <Button small disabled={mine.length < 2} onClick={() => setDupOpen(true)} title="Find talkgroups in this system with the same ID and type">
                      Find duplicates…
                    </Button>
                    <MenuButton
                      small
                      right
                      label="CSV"
                      title="This system's talkgroups as a CSV file"
                      items={[
                        { label: "Export CSV", hint: "This system's talkgroups, or the checked ones, as a file", disabled: !mine.length, onClick: exportCsv },
                        { label: "Import CSV…", hint: "Add, change and delete this system's talkgroups from a file", onClick: () => setCsvOpen(true) },
                      ]}
                    />
                  </>
                }
                editLabel={(t) => `Edit talkgroup ${t.tg.tag}`}
                filterPlaceholder="Filter talkgroups…"
                empty="This system has no talkgroups."
                columns={tgColumns(cur.sys.systemType)}
              />
            </div>
          ) : null}
        </div>
      )}

      {orphans.length ? (
        <section class="section" aria-label="Unassigned talkgroups" style="margin-top:1rem">
          <h3>Unassigned talkgroups ({orphans.length})</h3>
          <p class="muted">
            These talkgroups belong to no system in this image. Assign them to a system, edit them, or delete them.
          </p>
          <DataTable
            rows={orphans}
            sheet={sheetFor(3)}
            rowKey={(t) => t.index}
            onEdit={(t) => (setOrphanSel(t.index), setTgDlg({ kind: "edit", index: t.index }))}
            onSelect={(t) => setOrphanSel(t.index)}
            selectedKey={orphanSel}
            reveal={toOrphan}
            checked={orphanChecked}
            onCheck={(rows, on) => setOrphanChecked((c) => { const n = new Set(c); for (const r of rows) on ? n.add(r.index) : n.delete(r.index); return n; })}
            toolbar={
              <>
                <Button variant="primary" small disabled={!orphanPicked.length || !systems.length} onClick={() => setAssigning(true)} title={systems.length ? "Make the checked talkgroups, or the selected one, part of a system" : "Add a system first"}>
                  Assign to system…
                </Button>
                <Button small variant="danger" disabled={!orphanPicked.length} onClick={() => setOrphanDelete(true)} title="Delete the checked talkgroups, or the selected one">
                  Delete
                </Button>
              </>
            }
            editLabel={(t) => `Edit talkgroup ${t.tg.tag}`}
            filterPlaceholder="Filter unassigned talkgroups…"
            empty="No unassigned talkgroups."
            columns={tgColumns(3)}
          />
        </section>
      ) : null}

      {help ? <SheetShortcuts onClose={() => setHelp(false)} /> : null}
      {sysDlg === "edit" && cur ? (
        <SystemDialog
          title={`System: ${cur.sys.tag || cur.head}`}
          sys={cur.sys}
          onClose={() => setSysDlg(null)}
          onSave={(d) => {
            const err = change(`System "${cur.sys.tag}"`, (i) => i.setTrunkSystem(cur.head, d));
            if (!err) toast(`System "${d.tag}" updated`);
            return err;
          }}
        />
      ) : null}
      {sysDlg === "add" ? (
        <SystemDialog
          title="New system"
          sys={defaultTrunkSystem()}
          onClose={() => setSysDlg(null)}
          onSave={(d) => {
            let made = -1;
            const err = change("Add system", (i) => void (made = i.addTrunkSystem(d)));
            if (!err) (setSel(made), toast(`Added system "${d.tag}"`));
            return err;
          }}
        />
      ) : null}
      {copyOpen ? (
        <CopyFromFile
          bytes={img.toBytes()}
          initial="systems"
          onClose={() => setCopyOpen(false)}
          onImport={(image, summary) => {
            const err = change("Copy from another file", (i) => i.data.set(image));
            if (!err) (setChecked(new Set()), toast(`Copied ${summary} from the other file. Undo takes it all back.`));
            return err;
          }}
        />
      ) : null}
      {rrOpen ? (
        <RrSystemImport
          bytes={img.toBytes()}
          listNames={img.getGeneral().scanListNames}
          sites={rrOpen}
          onClose={() => setRrOpen(null)}
          onImport={(image, head, summary) => {
            const err = change("Import system from RadioReference", (i) => i.data.set(image));
            if (!err) (setSel(head), toast(`Added ${summary} from RadioReference. Undo takes it all back.`));
            return err;
          }}
        />
      ) : null}
      {tgDlg?.kind === "edit" && tgCur ? (
        <TalkgroupDialog
          title={`Talkgroup: ${tgCur.tg.tag || tgCur.index}`}
          tg={tgCur.tg}
          hits={img.hitCount(tgCur.index)}
          type={systems.find((x) => x.head === tgCur.tg.systemIndex)?.sys.systemType ?? 3}
          listNames={img.getGeneral().scanListNames}
          onClose={() => setTgDlg(null)}
          onSave={(d, clearHits) => {
            const err = change(`Talkgroup "${tgCur.tg.tag}"`, (i) => {
              i.setTalkgroup(tgCur.index, d);
              if (clearHits) i.clearHitCounts([tgCur.index]);
            });
            if (!err) toast(`Talkgroup "${d.tag}" updated`);
            return err;
          }}
        />
      ) : null}
      {tgDlg?.kind === "add" && cur ? (
        <TalkgroupDialog
          title={tgDlg.wildcard ? "New wildcard talkgroup" : "New talkgroup"}
          tg={tgDlg.wildcard ? { ...img.defaultTalkgroup(cur.head), tag: "WILDCARD", wildcard: true } : img.defaultTalkgroup(cur.head)}
          type={cur.sys.systemType}
          listNames={img.getGeneral().scanListNames}
          onClose={() => setTgDlg(null)}
          onSave={(d) => {
            let made = -1;
            const err = change("Add talkgroup", (i) => void (made = i.addTalkgroup(d)));
            if (!err) (setTgSel(made), toast(`Added talkgroup "${d.tag}"`));
            return err;
          }}
        />
      ) : null}
      {dupOpen && cur ? (
        <DuplicatesDialog
          systemName={cur.sys.tag || `System ${cur.head}`}
          systemType={cur.sys.systemType}
          items={mine}
          onClose={() => setDupOpen(false)}
          onDelete={(gone) => {
            const n = gone.length;
            const err = change(`Delete ${n} duplicate talkgroup${n === 1 ? "" : "s"}`, (i) => gone.forEach((x) => i.deleteTalkgroup(x)));
            if (!err) (setChecked(new Set()), setTgSel(null), toast(`Deleted ${n} duplicate${n === 1 ? "" : "s"}. Undo brings ${n === 1 ? "it" : "them"} back.`));
            return err;
          }}
        />
      ) : null}
      {csvOpen ? (
        <CsvImport
          kind="talkgroups"
          bytes={img.toBytes()}
          listNames={img.getGeneral().scanListNames}
          systems={systems.map((s) => ({ head: s.head, name: s.sys.tag || `System ${s.head}`, type: s.sys.systemType }))}
          system={cur?.head ?? null}
          onSites={(source) => (setCsvOpen(false), setRrOpen(source))}
          onClose={() => setCsvOpen(false)}
          onImport={(image, summary, system) => {
            const err = change("Import talkgroups from CSV", (i) => i.data.set(image));
            if (!err) (system !== null && setSel(system), setChecked(new Set()), toast(`Talkgroups imported: ${summary}. Undo takes it all back.`));
            return err;
          }}
        />
      ) : null}
      {cmd === "copy" || cmd === "move" ? (
        <TargetSystemDialog
          verb={cmd}
          count={picked.length}
          systems={otherSystems.map((s) => ({ value: s.head, label: s.sys.tag || `System ${s.head}` }))}
          onClose={() => setCmd(null)}
          onDo={(target) => {
            const name = systems.find((s) => s.head === target)?.sys.tag || `System ${target}`;
            const n = picked.length;
            const err = change(`${cmd === "copy" ? "Copy" : "Move"} ${n} talkgroup${n === 1 ? "" : "s"} to \"${name}\"`, (i) => void (cmd === "copy" ? i.copyTalkgroups(picked, target) : i.moveTalkgroups(picked, target)));
            if (!err) (setChecked(new Set()), toast(`${cmd === "copy" ? "Copied" : "Moved"} ${n} talkgroup${n === 1 ? "" : "s"} to \"${name}\"`));
            return err;
          }}
        />
      ) : null}
      {assigning && orphanPicked.length ? (
        <TargetSystemDialog
          verb="assign"
          count={orphanPicked.length}
          systems={systems.map((x) => ({ value: x.head, label: `${x.sys.tag || `System ${x.head}`} (${SYSTEM_TYPES[x.sys.systemType] ?? `Type ${x.sys.systemType}`})` }))}
          onClose={() => setAssigning(false)}
          onDo={assignOrphans}
        />
      ) : null}
      {orphanDelete && orphanPicked.length ? (
        <ConfirmDialog title={orphanPicked.length === 1 ? "Delete talkgroup?" : `Delete ${orphanPicked.length} talkgroups?`} confirmLabel="Delete" danger onClose={() => setOrphanDelete(false)} onConfirm={delOrphans}>
          <p>Delete {orphanPicked.length === 1 ? "this unassigned talkgroup" : `these ${orphanPicked.length} unassigned talkgroups`}? Undo brings {orphanPicked.length === 1 ? "it" : "them"} back.</p>
        </ConfirmDialog>
      ) : null}
      {cmd === "renumber" ? (
        <RenumberDialog
          count={picked.length}
          firstFree={img.freeObjectIndexes()[0] ?? 0}
          onClose={() => setCmd(null)}
          onDo={(first) => {
            const n = picked.length;
            let made: number[] = [];
            const err = change(`Renumber ${n} talkgroup${n === 1 ? "" : "s"} from object ${first}`, (i) => void (made = i.renumberTalkgroups(picked, first)));
            if (!err) (setChecked(new Set()), setTgSel(made[0] ?? null), toast(`Renumbered ${n} talkgroup${n === 1 ? "" : "s"} to objects ${made[0]}${n > 1 ? `–${made[n - 1]}` : ""}`));
            return err;
          }}
        />
      ) : null}
      {confirm === "system" && cur ? (
        <ConfirmDialog title="Delete system?" confirmLabel="Delete" danger onClose={() => setConfirm(null)} onConfirm={delSystem}>
          <p>
            Delete the system “{cur.sys.tag}”{mine.length ? ` and its ${mine.length} talkgroup${mine.length === 1 ? "" : "s"}` : ""}? You can undo this.
          </p>
        </ConfirmDialog>
      ) : null}
      {confirm === "talkgroup" && picked.length ? (
        <ConfirmDialog title={onlyPicked ? "Delete talkgroup?" : `Delete ${picked.length} talkgroups?`} confirmLabel="Delete" danger onClose={() => setConfirm(null)} onConfirm={delTg}>
          {onlyPicked ? (
            <p>Delete the talkgroup “{onlyPicked.tg.tag}”? You can undo this.</p>
          ) : (
            <>
              <p>Delete these {picked.length} talkgroups? You can undo this.</p>
              <p class="small muted">{nameList(pickedTgs().map((t) => t.tg.tag || `object ${t.index}`))}</p>
            </>
          )}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

// -------------------------------------------------------------------- system

function SystemDialog(props: { title: string; sys: TrunkSystem; onClose: () => void; onSave: (d: TrunkSystem) => string | null }) {
  const [d, setD] = useState<TrunkSystem>(() => structuredClone(props.sys));
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof TrunkSystem>(k: K, v: TrunkSystem[K]) => (setD((x) => ({ ...x, [k]: v })), null);
  const flag = (k: "audioBoost" | "lockout" | "superTrack" | "digitalAgc" | "nfm" | "attenuator" | "ltrAutoHr" | "edacsNarrowInvert" | "scanAllControlChannels", label: string, hint?: string) => (
    <Check label={label} hint={hint} checked={d[k]} onChange={(v) => set(k, v)} />
  );
  const moto = family(d.systemType) === 0;
  const en = systemEnables(d.systemType);
  const anyTable = en.tables.some(Boolean);
  const crossing = family(d.systemType) !== family(props.sys.systemType);

  const save = () => {
    const err = props.onSave(d);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title={props.title}
      size="large"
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
          <h3>System</h3>
          <div class="form-grid">
            <TextInput label="Name" value={d.tag} maxLength={16} onChange={(v) => set("tag", v)} />
            <Select
              label="System type"
              value={d.systemType}
              options={opts(SYSTEM_TYPES)}
              onChange={(v) => (setD((x) => ({ ...x, systemType: v, trunkingTable: tableForType(v, x.trunkingTable) })), null)}
              hint={crossing ? "Changing between Motorola/P25 and EDACS/LTR reorganizes the stored data; settings the new kind lacks are dropped." : undefined}
            />
            <NumberInput label="Control channel dwell" value={d.ccDwell} min={0} max={200} unit="×100 ms" onChange={(v) => set("ccDwell", v)} />
          </div>
        </section>

        <section class="section">
          <h3>Options</h3>
          {flag("audioBoost", "Audio boost")}
          {flag("lockout", "Lockout")}
          {flag("digitalAgc", "Digital AGC")}
          {flag("superTrack", "SuperTrack")}
          {flag("nfm", "NFM")}
          {flag("attenuator", "Attenuator")}
        </section>

        <Section title="Multi site" off={en.multiSite ? undefined : "Multi site mode applies to Motorola and P25 systems."}>
          <div class="form-grid">
            <Select label="Multi site mode" value={d.multiSiteMode} options={opts(MULTI_SITE_MODES)} onChange={(v) => set("multiSiteMode", v)} />
          </div>
          {en.multiSite && d.multiSiteMode === 1 ? (
            <div class="form-grid">
              <NumberInput label="ROAM threshold low" value={d.roamLow} min={0} max={99} onChange={(v) => set("roamLow", v)} />
              <NumberInput label="ROAM threshold high" value={d.roamHigh} min={0} max={99} onChange={(v) => set("roamHigh", v)} />
            </div>
          ) : null}
          {en.multiSite && d.multiSiteMode === 2
            ? flag("scanAllControlChannels", "Scan all control channels", "Scan every control channel that can be received on each pass through this system.")
            : null}
        </Section>

        <Section title="Trunking tables" off={anyTable ? undefined : moto ? "P25 Auto always uses the normal tables." : "Trunking tables apply to Motorola and P25 systems."}>
          <div class="form-grid">
            <Select
              label="Tables"
              value={anyTable ? d.trunkingTable : 0}
              options={TRUNKING_TABLES.map((label, value) => ({ value, label, disabled: !en.tables[value] }))}
              onChange={(v) => set("trunkingTable", v)}
              hint={d.systemType === 1 ? "Motorola VHF/UHF systems always use custom tables." : undefined}
            />
          </div>
        </Section>

        <Section
          title="Motorola 3600 bps fleet map"
          off={en.fleet ? undefined : "Fleet maps apply to Motorola 800/900 and VHF/UHF systems."}
        >
          <div class="form-grid">
            <Select label="Preset" value={d.fleetPreset ?? 0} options={opts(FLEET_PRESETS)} onChange={(v) => set("fleetPreset", v)} />
          </div>
          <fieldset class="group" disabled={d.fleetPreset !== FLEET_PRESET_CUSTOM}>
            <div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax(6.5rem,1fr))">
              {(d.fleetCustom ?? Array<number>(8).fill(0)).map((b, i) => (
                <Select key={i} label={`B${i}`} value={b} options={FLEET_BLOCKS} onChange={(v) => set("fleetCustom", setFleetBlock(d.fleetCustom!, i, v))} />
              ))}
            </div>
            <p class="small muted">S12, S13 and S14 are larger than one block, so choosing one also sets its neighbors (2, 4 or all 8 blocks).</p>
          </fieldset>
        </Section>

        <Section title="EDACS Narrow option" off={en.narrowInvert ? undefined : "This applies to EDACS Narrow systems."}>
          {flag("edacsNarrowInvert", "EDACS Narrow Invert")}
        </Section>

        <Section title="LTR options" off={en.autoHr ? undefined : "These apply to LTR systems."}>
          {flag("ltrAutoHr", "Auto-HR")}
        </Section>
      </div>

      {moto && en.tables[2] && d.trunkingTable === 2 && d.customTables ? (
        <Section title="Custom frequency tables" note="Channel range, step, offset and base frequency for each table row. Leave unused rows at zero.">
          <CustomTables rows={d.customTables} onChange={(rows) => set("customTables", rows)} />
        </Section>
      ) : null}

      <Section title="Frequencies (LCN)" note="Leave a channel blank for none.">
        <div class="lcn-grid">
          {d.frequenciesHz.map((hz, i) => (
            <div class="lcn" key={i}>
              <span>{pad2(i + 1)}</span>
              <MHzInput label={`LCN ${i + 1}`} hz={hz} allowBlank onChange={(v) => set("frequenciesHz", d.frequenciesHz.map((x, k) => (k === i ? v : x)))} class="grow" />
            </div>
          ))}
        </div>
      </Section>
    </Modal>
  );
}

/** A compact numeric cell for the custom table grid. */
function Cell(props: { value: number; label: string; show: (n: number) => string; parse: (s: string) => { ok: true; value: number } | { ok: false; error: string }; onCommit: (n: number) => void }) {
  const d = useDraft(props.value, props.show, (text) => {
    const p = props.parse(text);
    return p.ok ? p.value : undefined;
  });
  return (
    <input
      class={`input mono ${d.err ? "invalid" : ""}`}
      style="min-width:5.5rem"
      aria-label={props.label}
      title={d.err ?? undefined}
      value={d.draft}
      onInput={(e) => {
        const v = e.currentTarget.value;
        d.setDraft(v);
        const p = props.parse(v);
        if (p.ok) (d.setErr(null), props.onCommit(p.value));
        else d.setErr(p.error);
      }}
      onBlur={() => !d.err && d.reset()}
    />
  );
}

function CustomTables(props: { rows: CustomTable[]; onChange: (rows: CustomTable[]) => void }) {
  const upd = (i: number, patch: Partial<CustomTable>) => props.onChange(props.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const int16 = (s: string) => parseIntIn(s, 0, 65535);
  const step = (s: string): { ok: true; value: number } | { ok: false; error: string } => {
    const n = Number(s);
    const hz = Math.round(n * 1000);
    return Number.isFinite(n) && n >= 0 && hz % 625 === 0 && hz <= TABLE_STEP_MAX_HZ ? { ok: true, value: hz } : { ok: false, error: "Step in kHz, a multiple of 0.625 up to 200" };
  };
  return (
    <>
      <div class="toolbar">
        <Button onClick={() => props.onChange(p25OffsetsPreset())} title="Replace every row with sixteen 4096-channel blocks">
          P25 offsets
        </Button>
        <Button onClick={() => props.onChange(rebanded800Preset())} title="Replace every row with the rebanded 800 MHz plan">
          800 rebanded
        </Button>
      </div>
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            {["#", "Ch low", "Ch high", "Offset", "Step (kHz)", "Base (MHz)"].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.slice(0, CUSTOM_TABLE_COUNT).map((r, i) => (
            <tr key={i}>
              <td class="mono">{pad2(i)}</td>
              <td><Cell label={`Row ${i} channel low`} value={r.chLo} show={String} parse={int16} onCommit={(v) => upd(i, { chLo: v })} /></td>
              <td><Cell label={`Row ${i} channel high`} value={r.chHi} show={String} parse={int16} onCommit={(v) => upd(i, { chHi: v })} /></td>
              <td><Cell label={`Row ${i} offset`} value={r.offset} show={String} parse={int16} onCommit={(v) => upd(i, { offset: v })} /></td>
              <td><Cell label={`Row ${i} step`} value={r.stepHz} show={(n) => String(n / 1000)} parse={step} onCommit={(v) => upd(i, { stepHz: v })} /></td>
              <td><Cell label={`Row ${i} base`} value={r.baseHz} show={(n) => (n === 0 ? "0" : formatMHz(n))} parse={(s) => (Number(s) === 0 ? { ok: true, value: 0 } : parseMHz(s))} onCommit={(v) => upd(i, { baseHz: v })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

// ----------------------------------------------------------------- talkgroup

function TargetSystemDialog(props: { verb: "copy" | "move" | "assign"; count: number; systems: { value: number; label: string }[]; onClose: () => void; onDo: (target: number) => string | null }) {
  const [target, setTarget] = useState(props.systems[0]?.value ?? 0);
  const [error, setError] = useState<string | null>(null);
  const copy = props.verb === "copy";
  const run = () => {
    const err = props.onDo(target);
    if (err) return setError(err);
    props.onClose();
  };
  return (
    <Modal
      title={`${copy ? "Copy" : props.verb === "assign" ? "Assign" : "Move"} ${props.count} talkgroup${props.count === 1 ? "" : "s"}`}
      size="narrow"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" onClick={run}>
            {copy ? "Copy" : props.verb === "assign" ? "Assign" : "Move"}
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <Select label="To system" value={target} options={props.systems} onChange={(v) => (setTarget(v), null)} hint={copy ? "Each talkgroup is duplicated into the lowest free slots; the originals stay." : "Only the system a talkgroup belongs to changes."} />
    </Modal>
  );
}

function RenumberDialog(props: { count: number; firstFree: number; onClose: () => void; onDo: (first: number) => string | null }) {
  const [first, setFirst] = useState(props.firstFree);
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    const err = props.onDo(first);
    if (err) return setError(err);
    props.onClose();
  };
  return (
    <Modal
      title={`Renumber ${props.count} talkgroup${props.count === 1 ? "" : "s"}`}
      size="narrow"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <SubmitButton variant="primary" onClick={run}>
            Renumber
          </SubmitButton>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <NumberInput label="First object ID" value={first} min={0} max={1851} onChange={(v) => (setFirst(v), null)} hint="The talkgroups move, in list order, to consecutive object IDs from here. Every target slot must be free." />
    </Modal>
  );
}

function TalkgroupDialog(props: { title: string; tg: Talkgroup; hits?: number; type: number; listNames: string[]; onClose: () => void; onSave: (d: Talkgroup, clearHits: boolean) => string | null }) {
  const [clearHits, setClearHits] = useState(false);
  const [d, setD] = useState<Talkgroup>({ ...props.tg, scanLists: [...props.tg.scanLists] });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Talkgroup>(k: K, v: Talkgroup[K]) => (setD((x) => ({ ...x, [k]: v })), null);
  const flag = (k: "priority" | "lockout" | "audioBoost" | "ledLatch" | "ledFlash", label: string) => <Check label={label} checked={d[k]} onChange={(v) => set(k, v)} />;
  const save = () => {
    const err = props.onSave(d, clearHits);
    if (err) return setError(err);
    props.onClose();
  };
  const idHint =
    props.type === 4 || props.type === 5
      ? `EDACS agency-fleet-subfleet: ${edacsAfs(d.talkgroupId)}`
      : props.type === 6
        ? `LTR area-home repeater-user: ${ltrParts(d.talkgroupId)}`
        : "Decimal ID";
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
          <h3>Talkgroup</h3>
          <div class="form-grid">
            <TextInput label="Name" value={d.tag} maxLength={16} onChange={(v) => set("tag", v)} />
            <NumberInput label="ID" value={d.wildcard ? 0 : d.talkgroupId} min={0} max={65535} disabled={d.wildcard} hint={d.wildcard ? "A wildcard matches any ID." : idHint} onChange={(v) => set("talkgroupId", v)} />
            <Check
              label="Wildcard"
              checked={d.wildcard}
              hint="Matches any ID on this system. Stored as an ID of FF FF FF."
              onChange={(v) => (setD((x) => ({ ...x, wildcard: v, talkgroupId: !v && x.wildcard ? 0 : x.talkgroupId })), null)}
            />
            <Select
              label="Object type"
              value={d.objectType}
              options={[
                { value: TG_OBJECT_TALKGROUP, label: "Talkgroup" },
                { value: TG_OBJECT_PRIVATE, label: "Private" },
              ]}
              onChange={(v) => set("objectType", v)}
            />
          </div>
          {props.hits !== undefined ? <HitCount count={props.hits} cleared={clearHits} onClear={() => setClearHits(true)} /> : null}
        </section>
        <section class="section">
          <h3>Scanning</h3>
          <Check label="Delay enabled" checked={d.delayEnabled} onChange={(v) => set("delayEnabled", v)} />
          <Select label="Delay time" value={d.delayTenths} disabled={!d.delayEnabled} options={DELAY_TENTHS.map((t) => ({ value: t, label: formatDelay(t) }))} onChange={(v) => set("delayTenths", v)} />
          {flag("priority", "Priority")}
          {flag("lockout", "Lockout")}
          {flag("audioBoost", "Audio boost")}
        </section>
        <section class="section">
          <h3>Alert</h3>
          <div class="form-grid">
            <Select label="Alarm type" value={d.alarm} options={opts(ALARMS)} onChange={(v) => set("alarm", v)} />
            <Select label="Backlight" value={d.backlight} options={opts(BACKLIGHT)} onChange={(v) => set("backlight", v)} />
            <LedSelect value={d.ledColor} onChange={(v) => set("ledColor", v)} />
          </div>
          {flag("ledLatch", "LED latch")}
          {flag("ledFlash", "LED flash")}
        </section>
      </div>
      <section class="section">
        <h3>Scan lists</h3>
        <ListsPicker lists={d.scanLists} favorites={d.favorites} skywarn={d.skywarn} names={props.listNames} onChange={(n) => setD((x) => ({ ...x, scanLists: n.lists, favorites: n.favorites, skywarn: n.skywarn }))} />
      </section>
    </Modal>
  );
}
