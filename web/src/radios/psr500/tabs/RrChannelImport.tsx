// SPDX-License-Identifier: GPL-3.0-or-later
import { ScannerImage, addRrChannels, defaultConventional, readRrChannels } from "@openpsr/core/psr500";
import { useMemo, useState } from "preact/hooks";
import { Button, Check, Modal, Select } from "../../../shell/ui/kit";
import { formatMHz } from "../lib/format";

/**
 * Adds channels from a conventional frequency file downloaded from RadioReference.com: shows which rows
 * will be added and which are left out and why, then adds them in one step.
 */
export function RrChannelImport(props: {
  /** the current image bytes */
  bytes: Uint8Array;
  /** scan list names, for choosing where the new channels go */
  listNames: readonly string[];
  onClose: () => void;
  onImport: (image: Uint8Array, summary: string) => string | null;
}) {
  const [source, setSource] = useState<{ text: string; name: string } | null>(null);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [includeInputs, setIncludeInputs] = useState(false);
  const [skipExisting, setSkipExisting] = useState(true);
  const [list, setList] = useState(() => defaultConventional().scanLists[0] ?? 0);

  const existing = useMemo(() => new Set(new ScannerImage(props.bytes).conventionalObjects().map(([, c]) => c.frequencyHz)), [props.bytes]);
  const read = useMemo(
    () => (source ? readRrChannels(source.text, { includeInputs, skipExisting, scanLists: list ? [list] : [] }, existing) : null),
    [source, includeInputs, skipExisting, list, existing],
  );
  const made = useMemo(() => {
    if (!read || read.problems.length) return null;
    try {
      return { ...addRrChannels(props.bytes, read.rows), error: null };
    } catch (e) {
      return { image: null, added: [], error: (e as Error).message };
    }
  }, [read, props.bytes]);

  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      setError(null);
      setSource({ text: await file.text(), name: file.name });
    } catch (e) {
      setError(`Could not read that file: ${(e as Error).message}`);
    }
  };

  const rows = read?.rows ?? [];
  const adding = rows.flatMap((r) => r.channels);
  const skipped = rows.filter((r) => r.skipped);
  const warned = rows.filter((r) => r.warnings.length && r.channels.length);
  const listOptions = [{ value: 0, label: "None" }, ...Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: `${i + 1}: ${props.listNames[i] || `List ${i + 1}`}` }))];

  const run = () => {
    if (!made?.image) return;
    const err = props.onImport(made.image, `${adding.length} channel${adding.length === 1 ? "" : "s"} added`);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title="Import channels from RadioReference"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!made?.image || adding.length === 0} onClick={run}>
            {adding.length ? `Add ${adding.length} channel${adding.length === 1 ? "" : "s"}` : "Add"}
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        Choose a conventional frequency file downloaded from RadioReference (columns Frequency, Input, Tone, Mode, Description and Tag). Each usable row becomes a new channel named from its Description; existing channels are not changed. Rows in a mode the scanner cannot receive, such as P25, are left out.
      </p>
      <label class="field">
        <span class="label">CSV file</span>
        <input class="input" type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => load(e.currentTarget.files?.[0])} />
      </label>
      <label class="field">
        <span class="label">Or paste rows here, with the header row</span>
        <textarea class="input mono" rows={3} value={pasted} onInput={(e) => setPasted(e.currentTarget.value)} />
      </label>
      <div class="toolbar">
        <Button small disabled={!pasted.trim()} onClick={() => (setError(null), setSource({ text: pasted, name: "Pasted text" }))}>
          Read pasted rows
        </Button>
      </div>
      <Select label="Scan list for the new channels" value={list} options={listOptions} onChange={(v) => (setList(Number(v)), null)} />
      <div class="toolbar">
        <Check label="Skip frequencies the scanner already has a channel on" checked={skipExisting} onChange={(v) => (setSkipExisting(v), null)} />
        <Check
          label="Also add the repeater input frequency as a channel"
          hint="Imported input channel names end in 'i'."
          checked={includeInputs}
          onChange={(v) => (setIncludeInputs(v), null)}
        />
      </div>
      {read?.problems.length ? (
        <div class="banner error" role="alert">
          {source!.name}: {read.problems.join(" ")}
        </div>
      ) : null}
      {made?.error ? (
        <div class="banner error" role="alert">
          These channels do not fit: {made.error}
        </div>
      ) : null}
      {read && !read.problems.length ? (
        <>
          <p aria-live="polite">
            {source!.name}: {rows.length} row{rows.length === 1 ? "" : "s"}. {adding.length} channel{adding.length === 1 ? "" : "s"} will be added
            {skipped.length ? `, ${skipped.length} row${skipped.length === 1 ? "" : "s"} left out` : ""}.
          </p>
          {adding.length ? (
            <div class="table-wrap">
              <table class="data">
                <thead>
                  <tr>
                    <th scope="col">MHz</th>
                    <th scope="col">Name</th>
                  </tr>
                </thead>
                <tbody>
                  {adding.slice(0, 8).map((c, i) => (
                    <tr key={i}>
                      <td class="mono">{formatMHz(c.frequencyHz)}</td>
                      <td>{c.tag}</td>
                    </tr>
                  ))}
                  {adding.length > 8 ? (
                    <tr>
                      <td colSpan={2} class="muted">
                        and {adding.length - 8} more
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}
          {skipped.length ? (
            <>
              <p class="small">Left out:</p>
              <ul class="small">
                {skipped.slice(0, 8).map((r) => (
                  <li key={r.line}>
                    Line {r.line}: {r.skipped}
                  </li>
                ))}
                {skipped.length > 8 ? <li>…and {skipped.length - 8} more.</li> : null}
              </ul>
            </>
          ) : null}
          {warned.length ? (
            <ul class="small muted">
              {warned.slice(0, 6).map((r) => (
                <li key={r.line}>
                  Line {r.line}: {r.warnings.join("; ")}
                </li>
              ))}
              {warned.length > 6 ? <li>…and {warned.length - 6} more.</li> : null}
            </ul>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
