// SPDX-License-Identifier: GPL-3.0-or-later
import { extraCopies, findDuplicates, listsText } from "@openpsr/core/psr500";
import type { Talkgroup } from "@openpsr/core/psr500";
import { useState } from "preact/hooks";
import { formatDelay, talkgroupIdText } from "../lib/format";
import { Button, Modal } from "../../../shell/ui/kit";

/** Lists a system's duplicate talkgroups and deletes the ones checked. Nothing is checked to start with. */
export function DuplicatesDialog(props: {
  systemName: string;
  systemType: number;
  /** the system's talkgroups */
  items: readonly { index: number; tg: Talkgroup }[];
  onClose: () => void;
  onDelete: (indices: number[]) => string | null;
}) {
  const groups = findDuplicates(props.items);
  const [doomed, setDoomed] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const toggle = (i: number, on: boolean) =>
    setDoomed((d) => {
      const n = new Set(d);
      if (on) n.add(i);
      else n.delete(i);
      return n;
    });
  const run = () => {
    const err = props.onDelete([...doomed].sort((a, b) => a - b));
    if (err) return setError(err);
    props.onClose();
  };
  const emptied = groups.filter((g) => g.members.every((m) => doomed.has(m.index))).length;
  return (
    <Modal
      title={`Duplicate talkgroups in ${props.systemName}`}
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>{groups.length ? "Cancel" : "Close"}</Button>
          {groups.length ? (
            <Button variant="danger" disabled={doomed.size === 0} onClick={run}>
              Delete {doomed.size} checked
            </Button>
          ) : null}
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      {groups.length === 0 ? (
        <p>No two talkgroups in this system have the same ID and type.</p>
      ) : (
        <>
          <p class="muted small">
            Talkgroups with the same ID and type are grouped, whatever their names and settings. Check the ones to delete.
          </p>
          <div class="toolbar">
            <Button small onClick={() => setDoomed(new Set(extraCopies(groups)))}>
              Check all but the first of each
            </Button>
            <Button small disabled={doomed.size === 0} onClick={() => setDoomed(new Set())}>
              Clear
            </Button>
          </div>
          {emptied ? <div class="banner warn">{emptied === 1 ? "One group has" : `${emptied} groups have`} every copy checked, so none of that ID would be left.</div> : null}
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr>
                  {["Delete", "Object", "ID", "Name", "Type", "Delay", "Lockout", "Scan lists"].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.key}>
                  {g.members.map(({ index, tg }) => (
                    <tr key={index}>
                      <td>
                        <input type="checkbox" aria-label={`Delete object ${index}`} checked={doomed.has(index)} onChange={(e) => toggle(index, e.currentTarget.checked)} />
                      </td>
                      <td class="mono">{String(index).padStart(4, "0")}</td>
                      <td class="mono">{talkgroupIdText(props.systemType, tg.talkgroupId, tg.wildcard)}</td>
                      <td>{tg.tag.trimEnd() || <span class="muted">(no name)</span>}</td>
                      <td>{tg.objectType === 1 ? "Private" : "Group"}</td>
                      <td>{tg.delayEnabled ? formatDelay(tg.delayTenths) : "off"}</td>
                      <td>{tg.lockout ? "Yes" : "No"}</td>
                      <td class="mono">{listsText(tg)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
