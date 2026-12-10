// SPDX-License-Identifier: GPL-3.0-or-later
import { SYSTEM_TYPES, hasModeColumn, makeRrSystem, readRrSites, systemFrequencies } from "@openpsr/core/psr500";
import { parseCsv } from "@openpsr/core";
import { useMemo, useState } from "preact/hooks";
import { Button, Check, Modal, Select, TextInput } from "../../../shell/ui/kit";
import { formatMHz } from "../lib/format";

/** EDACS and LTR number their channels by position, so a system takes one site's list. */
const ONE_SITE_ONLY = (type: number) => type >= 4;

/** A file chooser and a paste box for one CSV; calls `onText` with what was chosen. */
function CsvSource(props: { label: string; onText: (text: string, name: string) => void; onError: (message: string) => void }) {
  const [pasted, setPasted] = useState("");
  return (
    <>
      <label class="field">
        <span class="label">{props.label}</span>
        <input
          class="input"
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            try {
              props.onText(await file.text(), file.name);
            } catch (err) {
              props.onError(`Could not read that file: ${(err as Error).message}`);
            }
          }}
        />
      </label>
      <label class="field">
        <span class="label">Or paste it here, with the header row</span>
        <textarea class="input mono" rows={2} value={pasted} onInput={(e) => setPasted(e.currentTarget.value)} />
      </label>
      <div class="toolbar">
        <Button small disabled={!pasted.trim()} onClick={() => props.onText(pasted, "Pasted text")}>
          Read pasted text
        </Button>
      </div>
    </>
  );
}

/**
 * Makes a trunking system from the files RadioReference.com offers for a system: the sites file gives its
 * frequencies, an optional talkgroups file gives its talkgroups. Nothing is added until Add is pressed.
 */
