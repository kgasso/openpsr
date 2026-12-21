// SPDX-License-Identifier: GPL-3.0-or-later
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { KIND_NAMES, listObjects } from "../lib/listing";
import { pad2 } from "../lib/format";
import { applyFix, describeFix } from "../lib/fixes";
import { IDLE_TEXT, ORDER_SCOPES, type OrderLine, WHY_TEXT, idleSystems, orderCounts, orderFor, switchOnList, unlockObject, unlockSystem } from "../lib/scanOrder";
import { change, useImage } from "../../../shell/lib/useStore";
import { Button, Check, DataTable, Pill, Select, toast } from "../../../shell/ui/kit";

const scopeName = (scope: string, names: readonly string[]): string => (scope === "fav" ? "Favorites" : scope === "sky" ? "Skywarn" : scope === "none" ? "On no list" : `${pad2(Number(scope))} – ${(names[Number(scope) - 1] ?? "").replace(/[\0-\x1f]/g, "").trim() || `List ${scope}`}`);

/** What the scanner goes through on each scan list, in order, and why it skips the rest. */
export function ScanOrder(props: { viewSwitch: ComponentChildren; scope: string; setScope: (s: string) => void; focusSystems: number }) {
  const img = useImage();
  const g = img.getGeneral();
  const rows = useMemo(() => listObjects(img), [img]);
  const order = useMemo(() => orderFor(img, rows, props.scope), [img, rows, props.scope]);
  const counts = useMemo(() => orderCounts(img, rows), [img, rows]);
  const idle = useMemo(() => idleSystems(img), [img]);
  const [only, setOnly] = useState(false);
  const systems = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.focusSystems > 0) systems.current?.scrollIntoView?.({ block: "start" });
  }, [props.focusSystems]);

  const listNumber = /^\d+$/.test(props.scope) ? Number(props.scope) : null;
  const lines = only ? order.lines.filter((l) => l.why) : order.lines;

  const run = (label: string, fn: Parameters<typeof change>[1]) => {
    const err = change(label, fn);
    if (err) toast(err, "error");
    else toast(label);
  };
  const nameOf = (l: OrderLine) => l.row.tag || `object ${l.row.index}`;

  const options = ORDER_SCOPES.map((s) => {
    const c = counts[s]!;
    const total = c.scanned + c.skipped;
    return { value: s, label: `${scopeName(s, g.scanListNames)} (${total === 0 ? "empty" : `${c.scanned} scanned${c.skipped ? `, ${c.skipped} skipped` : ""}`})` };
  });

  return (
    <>
      <header>
        <div class="grow">
          <h2>Scanlist mapping</h2>
          <p>What the scanner goes through on each scan list, in order, and why it skips the rest. The order is the objects' order in memory, the one the table's Object column shows.</p>
        </div>
      </header>

      <div class="toolbar">
        {props.viewSwitch}
        <Select label="List" value={props.scope} options={options} onChange={(v) => (props.setScope(v), null)} />
        <Check label="Show skipped only" checked={only} onChange={(v) => (setOnly(v), null)} />
        <span class="grow" />
        <Pill>Scanned {order.scanned}</Pill>
        <Pill kind={order.skipped ? "warn" : undefined}>Skipped {order.skipped}</Pill>
      </div>

      {order.listOff && listNumber ? (
        <div class="banner warn" role="status">
          <div class="body">{scopeName(props.scope, g.scanListNames)} is switched off, so none of its objects are scanned.</div>
          <Button small onClick={() => run(`Switch on scan list ${listNumber}`, (i) => switchOnList(i, listNumber))}>
            Switch on
          </Button>
        </div>
      ) : null}

      <DataTable<OrderLine>
        rows={lines}
        rowKey={(l) => l.row.index}
        filterPlaceholder="Filter these rows…"
        empty={only ? "Nothing is skipped on this list." : props.scope === "none" ? "Every object is on a list." : "Nothing on this list."}
        columns={[
          { id: "pos", header: "Order", num: true, cell: (l) => (l.position === null ? <span class="muted">—</span> : l.position), text: (l) => String(l.position ?? ""), sort: (l) => l.position ?? Number.MAX_SAFE_INTEGER },
          { id: "kind", header: "Type", cell: (l) => KIND_NAMES[l.row.kind] },
          { id: "value", header: "Frequency / ID", cell: (l) => l.row.value || <span class="muted">—</span>, text: (l) => l.row.value, sort: (l) => l.row.sortValue },
          { id: "tag", header: "Name", cell: (l) => l.row.tag || <span class="muted">(no name)</span>, text: (l) => l.row.tag },
          { id: "comment", header: "Squelch / system / search", cell: (l) => l.row.comment },
          {
            id: "why",
            header: "Skipped because",
            text: (l) => (l.why ? WHY_TEXT[l.why] : ""),
            cell: (l) =>
              l.why ? (
                <span class="why">
                  <Pill kind="warn">{WHY_TEXT[l.why]}</Pill>
                  {l.why === "lockout" ? (
                    <Button small variant="ghost" onClick={() => run(`Unlock "${nameOf(l)}"`, (i) => unlockObject(i, l.row))}>
                      Unlock
                    </Button>
                  ) : null}
                  {l.why === "systemLockout" && l.system !== null ? (
                    <Button small variant="ghost" onClick={() => run(`Unlock system "${l.row.comment}"`, (i) => unlockSystem(i, l.system!))}>
                      Unlock system
                    </Button>
                  ) : null}
                </span>
              ) : (
                <span class="muted">Scanned</span>
              ),
          },
        ]}
      />

      <div ref={systems} class="scan-systems">
        <h3>Systems the scanner never tries</h3>
        {idle.length === 0 ? (
          <p class="muted">Every system in the image can be tried.</p>
        ) : (
          <ul class="plain">
            {idle.map((s) => (
              <li key={s.head}>
                <span class="grow">{s.tag}</span>
                <Pill kind="warn">{IDLE_TEXT[s.why]}</Pill>
                {s.why === "noTalkgroups" ? (
                  <Button small variant="ghost" onClick={() => run(describeFix(img, { kind: "addWildcard", heads: [s.head] }), (i) => applyFix(i, { kind: "addWildcard", heads: [s.head] }))}>
                    Add wildcard talkgroup
                  </Button>
                ) : null}
                {s.why === "lockedOut" ? (
                  <Button small variant="ghost" onClick={() => run(`Unlock system "${s.tag}"`, (i) => unlockSystem(i, s.head))}>
                    Unlock system
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
