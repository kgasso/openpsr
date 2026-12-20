// SPDX-License-Identifier: GPL-3.0-or-later
import { useMemo } from "preact/hooks";
import { type ChangeGroup, describeChanges, summaryLine } from "../lib/changes";

const SHOWN = 40;

function Items(props: { heading: string; items: string[] }) {
  if (!props.items.length) return null;
  const shown = props.items.slice(0, SHOWN);
  return (
    <>
      <p class="changes-heading">
        {props.heading} ({props.items.length})
      </p>
      <ul>
        {shown.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
        {props.items.length > shown.length ? <li class="muted">and {props.items.length - shown.length} more</li> : null}
      </ul>
    </>
  );
}

function Group(props: { group: ChangeGroup; open: boolean }) {
  const g = props.group;
  const total = g.added.length + g.removed.length + g.moved.length + g.changed.length;
  return (
    <details open={props.open}>
      <summary>
        {g.title} ({total})
      </summary>
      <Items heading="Added" items={g.added} />
      <Items heading="Removed" items={g.removed} />
      <Items heading="Moved" items={g.moved} />
      <Items heading="Changed" items={g.changed} />
    </details>
  );
}

/** What a write will change, from the scanner's current memory to the image about to be written; also used by Compare. */
export function ChangeList(props: { before: Uint8Array; after: Uint8Array; label?: string; note?: string }) {
  const changes = useMemo(() => describeChanges(props.before, props.after), [props.before, props.after]);
  return (
    <div class="changes" role="region" aria-label={props.label ?? "What will change"}>
      <p>
        <strong>{summaryLine(changes)}.</strong>
      </p>
      {changes.groups.map((g) => (
        <Group key={g.title} group={g} open={changes.groups.length <= 2} />
      ))}
      {changes.notes.map((n) => (
        <p key={n} class="muted">
          {n}
        </p>
      ))}
      <p class="muted small">{props.note ?? "Bytes the app does not interpret are written too, so the byte count can be larger than what is listed."}</p>
    </div>
  );
}