export function RrSystemImport(props: {
  bytes: Uint8Array;
  listNames: readonly string[];
  /** the sites file already chosen (in Import CSV) */
  sites?: { text: string; name: string } | null;
  onClose: () => void;
  /** the finished image, the new system's head object and a summary; returns an error message or null */
  onImport: (image: Uint8Array, head: number, summary: string) => string | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [sitesSource, setSitesSource] = useState<{ text: string; name: string } | null>(props.sites ?? null);
  const [tgSource, setTgSource] = useState<{ text: string; name: string } | null>(null);
  const [unchecked, setUnchecked] = useState<ReadonlySet<number>>(new Set());
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [typeEdit, setTypeEdit] = useState<number | null>(null);
  const [list, setList] = useState(0);
  const [skipEncrypted, setSkipEncrypted] = useState(true);
  const [skipTdma, setSkipTdma] = useState(false);

  const sites = useMemo(() => (sitesSource ? readRrSites(sitesSource.text) : null), [sitesSource]);
  const suggestedType = sites?.sites.some((s) => s.nac !== "" && !/^0*$/.test(s.nac)) ? 3 : 0;
  const type = typeEdit ?? suggestedType;
  const chosen = useMemo(() => {
    const on = (sites?.sites ?? []).filter((s) => !unchecked.has(s.line));
    return ONE_SITE_ONLY(type) ? on.slice(0, 1) : on;
  }, [sites, unchecked, type]);
  const suggestedName = (chosen[0]?.description || chosen[0]?.county || "").slice(0, 16);
  const name = nameEdit ?? suggestedName;
  const freqs = useMemo(() => systemFrequencies(chosen), [chosen]);
  const found = freqs.frequenciesHz.filter((v) => v > 0).length;

  const talkgroupRows = useMemo(() => (tgSource ? parseCsv(tgSource.text) : null), [tgSource]);
  const modeFilter = !!talkgroupRows?.[0] && hasModeColumn(talkgroupRows[0]);

  // Make the whole result on a copy, so that what is shown is exactly what Add will do.
  const made = useMemo(() => {
    if (!sites || sites.problems.length || !chosen.length || found === 0) return null;
    try {
      const m = makeRrSystem(props.bytes, { name, type, sites: chosen, talkgroups: tgSource?.text, filter: { skipEncrypted, skipTdma }, scanList: list });
      return { ...m, skippedByFilter: m.filtered, left: m.repeated, error: null as string | null };
    } catch (e) {
      return { image: null, head: -1, added: 0, skippedByFilter: 0, left: 0, problems: 0, noId: false, error: (e as Error).message };
    }
  }, [sites, chosen, found, props.bytes, name, type, tgSource, skipEncrypted, skipTdma, list]);

  const listOptions = [{ value: 0, label: "None" }, ...Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: `${i + 1}: ${props.listNames[i] || `List ${i + 1}`}` }))];
  const typeOptions = SYSTEM_TYPES.map((label, value) => ({ value, label }));
  const ready = !!made?.image && name.trim() !== "";

  const run = () => {
    if (!made?.image) return;
    const summary = `system "${name}" with ${found} frequenc${found === 1 ? "y" : "ies"}${made.added ? ` and ${made.added} talkgroup${made.added === 1 ? "" : "s"}` : ""}`;
    const err = props.onImport(made.image, made.head, summary);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title="New system from RadioReference files"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={run}>
            Add system
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        The system's sites file from RadioReference gives its frequencies. A talkgroups file, if you add one, gives its talkgroups: RadioReference's, an OpenPSR export or any table with a talkgroup ID column. This adds one new system; nothing existing is changed.
      </p>
      {sitesSource ? <p class="small">Sites file: {sitesSource.name}</p> : null}
      <CsvSource label={sitesSource ? "Another sites file (CSV)" : "Sites file (CSV)"} onText={(text, nameOf) => (setError(null), setSitesSource({ text, name: nameOf }), setUnchecked(new Set()), setNameEdit(null), setTypeEdit(null))} onError={setError} />
      {sites?.problems.length ? (
        <div class="banner error" role="alert">
          {sitesSource!.name}: {sites.problems.join(" ")}
        </div>
      ) : null}
      {sites && !sites.problems.length ? (
        <>
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr>
                  <th scope="col">Use</th>
                  <th scope="col">RFSS</th>
                  <th scope="col">Site</th>
                  <th scope="col">Description</th>
                  <th scope="col">County</th>
                  <th scope="col">Frequencies</th>
                </tr>
              </thead>
              <tbody>
                {sites.sites.map((s) => {
                  const on = chosen.includes(s);
                  return (
                    <tr key={s.line}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Use site ${s.siteDec} ${s.description}`}
                          checked={on}
                          onChange={(e) => {
                            const next = new Set(unchecked);
                            if (ONE_SITE_ONLY(type)) sites.sites.forEach((o) => next.add(o.line));
                            e.currentTarget.checked ? next.delete(s.line) : next.add(s.line);
                            setUnchecked(next);
                          }}
                        />
                      </td>
                      <td>{s.rfss}</td>
                      <td class="mono">
                        {s.siteDec}
                        {s.siteHex ? ` (${s.siteHex})` : ""}
                      </td>
                      <td>{s.description}</td>
                      <td>{s.county}</td>
                      <td class="mono">{s.frequencies.map((f) => formatMHz(f.hz)).slice(0, 3).join(" ")}{s.frequencies.length > 3 ? ` … (${s.frequencies.length})` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div class="toolbar">
            <TextInput label="System name" value={name} maxLength={16} onChange={(v) => (setNameEdit(v), null)} />
            <Select label="System type" value={type} options={typeOptions} onChange={(v) => (setTypeEdit(Number(v)), null)} />
          </div>
          <p class="muted small">
            {ONE_SITE_ONLY(type)
              ? "EDACS and LTR systems number their channels by position, so only one site is used: tick the one you want."
              : "The frequencies of every ticked site go into the one system, control channels first, each once."}{" "}
            {found} of 32 frequency slots filled
            {freqs.dropped ? `; ${freqs.dropped} more did not fit and are left out` : ""}
            {freqs.repeated ? `; ${freqs.repeated} repeats dropped` : ""}
            {sites.ignored ? `; ${sites.ignored} the scanner cannot use ignored` : ""}.
          </p>
          <CsvSource label="Talkgroups file (CSV), optional" onText={(text, nameOf) => (setError(null), setTgSource({ text, name: nameOf }))} onError={setError} />
          {talkgroupRows ? (
            <>
              <Select label="Scan list for the talkgroups" value={list} options={listOptions} onChange={(v) => (setList(Number(v)), null)} />
              {modeFilter ? (
                <div class="toolbar">
                  <Check label="Leave out encrypted talkgroups" hint="Mode contains E." checked={skipEncrypted} onChange={(v) => (setSkipEncrypted(v), null)} />
                  <Check label="Leave out TDMA talkgroups" hint="Mode starts with T." checked={skipTdma} onChange={(v) => (setSkipTdma(v), null)} />
                </div>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {made?.noId ? <div class="banner warn" role="note">{tgSource!.name} has no column recognized as a talkgroup ID (such as Decimal), so no talkgroups can be read from it. Import it afterward with Import CSV, where its columns can be chosen.</div> : null}
      {made?.error ? (
        <div class="banner error" role="alert">
          This does not fit in the image: {made.error}
        </div>
      ) : null}
      {made?.image ? (
        <p aria-live="polite">
          Will add system "{name || "(name needed)"}" ({SYSTEM_TYPES[type]}) with {found} frequenc{found === 1 ? "y" : "ies"}
          {tgSource ? ` and ${made.added} talkgroup${made.added === 1 ? "" : "s"}` : ""}
          {made.skippedByFilter ? `; ${made.skippedByFilter} left out by the filters` : ""}
          {made.left ? `; ${made.left} repeated or empty rows skipped` : ""}
          {made.problems ? `; ${made.problems} rows with problems left out` : ""}.
        </p>
      ) : null}
    </Modal>
  );
}
