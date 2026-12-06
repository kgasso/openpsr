// SPDX-License-Identifier: GPL-3.0-or-later
import { TALKGROUP_CSV_FIELDS, type FieldKey, buildTalkgroupRows, guessMapping, hasModeColumn, initialMapping, importedTalkgroups, keepsRrTalkgroup, planTalkgroupImport } from "@openpsr/core/psr500";
import type { Talkgroup } from "@openpsr/core/psr500";
import { useMemo, useState } from "preact/hooks";
import { parseCsv } from "@openpsr/core";
import { Button, Check, Modal, Select } from "../../../shell/ui/kit";

const IGNORE = "";
const choices = [{ value: IGNORE, label: "(ignore)" }, ...TALKGROUP_CSV_FIELDS.map((f) => ({ value: f.key as string, label: f.header }))];

/** Reads a CSV file, lets the user check or change which column is which field, and adds the rows as talkgroups. */
export function TalkgroupImport(props: {
  systemName: string;
  systemType: number;
  /** A new talkgroup with the default settings for this system; every row starts from it */
  base: Talkgroup;
  /** Talkgroups already in the system, for skipping repeats */
  existing: readonly Talkgroup[];
  onClose: () => void;
  onImport: (tgs: Talkgroup[]) => string | null;
}) {
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<string[][] | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<(FieldKey | null)[]>([]);
  const [skipRepeats, setSkipRepeats] = useState(true);
  const [skipEncrypted, setSkipEncrypted] = useState(true);
  const [skipTdma, setSkipTdma] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pasted, setPasted] = useState("");

  const take = (text: string, name: string) => {
    setError(null);
    const parsed = parseCsv(text);
    if (parsed.length === 0) return setError("There are no rows in that.");
    const start = initialMapping(parsed);
    setFileName(name);
    setRows(parsed);
    setHasHeader(start.header);
    setMapping(start.mapping);
  };
  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      take(await file.text(), file.name);
    } catch (e) {
      setError(`Could not read that file: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const ctx = { systemType: props.systemType };
  const data = rows ? (hasHeader ? rows.slice(1) : rows) : [];
  const built = useMemo(() => buildTalkgroupRows(data, mapping, ctx, hasHeader ? 2 : 1), [rows, hasHeader, mapping, props.systemType]);
  const idMapped = mapping.includes("id");

  // RadioReference talkgroup files have a Mode column: D digital, A analog, T TDMA, and E for encrypted
  const modeFilter = hasHeader && !!rows?.[0] && hasModeColumn(rows[0]);
  const exclude = modeFilter ? data.map((r) => !keepsRrTalkgroup(rows![0]!, r, { skipEncrypted, skipTdma })) : [];
  const plan = planTalkgroupImport(built, props.existing, skipRepeats, exclude);
  const count = (k: string) => plan.filter((p) => p === k).length;
  const problems = built.filter((r) => r.errors.length);

  const setColumn = (c: number, value: string) =>
    setMapping((m) => m.map((x, i) => (i === c ? ((value || null) as FieldKey | null) : value && x === value ? null : x)));

  const run = () => {
    const tgs = importedTalkgroups(props.base, built, plan);
    if (tgs.length === 0) return setError("There is nothing to add.");
    const err = props.onImport(tgs);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title={`Import talkgroups into ${props.systemName}`}
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!rows || !idMapped || count("add") === 0} onClick={run}>
            {rows ? `Add ${count("add")} talkgroup${count("add") === 1 ? "" : "s"}` : "Add"}
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        Choose a CSV file, check which column is which field, and the rows are added as new talkgroups; existing ones are not changed. Plain IDs are decimal; an EDACS (AA-FFS) or LTR (A-HH-UUU) ID is read in that system's format, and Wildcard makes a wildcard.
      </p>
      <label class="field">
        <span class="label">CSV file</span>
        <input class="input" type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => load(e.currentTarget.files?.[0])} />
      </label>
      <label class="field">
        <span class="label">Or paste rows here (from a spreadsheet, or PSREdit500's Copy)</span>
        <textarea class="input mono" rows={3} value={pasted} onInput={(e) => setPasted(e.currentTarget.value)} />
      </label>
      <div class="toolbar">
        <Button small disabled={!pasted.trim()} onClick={() => take(pasted, "Pasted text")}>
          Read pasted rows
        </Button>
      </div>
      {rows ? (
        <>
          <div class="toolbar">
            <Check label="First row is a header" checked={hasHeader} onChange={(v) => (setHasHeader(v), setMapping(v ? guessMapping(rows[0]!) : mapping), null)} />
            <Check label="Skip talkgroups whose ID is already in this system" checked={skipRepeats} onChange={(v) => (setSkipRepeats(v), null)} />
          </div>
          {modeFilter ? (
            <div class="toolbar">
              <Check label="Leave out encrypted talkgroups" hint="Rows whose Mode contains E." checked={skipEncrypted} onChange={(v) => (setSkipEncrypted(v), null)} />
              <Check label="Leave out TDMA talkgroups" hint="Rows whose Mode starts with T." checked={skipTdma} onChange={(v) => (setSkipTdma(v), null)} />
            </div>
          ) : null}
          {!idMapped ? <div class="banner warn">No column is set to Talkgroup/Radio ID. Choose one to continue.</div> : null}
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr>
                  {rows[0]!.map((_, c) => (
                    <th key={c} scope="col">
                      <Select label={`Column ${c + 1}`} value={mapping[c] ?? IGNORE} options={choices} onChange={(v) => (setColumn(c, v), null)} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 7).map((r, i) => (
                  <tr key={i} class={hasHeader && i === 0 ? "muted" : ""}>
                    {rows[0]!.map((_, c) => (
                      <td key={c} class="mono">
                        {r[c] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            {fileName}: {data.length} row{data.length === 1 ? "" : "s"}. {count("add")} will be added
            {count("repeat") ? `, ${count("repeat")} skipped (ID already there or repeated)` : ""}
            {count("filtered") ? `, ${count("filtered")} left out by the mode filters` : ""}
            {count("bad") ? `, ${count("bad")} ${count("bad") === 1 ? "has a problem and is" : "have problems and are"} left out` : ""}
            {count("empty") ? `, ${count("empty")} are empty` : ""}.
          </p>
          {problems.length ? (
            <ul class="small">
              {problems.slice(0, 8).map((r) => (
                <li key={r.line}>
                  Line {r.line}: {r.errors.join("; ")}
                </li>
              ))}
              {problems.length > 8 ? <li>…and {problems.length - 8} more.</li> : null}
            </ul>
          ) : null}
          {built.some((r) => r.warnings.length) ? <p class="muted small">Some names were longer than 16 characters and are shortened.</p> : null}
        </>
      ) : null}
    </Modal>
  );
}
