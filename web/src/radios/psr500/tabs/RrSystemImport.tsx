// SPDX-License-Identifier: GPL-3.0-or-later
import { LCN_COUNT, SYSTEM_TYPES, combinedSystemName, hasControlMarks, hasModeColumn, makeRrSystem, makeRrSystems, modeCounts, readRrSites, siteSystemNames, startSettings, systemFrequencies, usableFrequencies, usesLcnPositions } from "@openpsr/core/psr500";
import { parseCsv } from "@openpsr/core";
import { useMemo, useState } from "preact/hooks";
import { Button, Check, Modal, Select, TextInput } from "../../../shell/ui/kit";
import { formatMHz } from "../lib/format";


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
 * Makes trunking systems from the files RadioReference.com offers for a system: the sites file gives the
 * frequencies, an optional talkgroups file gives the talkgroups. The sites become one combined system or
 * one system each (a system holds 32 frequencies, so a big multi-site system needs one each). Nothing is
 * added until Add is pressed.
 */
export function RrSystemImport(props: {
  bytes: Uint8Array;
  listNames: readonly string[];
  /** the sites file already chosen (in Import CSV) */
  sites?: { text: string; name: string } | null;
  onClose: () => void;
  /** the finished image, the first new system's head object and a summary; returns an error message or null */
  onImport: (image: Uint8Array, head: number, summary: string) => string | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [sitesSource, setSitesSource] = useState<{ text: string; name: string } | null>(props.sites ?? null);
  const [tgSource, setTgSource] = useState<{ text: string; name: string } | null>(null);
  const [unchecked, setUnchecked] = useState<ReadonlySet<number>>(new Set());
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [typeEdit, setTypeEdit] = useState<number | null>(null);
  const [perSiteEdit, setPerSiteEdit] = useState<boolean | null>(null);
  const [talkgroupsToEdit, setTalkgroupsToEdit] = useState<"all" | "first" | null>(null);
  const [list, setList] = useState(0);
  const [skipEncrypted, setSkipEncrypted] = useState(true);
  const [skipTdma, setSkipTdma] = useState(true);

  const sites = useMemo(() => (sitesSource ? readRrSites(sitesSource.text) : null), [sitesSource]);
  const suggestedType = sites?.sites.some((s) => s.nac !== "" && !/^0*$/.test(s.nac)) ? 3 : 0;
  const type = typeEdit ?? suggestedType;
  const ticked = useMemo(() => (sites?.sites ?? []).filter((s) => !unchecked.has(s.line)), [sites, unchecked]);
  // More than a system holds, or EDACS and LTR (numbered by position) with several sites: one system each
  const unique = useMemo(() => new Set(ticked.flatMap((s) => s.frequencies.map((f) => f.hz).filter((hz) => hz > 0))).size, [ticked]);
  const autoPerSite = ticked.length > 1 && (unique > LCN_COUNT || usesLcnPositions(type));
  const perSite = perSiteEdit ?? autoPerSite;
  const chosen = useMemo(() => (!perSite && usesLcnPositions(type) ? ticked.slice(0, 1) : ticked), [ticked, perSite, type]);
  const suggestedName = combinedSystemName(chosen);
  const name = nameEdit ?? suggestedName;
  const freqs = useMemo(() => systemFrequencies(chosen), [chosen]);
  const found = usesLcnPositions(type) && !perSite ? (chosen[0] ? usableFrequencies(chosen[0]) : 0) : freqs.frequenciesHz.filter((v) => v > 0).length;

  const takeTalkgroups = (text: string, fileName: string) => {
    try {
      parseCsv(text);
    } catch (e) {
      return setError(`${fileName}: ${(e as Error).message}`);
    }
    setError(null);
    setTgSource({ text, name: fileName });
  };
  const talkgroupRows = useMemo(() => (tgSource ? parseCsv(tgSource.text) : null), [tgSource]);
  const modeFilter = !!talkgroupRows?.[0] && hasModeColumn(talkgroupRows[0]);
  const tgModes = useMemo(() => (talkgroupRows ? modeCounts(talkgroupRows, startSettings("talkgroups", talkgroupRows)) : null), [talkgroupRows]);
  const allTdma = !!tgModes && tgModes.total > 0 && tgModes.tdma === tgModes.total;

  // Make the whole result on a copy, so that what is shown is exactly what Add will do. With several
  // systems the talkgroups go in every one when that fits, else in the first only (unless chosen).
  const build = (talkgroupsTo: "all" | "first") => {
    if (!sites || sites.problems.length || !chosen.length || chosen.every((c) => usableFrequencies(c) === 0)) return null;
    const filter = { skipEncrypted, skipTdma };
    try {
      if (perSite) {
        const m = makeRrSystems(props.bytes, { type, sites: chosen, talkgroups: tgSource?.text, filter, scanList: list, talkgroupsTo });
        return { image: m.image, head: m.heads[0]!, systems: m.heads.length, added: m.added, filtered: m.filtered, left: m.repeated, problems: m.problems, noId: m.noId, error: null as string | null };
      }
      const m = makeRrSystem(props.bytes, { name, type, sites: chosen, talkgroups: tgSource?.text, filter, scanList: list });
      return { image: m.image, head: m.head, systems: 1, added: m.added, filtered: m.filtered, left: m.repeated, problems: m.problems, noId: m.noId, error: null as string | null };
    } catch (e) {
      return { image: null, head: -1, systems: 0, added: 0, filtered: 0, left: 0, problems: 0, noId: false, error: (e as Error).message };
    }
  };
  const { made, talkgroupsTo } = useMemo(() => {
    const all = talkgroupsToEdit !== "first" ? build("all") : null;
    if (talkgroupsToEdit === "all" || (all && !all.error)) return { made: all, talkgroupsTo: "all" as const };
    return { made: build("first"), talkgroupsTo: "first" as const };
  }, [sites, chosen, props.bytes, name, type, tgSource, skipEncrypted, skipTdma, list, perSite, talkgroupsToEdit]);

  const listOptions = [{ value: 0, label: "None" }, ...Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: `${i + 1}: ${props.listNames[i] || `List ${i + 1}`}` }))];
  const typeOptions = SYSTEM_TYPES.map((label, value) => ({ value, label }));
  const ready = !!made?.image && (perSite || name.trim() !== "");

  const run = () => {
    if (!made?.image) return;
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const summary = perSite
      ? `${plural(made.systems, "system")}, one for each site${made.added ? ` and ${plural(made.added, "talkgroup")}` : ""}`
      : `system "${name}" with ${found} frequenc${found === 1 ? "y" : "ies"}${made.added ? ` and ${plural(made.added, "talkgroup")}` : ""}`;
    const err = props.onImport(made.image, made.head, summary);
    if (err) return setError(err);
    props.onClose();
  };

  const tick = (all: boolean) => setUnchecked(all ? new Set() : new Set((sites?.sites ?? []).map((x) => x.line)));

  return (
    <Modal
      title="New system from RadioReference files"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={run}>
            {perSite && made?.systems ? `Add ${made.systems} systems` : "Add system"}
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        Choose the system's sites file from RadioReference first; it gives the frequencies. Then add the same system's talkgroups file, which gives its talkgroups (or an OpenPSR export, or any table with a talkgroup ID column). One import makes the whole system, and nothing existing is changed. Frequency lists go in on the Conventional tab.
      </p>
      {sitesSource ? <p class="small">Sites file: {sitesSource.name}</p> : null}
      <CsvSource label={sitesSource ? "Another sites file (CSV)" : "Sites file (CSV)"} onText={(text, nameOf) => (setError(null), setSitesSource({ text, name: nameOf }), setUnchecked(new Set()), setNameEdit(null), setTypeEdit(null), setPerSiteEdit(null), setTalkgroupsToEdit(null))} onError={setError} />
      {sites?.problems.length ? (
        <div class="banner error" role="alert">
          {sitesSource!.name}: {sites.problems.join(" ")}
        </div>
      ) : null}
      {sites && !sites.problems.length ? (
        <>
          <div class="toolbar">
            <Button small onClick={() => tick(true)}>Tick all sites</Button>
            <Button small onClick={() => tick(false)}>Untick all</Button>
            <span class="muted small">{ticked.length} of {sites.sites.length} sites ticked</span>
          </div>
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr>
                  <th scope="col">Use</th>
                  <th scope="col">Region</th>
                  <th scope="col">Site</th>
                  <th scope="col">Description</th>
                  <th scope="col">County</th>
                  <th scope="col">Frequencies</th>
                </tr>
              </thead>
              <tbody>
                {sites.sites.map((s) => {
                  const on = chosen.includes(s);
                  const used = s.frequencies.filter((f) => f.hz > 0);
                  return (
                    <tr key={s.line}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Use site ${s.siteDec} ${s.description}`}
                          checked={on}
                          onChange={(e) => {
                            const next = new Set(unchecked);
                            if (!perSite && usesLcnPositions(type)) sites.sites.forEach((o) => next.add(o.line));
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
                      <td class="mono">{used.map((f) => formatMHz(f.hz)).slice(0, 3).join(" ")}{used.length > 3 ? ` … (${used.length})` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div class="toolbar">
            <Select label="System type" value={type} options={typeOptions} onChange={(v) => (setTypeEdit(Number(v)), null)} />
            <Select
              label="Make"
              value={perSite ? 1 : 0}
              options={[
                { value: 0, label: "One system from all the ticked sites" },
                { value: 1, label: "One system for each ticked site" },
              ]}
              onChange={(v) => (setPerSiteEdit(Number(v) === 1), null)}
            />
            {perSite ? (
              <Select
                label="Talkgroups go in"
                value={talkgroupsTo === "all" ? 0 : 1}
                options={[
                  { value: 0, label: "Every system" },
                  { value: 1, label: "The first system only" },
                ]}
                onChange={(v) => (setTalkgroupsToEdit(Number(v) === 0 ? "all" : "first"), null)}
              />
            ) : (
              <TextInput label="System name" value={name} maxLength={16} onChange={(v) => (setNameEdit(v), null)} />
            )}
          </div>
          {perSite ? (
            <p class="muted small">
              Each ticked site becomes a system named after it ({siteSystemNames(chosen).slice(0, 2).join(", ")}
              {chosen.length > 2 ? ", …" : ""}). A system holds 32 frequencies and the scanner 1852 objects in all, so long talkgroup lists fit in only a few systems: choose "The first system only" or tick fewer sites if they do not fit.
              {usesLcnPositions(type) ? " EDACS and LTR channels keep the file's order, which is taken as the LCN order." : ""}
            </p>
          ) : (
            <>
              <p class="muted small">
                {usesLcnPositions(type)
                  ? "EDACS and LTR systems number their channels by position, so only one site is used: tick the one you want, or make one system for each site."
                  : "The frequencies of every ticked site go into the one system, control channels first, each once."}{" "}
                {found} of 32 frequency slots filled
                {freqs.dropped && !usesLcnPositions(type) ? `; ${freqs.dropped} more did not fit and are left out` : ""}
                {freqs.repeated && !usesLcnPositions(type) ? `; ${freqs.repeated} repeats dropped` : ""}
                {sites.ignored ? `; ${sites.ignored} the scanner cannot use left blank` : ""}.
              </p>
              {!usesLcnPositions(type) && !hasControlMarks(chosen) ? (
                <div class="banner warn" role="note">
                  This file marks no frequency as a control channel (with a c), so the frequencies go in in the file's order.
                </div>
              ) : null}
              {freqs.dropped && !usesLcnPositions(type) ? (
                <div class="banner warn" role="note">
                  These sites list {unique} frequencies and a system holds 32, so {freqs.dropped} are left out. A system missing its voice frequencies cannot follow calls: choose "One system for each ticked site" to keep them all.
                </div>
              ) : null}
            </>
          )}
          <CsvSource label="This system's talkgroups file (CSV), optional" onText={takeTalkgroups} onError={setError} />
          {allTdma ? (
            <div class="banner warn" role="note">
              All {tgModes!.total} talkgroups in this file are TDMA (P25 Phase 2), which this scanner cannot decode.{" "}
              {skipTdma ? "None will be added; the system is probably Phase 2 only, so it may not be worth adding." : "They will be added, but they will not be heard."}
            </div>
          ) : null}
          {talkgroupRows ? (
            <>
              <Select label="Scan list for the talkgroups" value={list} options={listOptions} onChange={(v) => (setList(Number(v)), null)} />
              {modeFilter ? (
                <div class="toolbar">
                  <Check label="Leave out encrypted talkgroups" hint="Mode contains E." checked={skipEncrypted} onChange={(v) => (setSkipEncrypted(v), null)} />
                  <Check label="Leave out TDMA talkgroups" hint="Mode starts with T: P25 Phase 2, which the scanner cannot decode." checked={skipTdma} onChange={(v) => (setSkipTdma(v), null)} />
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
          {perSite
            ? `Will add ${made.systems} systems (${SYSTEM_TYPES[type]}), one for each site`
            : `Will add system "${name || "(name needed)"}" (${SYSTEM_TYPES[type]}) with ${found} frequenc${found === 1 ? "y" : "ies"}`}
          {tgSource ? ` and ${made.added} talkgroup${made.added === 1 ? "" : "s"}` : ""}
          {made.filtered ? `; ${made.filtered} left out by the filters` : ""}
          {made.left ? `; ${made.left} repeated or empty rows skipped` : ""}
          {made.problems ? `; ${made.problems} rows with problems left out` : ""}.
        </p>
      ) : null}
    </Modal>
  );
}
