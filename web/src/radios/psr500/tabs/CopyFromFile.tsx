// SPDX-License-Identifier: GPL-3.0-or-later
import { MODES, ScannerImage, SERVICE_TYPES, SWEEPER_TYPES, SYSTEM_TYPES, imageFromFileBytes, isGr5, readGr5, transferObjects, transferSlots, validateImage } from "@openpsr/core/psr500";
import { useMemo, useState } from "preact/hooks";
import { change, useImage } from "../../../shell/lib/useStore";
import { Button, DataTable, Modal, Segmented, Select, toast } from "../../../shell/ui/kit";
import { formatMHz, talkgroupIdText } from "../lib/format";

export type CopySection = "channels" | "systems" | "talkgroups" | "searches";

/** What was chosen in a source file and how it shows in a table. */
interface Source {
  name: string;
  bytes: Uint8Array;
  channels: Array<{ n: number; tag: string; hz: number; mode: string }>;
  systems: Array<{ head: number; tag: string; type: number; talkgroups: number }>;
  /** limit searches, service searches and sweepers, by their first object */
  searches: Array<{ head: number; tag: string; sweeper: boolean; what: string }>;
  /** set for an ARC500 .gr5 file: the lines that could not be read */
  gr5: { skipped: string[] } | null;
}

function readSource(name: string, raw: Uint8Array): Source {
  const gr5 = isGr5(raw) ? readGr5(raw) : null;
  const bytes = gr5 ? gr5.image : imageFromFileBytes(raw);
  const problems = validateImage(bytes);
  if (problems.length) throw new Error(problems.join("; "));
  const img = new ScannerImage(bytes);
  const systems = img.trunkSystems().map((head) => ({ head, sys: img.getTrunkSystem(head) }));
  const owned = new Map<number, number>();
  for (const n of img.talkgroups()) owned.set(img.getTalkgroup(n).systemIndex, (owned.get(img.getTalkgroup(n).systemIndex) ?? 0) + 1);
  return {
    name,
    bytes,
    channels: img.conventionalObjects().map(([n, c]) => ({ n, tag: c.tag.trimEnd(), hz: c.frequencyHz, mode: MODES[c.mode] ?? `#${c.mode}` })),
    systems: systems.map(({ head, sys }) => ({ head, tag: sys.tag.trimEnd(), type: sys.systemType, talkgroups: owned.get(head) ?? 0 })),
    searches: [
      ...img.searchObjects().map((head) => {
        const o = img.getSearchObject(head);
        const what = o.type === "limit" ? `Limit, ${formatMHz(o.lowHz)} to ${formatMHz(o.highHz)} MHz` : `Service, ${SERVICE_TYPES[o.serviceType] ?? `#${o.serviceType}`}`;
        return { head, tag: o.tag.trimEnd(), sweeper: false, what };
      }),
      ...img.sweepers().map((head) => {
        const o = img.getSweeper(head);
        return { head, tag: o.tag.trimEnd(), sweeper: true, what: `Sweeper, ${SWEEPER_TYPES[o.sweeperType] ?? `#${o.sweeperType}`}` };
      }),
    ],
    gr5: gr5 ? { skipped: gr5.skipped } : null,
  };
}

const toggle = (set: ReadonlySet<number>, keys: readonly number[], on: boolean): ReadonlySet<number> => {
  const next = new Set(set);
  for (const k of keys) on ? next.add(k) : next.delete(k);
  return next;
};

/** What a .gr5 file does not give, said as soon as one is chosen (docs/radios/psr500/gr5.md). */
export const GR5_NOTICE =
  "This is an ARC500 file. Only its channels, trunking systems, talkgroups, searches and sweepers are read; your settings stay as they are. ARC500 does not save everything, so check what you copy: some frequencies are rounded down, delay off can be saved as on, and some search band choices are lost.";

/** A "Copy from file" button for a tab that has nothing else to do with the copy. */
export function CopyFromFileButton(props: { initial: CopySection }) {
  const img = useImage();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button small onClick={() => setOpen(true)} title="Copy searches and sweepers from another file into this image">
        Copy from file…
      </Button>
      {open ? (
        <CopyFromFile
          bytes={img.toBytes()}
          initial={props.initial}
          onClose={() => setOpen(false)}
          onImport={(image, summary) => {
            const err = change("Copy from another file", (i) => i.data.set(image));
            if (!err) toast(`Copied ${summary} from the other file. Undo takes it all back.`);
            return err;
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Copies channels, trunking systems (with their talkgroups), talkgroups, searches and sweepers from another image
 * file or an ARC500 .gr5 file into the current image. Records are copied as they are, hit counts start at 0, and
 * nothing is added unless it all fits.
 */
export function CopyFromFile(props: {
  /** the current image bytes */
  bytes: Uint8Array;
  initial: CopySection;
  onClose: () => void;
  onImport: (image: Uint8Array, summary: string) => string | null;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<CopySection>(props.initial);
  const [channels, setChannels] = useState<ReadonlySet<number>>(new Set());
  const [systems, setSystems] = useState<ReadonlySet<number>>(new Set());
  const [fromSystem, setFromSystem] = useState<number | null>(null);
  const [talkgroups, setTalkgroups] = useState<ReadonlySet<number>>(new Set());
  const [finds, setFinds] = useState<ReadonlySet<number>>(new Set());
  const [into, setInto] = useState<number | null>(null);

  const dest = useMemo(() => {
    const img = new ScannerImage(props.bytes);
    return { systems: img.trunkSystems().map((head) => ({ head, tag: img.getTrunkSystem(head).tag.trimEnd() || `System ${head}` })), free: img.freeObjectIndexes().length };
  }, [props.bytes]);
  const target = into ?? dest.systems[0]?.head ?? null;

  const sourceImg = useMemo(() => (source ? new ScannerImage(source.bytes) : null), [source]);
  const tgRows = useMemo(() => {
    if (!sourceImg || fromSystem === null) return [];
    const type = sourceImg.getTrunkSystem(fromSystem).systemType;
    return sourceImg
      .talkgroups()
      .map((n) => ({ n, t: sourceImg.getTalkgroup(n) }))
      .filter((x) => x.t.systemIndex === fromSystem)
      .map((x) => ({ n: x.n, tag: x.t.tag.trimEnd(), id: talkgroupIdText(type, x.t.talkgroupId, x.t.wildcard), sort: x.t.wildcard ? -1 : x.t.talkgroupId }));
  }, [sourceImg, fromSystem]);

  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      const s = readSource(file.name, new Uint8Array(await file.arrayBuffer()));
      setError(null);
      setSource(s);
      setChannels(new Set());
      setSystems(new Set());
      setTalkgroups(new Set());
      setFinds(new Set());
      setFromSystem(s.systems[0]?.head ?? null);
    } catch (e) {
      setSource(null);
      setError(`${file.name} cannot be used: ${(e as Error).message}`);
    }
  };

  const spec = useMemo(
    () => ({
      channels: [...channels].sort((a, b) => a - b),
      systems: [...systems].sort((a, b) => a - b),
      talkgroups: talkgroups.size && target !== null ? [{ indices: [...talkgroups].sort((a, b) => a - b), into: target }] : [],
      searches: (source?.searches ?? []).filter((x) => !x.sweeper && finds.has(x.head)).map((x) => x.head),
      sweepers: (source?.searches ?? []).filter((x) => x.sweeper && finds.has(x.head)).map((x) => x.head),
    }),
    [channels, systems, talkgroups, target, source, finds],
  );
  const made = useMemo(() => {
    if (!source || (!spec.channels.length && !spec.systems.length && !spec.talkgroups.length && !spec.searches.length && !spec.sweepers.length)) return null;
    try {
      return { ...transferObjects(props.bytes, source.bytes, spec), slots: transferSlots(source.bytes, spec), error: null as string | null };
    } catch (e) {
      return { image: null, slots: 0, error: (e as Error).message };
    }
  }, [source, spec, props.bytes]);

  const copiedTalkgroups = made?.image ? made.systems.reduce((n, s) => n + s.talkgroups.length, 0) + made.talkgroups.length : 0;
  const summary = made?.image
    ? [
        spec.channels.length ? `${spec.channels.length} channel${spec.channels.length === 1 ? "" : "s"}` : "",
        spec.systems.length ? `${spec.systems.length} system${spec.systems.length === 1 ? "" : "s"}` : "",
        copiedTalkgroups ? `${copiedTalkgroups} talkgroup${copiedTalkgroups === 1 ? "" : "s"}` : "",
        spec.searches.length ? `${spec.searches.length} search${spec.searches.length === 1 ? "" : "es"}` : "",
        spec.sweepers.length ? `${spec.sweepers.length} sweeper${spec.sweepers.length === 1 ? "" : "s"}` : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "";

  const run = () => {
    if (!made?.image) return;
    const err = props.onImport(made.image, summary);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title="Copy from another file"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!made?.image} onClick={run}>
            Copy
          </Button>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        Choose another file (a saved image, a PSREdit500 .bin or an ARC500 .gr5), tick what to copy, and it is added to the image that is open. Records are copied as they are, hit counts start at 0, and nothing in the file you
        choose is changed. A system comes with its talkgroups, and the new objects take free slots.
      </p>
      <label class="field">
        <span class="label">File to copy from</span>
        <input class="input" type="file" accept=".bin,.img,.gr5,application/octet-stream" onChange={(e) => load(e.currentTarget.files?.[0])} />
      </label>
      {source?.gr5 ? (
        <div class="banner warn" role="note">
          <p>{GR5_NOTICE}</p>
          {source.gr5.skipped.length ? (
            <details>
              <summary>
                {source.gr5.skipped.length} line{source.gr5.skipped.length === 1 ? "" : "s"} of the file could not be read and {source.gr5.skipped.length === 1 ? "is" : "are"} left out
              </summary>
              <ul>
                {source.gr5.skipped.slice(0, 40).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {source ? (
        <>
          <Segmented<CopySection>
            label="What to copy"
            value={section}
            options={[
              { value: "channels", label: `Channels (${channels.size}/${source.channels.length})` },
              { value: "systems", label: `Systems (${systems.size}/${source.systems.length})` },
              { value: "talkgroups", label: `Talkgroups (${talkgroups.size})` },
              { value: "searches", label: `Searches (${finds.size}/${source.searches.length})` },
            ]}
            onChange={setSection}
          />
          {section === "channels" ? (
            <DataTable
              rows={source.channels}
              rowKey={(r) => r.n}
              empty="That file has no conventional channels."
              filterPlaceholder="Filter channels…"
              checked={channels}
              onCheck={(rows, on) => setChannels((c) => toggle(c, rows.map((r) => r.n), on))}
              columns={[
                { id: "n", header: "#", num: true, cell: (r) => r.n, sort: (r) => r.n, text: (r) => String(r.n) },
                { id: "tag", header: "Name", cell: (r) => r.tag || <span class="muted">(no name)</span>, text: (r) => r.tag },
                { id: "f", header: "MHz", num: true, cell: (r) => formatMHz(r.hz), sort: (r) => r.hz },
                { id: "m", header: "Mode", cell: (r) => r.mode },
              ]}
            />
          ) : null}
          {section === "systems" ? (
            <DataTable
              rows={source.systems}
              rowKey={(r) => r.head}
              empty="That file has no trunking systems."
              filterPlaceholder="Filter systems…"
              checked={systems}
              onCheck={(rows, on) => setSystems((c) => toggle(c, rows.map((r) => r.head), on))}
              columns={[
                { id: "tag", header: "Name", cell: (r) => r.tag || <span class="muted">(no name)</span>, text: (r) => r.tag },
                { id: "type", header: "Type", cell: (r) => SYSTEM_TYPES[r.type] ?? `#${r.type}` },
                { id: "tg", header: "Talkgroups", num: true, cell: (r) => r.talkgroups, sort: (r) => r.talkgroups },
              ]}
            />
          ) : null}
          {section === "searches" ? (
            <DataTable
              rows={source.searches}
              rowKey={(r) => r.head}
              empty="That file has no searches or sweepers."
              filterPlaceholder="Filter searches…"
              checked={finds}
              onCheck={(rows, on) => setFinds((c) => toggle(c, rows.map((r) => r.head), on))}
              columns={[
                { id: "tag", header: "Name", cell: (r) => r.tag || <span class="muted">(no name)</span>, text: (r) => r.tag },
                { id: "what", header: "Kind", cell: (r) => r.what, text: (r) => r.what },
              ]}
            />
          ) : null}
          {section === "talkgroups" ? (
            source.systems.length ? (
              <>
                <div class="toolbar">
                  <Select
                    label="Talkgroups of system"
                    value={fromSystem ?? source.systems[0]!.head}
                    options={source.systems.map((s) => ({ value: s.head, label: s.tag || `System ${s.head}` }))}
                    onChange={(v) => (setFromSystem(Number(v)), setTalkgroups(new Set()), null)}
                  />
                  <Select
                    label="Put them into this system here"
                    value={target ?? -1}
                    disabled={!dest.systems.length}
                    options={dest.systems.length ? dest.systems.map((s) => ({ value: s.head, label: s.tag })) : [{ value: -1, label: "(this image has no system yet)" }]}
                    onChange={(v) => (setInto(Number(v)), null)}
                  />
                </div>
                <DataTable
                  rows={tgRows}
                  rowKey={(r) => r.n}
                  empty="That system has no talkgroups."
                  filterPlaceholder="Filter talkgroups…"
                  checked={talkgroups}
                  onCheck={(rows, on) => setTalkgroups((c) => toggle(c, rows.map((r) => r.n), on))}
                  columns={[
                    { id: "id", header: "ID", cell: (r) => r.id, sort: (r) => r.sort, text: (r) => r.id },
                    { id: "tag", header: "Name", cell: (r) => r.tag || <span class="muted">(no name)</span>, text: (r) => r.tag },
                  ]}
                />
                {!dest.systems.length ? <div class="banner warn" role="note">Talkgroups need a system to go into. Copy a whole system, or add one, first.</div> : null}
              </>
            ) : (
              <p class="muted">That file has no trunking systems, so it has no talkgroups.</p>
            )
          ) : null}
          {made?.error ? <div class="banner error" role="alert">{made.error}</div> : null}
          <p aria-live="polite">
            {made?.image ? `Will copy ${summary}, using ${made.slots} of the ${dest.free} free object slots.` : `Nothing is ticked yet. This image has ${dest.free} free object slots.`}
          </p>
        </>
      ) : null}
    </Modal>
  );
}
