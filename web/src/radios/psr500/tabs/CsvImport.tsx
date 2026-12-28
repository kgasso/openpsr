// SPDX-License-Identifier: GPL-3.0-or-later
import {
  IMPORT_FORMATS,
  type ImportFormat,
  type ImportKind,
  type ImportPlan,
  type ImportSettings,
  type PlannedRow,
  MODES,
  describeSquelch,
  formatMapping,
  importFields,
  isRrSitesFile,
  modeCounts,
  planChannelCsv,
  planTalkgroupCsv,
  startSettings,
} from "@openpsr/core/psr500";
import { parseCsv } from "@openpsr/core";
import { useMemo, useState } from "preact/hooks";
import { Button, Check, Modal, Pill, Select } from "../../../shell/ui/kit";
import { browserStore, saveMapping, savedMapping } from "../lib/csvMappings";
import { formatMHz, talkgroupIdText } from "../lib/format";
import { misplacedFile } from "../lib/importHints";

const IGNORE = "";
const SHOWN = 200;

const ACTION: Record<PlannedRow["action"], { label: string; kind?: "accent" | "warn" | "error" | "ok" | "info" }> = {
  add: { label: "Add", kind: "ok" },
  change: { label: "Change", kind: "info" },
  delete: { label: "Delete", kind: "warn" },
  skip: { label: "Left out" },
  bad: { label: "Problem", kind: "error" },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The first few values a column holds, for the mapping table. */
function samples(rows: readonly (readonly string[])[], c: number, header: boolean): string {
  const values = (header ? rows.slice(1) : rows).map((r) => (r[c] ?? "").trim()).filter((v) => v !== "");
  return [...new Set(values)].slice(0, 3).join(" · ");
}

/**
 * Adds, changes and deletes channels or talkgroups from a CSV file of any layout: an OpenPSR export, a
 * RadioReference or CHIRP file (recognized by their headers), or any other table whose columns the user
 * maps. Shows what every row will do; nothing changes until Import is pressed, and Undo takes it all back.
 */
export function CsvImport(props: {
  kind: ImportKind;
  bytes: Uint8Array;
  listNames: readonly string[];
  /** talkgroups: the systems to choose from, and the one chosen first */
  systems?: ReadonlyArray<{ head: number; name: string; type: number }>;
  system?: number | null;
  /** talkgroups: called instead when the file is a RadioReference sites file, which makes a new system */
  onSites?: (source: { text: string; name: string }) => void;
  onClose: () => void;
  onImport: (image: Uint8Array, summary: string, system: number | null) => string | null;
}) {
  const { kind } = props;
  const [source, setSource] = useState<{ text: string; name: string } | null>(null);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [settings, setSettings] = useState<ImportSettings | null>(null);
  const [remembered, setRemembered] = useState(false);
  const [edited, setEdited] = useState(false);
  const [system, setSystem] = useState<number | null>(props.system ?? props.systems?.[0]?.head ?? null);
  const store = browserStore();

  const take = (text: string, name: string) => {
    setError(null);
    let parsed: string[][];
    try {
      parsed = parseCsv(text);
    } catch (e) {
      return setError((e as Error).message);
    }
    if (parsed.length === 0) return setError("There are no rows in that.");
    if (kind === "talkgroups" && props.onSites && isRrSitesFile(parsed[0]!)) return props.onSites({ text, name });
    const elsewhere = misplacedFile(kind, parsed);
    if (elsewhere) return setError(elsewhere);
    const start = startSettings(kind, parsed);
    const saved = start.format === "custom" ? savedMapping(store, kind, parsed[0]!) : null;
    setSource({ text, name });
    setRows(parsed);
    setSettings(saved ? { ...start, ...saved } : start);
    setRemembered(!!saved);
    setEdited(false);
  };
  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      take(await file.text(), file.name);
    } catch (e) {
      setError(`Could not read that file: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const width = rows ? Math.max(...rows.map((r) => r.length)) : 0;
  const mapping = settings ? Array.from({ length: width }, (_, c) => settings.mapping[c] ?? null) : [];
  const update = (over: Partial<ImportSettings>) => setSettings((s) => (s ? { ...s, ...over } : s));
  const setColumn = (c: number, key: string) => {
    const next = mapping.map((k, i) => (i === c ? key || null : key && k === key ? null : k));
    update({ mapping: next, format: settings!.format === "openpsr" ? "openpsr" : "custom" });
    setEdited(true);
  };
  const setFormat = (format: ImportFormat) => {
    if (!rows || !settings) return;
    const fresh = startSettings(kind, rows, format);
    setSettings({ ...settings, ...formatMapping(kind, format, rows), format, skipRepeats: fresh.skipRepeats });
    setEdited(false);
  };

  const plan = useMemo((): { plan: ImportPlan } | { error: string } | null => {
    if (!rows || !settings) return null;
    try {
      if (kind === "channels") return { plan: planChannelCsv(props.bytes, rows, { ...settings, mapping }) };
      if (system === null) return { error: props.systems?.length ? "Choose the system the talkgroups go into." : "This image has no trunking system for the talkgroups. Add one first, or choose a RadioReference sites file here to make one." };
      return { plan: planTalkgroupCsv(props.bytes, system, rows, { ...settings, mapping }) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [rows, settings, system, props.bytes]);
  const ok = plan && "plan" in plan ? plan.plan : null;
  const count = (a: PlannedRow["action"]) => ok?.rows.filter((r) => r.action === a).length ?? 0;
  const work = ok ? ok.changed.length + ok.deleted.length + ok.added.length : 0;
  const noun = kind === "channels" ? "channel" : "talkgroup";
  const summary = ok ? [ok.added.length && `${plural(ok.added.length, noun)} added`, ok.changed.length && `${ok.changed.length} changed`, ok.deleted.length && `${ok.deleted.length} deleted`].filter(Boolean).join(", ") : "";
  const has = (key: string) => mapping.includes(key);
  const modes = kind === "talkgroups" && rows && settings ? modeCounts(rows, { header: settings.header, mapping }) : null;
  const allTdma = !!modes && modes.total > 0 && modes.tdma === modes.total;
  const systemType = props.systems?.find((s) => s.head === system)?.type ?? 0;

  const fieldOptions = useMemo(() => [{ value: IGNORE, label: "(ignore)" }, ...importFields(kind).map((f) => ({ value: f.key, label: f.label }))], [kind]);
  const listOptions = [
    { value: -1, label: kind === "channels" ? "As a new channel would be" : "As the system's new talkgroups would be" },
    { value: 0, label: "None" },
    ...Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: `${i + 1}: ${props.listNames[i] || `List ${i + 1}`}` })),
  ];

  const run = () => {
    if (!ok?.image || !rows || !settings) return;
    if (settings.format === "custom" && (edited || remembered)) saveMapping(store, kind, rows[0]!, { header: settings.header, mapping });
    const err = props.onImport(ok.image, summary, system);
    if (err) return setError(err);
    props.onClose();
  };

  const what = (r: PlannedRow) => {
    if (kind === "channels") {
      const c = r.channels[0];
      return c ? [formatMHz(c.frequencyHz), c.tag, `${MODES[c.mode] ?? ""} ${describeSquelch(c)}`.trim()] : ["", "", ""];
    }
    const t = r.talkgroup;
    return t ? [talkgroupIdText(systemType, t.talkgroupId, t.wildcard), t.tag, ""] : ["", "", ""];
  };
  const note = (r: PlannedRow) =>
    [r.reason, ...r.errors, ...r.warnings, r.channels.length > 1 ? `also adds the repeater input ${formatMHz(r.channels[1]!.frequencyHz)} as ${r.channels[1]!.tag}` : null].filter(Boolean).join("; ");

  return (
    <Modal
      title={kind === "channels" ? "Import channels from a CSV file" : "Import talkgroups from a CSV file"}
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ok?.image || work === 0} onClick={run}>
            {work ? `Import (${summary})` : "Import"}
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        {kind === "channels"
          ? "Reads OpenPSR's own exports, RadioReference frequency files and CHIRP exports by themselves, and any other table once you say which column is which. A row with an object number changes or deletes that channel; other rows add channels. Trunking systems and their talkgroups are imported on the Trunking tab."
          : "Reads OpenPSR's own exports and RadioReference talkgroup files by themselves, and any other table once you say which column is which. A row with an object number changes or deletes that talkgroup; other rows add talkgroups. A RadioReference sites file makes a new system, with its talkgroups file. Frequency lists go in on the Conventional tab."}
      </p>
      <label class="field">
        <span class="label">CSV file</span>
        <input class="input" type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => load(e.currentTarget.files?.[0])} />
      </label>
      <label class="field">
        <span class="label">Or paste rows here (from a spreadsheet, with or without the header row)</span>
        <textarea class="input mono" rows={3} value={pasted} onInput={(e) => setPasted(e.currentTarget.value)} />
      </label>
      <div class="toolbar">
        <Button small disabled={!pasted.trim()} onClick={() => take(pasted, "Pasted text")}>
          Read pasted rows
        </Button>
      </div>

      {rows && settings ? (
        <>
          <div class="toolbar">
            <Select
              label="Read as"
              value={settings.format}
              options={IMPORT_FORMATS.map((f) => ({ value: f.id, label: f.id === startSettings(kind, rows).format && f.id !== "custom" ? `${f.label} (recognized)` : f.label }))}
              onChange={(v) => (setFormat(v as ImportFormat), null)}
            />
            {kind === "talkgroups" && props.systems?.length ? (
              <Select label="Into system" value={system ?? -1} options={props.systems.map((s) => ({ value: s.head, label: s.name }))} onChange={(v) => (setSystem(Number(v)), null)} />
            ) : null}
            <Check label="First row is a header" checked={settings.header} onChange={(v) => (update({ header: v }), null)} />
          </div>
          {remembered ? <p class="muted small">Using the columns you chose last time for a file with this header.</p> : null}

          <details open={settings.format === "custom"}>
            <summary>Columns ({mapping.filter(Boolean).length} of {width} used)</summary>
            <div class="table-wrap">
              <table class="data">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Column</th>
                    <th scope="col">Values</th>
                    <th scope="col">Read as</th>
                  </tr>
                </thead>
                <tbody>
                  {mapping.map((key, c) => (
                    <tr key={c}>
                      <td class="num">{c + 1}</td>
                      <td>{settings.header ? rows[0]![c] || <span class="muted">(no name)</span> : <span class="muted">Column {c + 1}</span>}</td>
                      <td class="mono small">{samples(rows, c, settings.header)}</td>
                      <td>
                        <select class="input" aria-label={`Read column ${c + 1} as`} value={key ?? IGNORE} onChange={(e) => setColumn(c, e.currentTarget.value)}>
                          {fieldOptions.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <div class="toolbar">
            <Check
              label={kind === "channels" ? "Leave out channels the scanner already has" : "Leave out talkgroups whose ID the system already has"}
              hint={kind === "channels" ? "Same frequency and tone, already in the scanner or added by an earlier row." : "Or that an earlier row adds."}
              checked={settings.skipRepeats}
              onChange={(v) => (update({ skipRepeats: v }), null)}
            />
            {kind === "channels" && (has("input") || has("chirp_duplex")) ? (
              <Check label="Also add each repeater input as a channel" hint="Its name ends in i." checked={settings.inputs} onChange={(v) => (update({ inputs: v }), null)} />
            ) : null}
            {kind === "channels" && has("chirp_tone") ? (
              <Check
                label="Listen for transmit-only tones"
                hint="CHIRP's Tone setting is the tone a radio sends to a repeater; the repeater may not send it back."
                checked={settings.txTone}
                onChange={(v) => (update({ txTone: v }), null)}
              />
            ) : null}
            {kind === "talkgroups" && has("rr_mode") ? (
              <>
                <Check label="Leave out encrypted talkgroups" hint="Mode contains E." checked={settings.skipEncrypted} onChange={(v) => (update({ skipEncrypted: v }), null)} />
                <Check label="Leave out TDMA talkgroups" hint="Mode starts with T: P25 Phase 2, which the scanner cannot decode." checked={settings.skipTdma} onChange={(v) => (update({ skipTdma: v }), null)} />
              </>
            ) : null}
          </div>
          {!has("scan_lists") && !has("lists") ? (
            <Select
              label={kind === "channels" ? "Scan list for new channels" : "Scan list for new talkgroups"}
              value={settings.scanList ?? -1}
              options={listOptions}
              onChange={(v) => (update({ scanList: Number(v) < 0 ? null : Number(v) }), null)}
            />
          ) : null}

          {plan && "error" in plan ? (
            <div class="banner error" role="alert">
              {plan.error}
            </div>
          ) : null}
          {allTdma ? (
            <div class="banner warn" role="note">
              All {modes!.total} talkgroups in this file are TDMA (P25 Phase 2), which this scanner cannot decode.{" "}
              {settings.skipTdma ? "None will be added; the system is probably Phase 2 only." : "They will be added, but they will not be heard."}
            </div>
          ) : null}
          {ok ? (
            <>
              <p aria-live="polite">
                {source!.name}: {plural(ok.rows.length, "row")}.{" "}
                {[
                  count("add") && `${count("add")} will add`,
                  ok.changed.length && `${ok.changed.length} will change`,
                  ok.unchanged.length && `${ok.unchanged.length} already as written`,
                  count("delete") && `${count("delete")} will delete`,
                  count("skip") && `${count("skip")} left out`,
                  count("bad") && `${count("bad")} with problems, left out`,
                ]
                  .filter(Boolean)
                  .join(", ") || "Nothing to do"}
                .
              </p>
              {kind === "talkgroups" && !has("id") && !has("object") ? <div class="banner warn">No column is read as Talkgroup/Radio ID. Choose one under Columns.</div> : null}
              {kind === "channels" && !has("frequency_mhz") && !has("object") ? <div class="banner warn">No column is read as Frequency. Choose one under Columns.</div> : null}
              {count("delete") ? (
                <div class="banner warn" role="note">
                  This deletes {plural(count("delete"), noun)}. Undo brings {count("delete") === 1 ? "it" : "them"} back.
                </div>
              ) : null}
              <div class="table-wrap">
                <table class="data">
                  <thead>
                    <tr>
                      <th scope="col">Line</th>
                      <th scope="col">Result</th>
                      <th scope="col">#</th>
                      <th scope="col">{kind === "channels" ? "MHz" : "ID"}</th>
                      <th scope="col">Name</th>
                      {kind === "channels" ? <th scope="col">Mode and tone</th> : null}
                      <th scope="col">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ok.rows.slice(0, SHOWN).map((r) => {
                      const [a, b, c] = what(r);
                      return (
                        <tr key={r.line}>
                          <td class="num">{r.line}</td>
                          <td>
                            <Pill kind={ACTION[r.action].kind}>{ok.unchanged.includes(r.object ?? -1) && r.action === "change" ? "Same" : ACTION[r.action].label}</Pill>
                          </td>
                          <td class="num">{r.object ?? ""}</td>
                          <td class="mono">{a}</td>
                          <td>{b}</td>
                          {kind === "channels" ? <td class="small">{c}</td> : null}
                          <td class="small">{note(r)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {ok.rows.length > SHOWN ? <p class="muted small">…and {ok.rows.length - SHOWN} more rows.</p> : null}
            </>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
