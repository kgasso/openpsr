// SPDX-License-Identifier: GPL-3.0-or-later
import { ChannelCsvError, type ChannelImport as Plan, POOL_OFFSET, RECORD_SIZE, importChannelsCsv } from "@openpsr/core/psr500";
import { useMemo, useState } from "preact/hooks";
import { Modal, Button, SubmitButton } from "../../../shell/ui/kit";

const plural = (n: number) => `${n} channel${n === 1 ? "" : "s"}`;
const sameRecord = (a: Uint8Array, b: Uint8Array, n: number) => {
  for (let i = POOL_OFFSET + RECORD_SIZE * n; i < POOL_OFFSET + RECORD_SIZE * (n + 1); i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Reads a channel CSV, shows what it would change, add and delete, and applies it as one step. */
export function ChannelImport(props: {
  /** the current image bytes */
  bytes: Uint8Array;
  onClose: () => void;
  onImport: (image: Uint8Array, summary: string) => string | null;
}) {
  const [source, setSource] = useState<{ text: string; name: string } | null>(null);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);

  const read = useMemo((): { plan: Plan; altered: number } | { problems: string[] } | null => {
    if (!source) return null;
    try {
      const plan = importChannelsCsv(props.bytes, source.text);
      // rows that name a channel and really alter it
      const altered = plan.updated.filter((n) => !sameRecord(props.bytes, plan.image, n)).length;
      return { plan, altered };
    } catch (e) {
      return { problems: e instanceof ChannelCsvError ? e.problems : [(e as Error).message] };
    }
  }, [source, props.bytes]);

  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      setError(null);
      setSource({ text: await file.text(), name: file.name });
    } catch (e) {
      setError(`Could not read that file: ${(e as Error).message}`);
    }
  };

  const plan = read && "plan" in read ? read : null;
  const work = plan ? plan.altered + plan.plan.added.length + plan.plan.deleted.length : 0;
  const summary = plan ? `${plan.altered} changed, ${plan.plan.added.length} added, ${plan.plan.deleted.length} deleted` : "";

  const run = () => {
    if (!plan) return;
    const err = props.onImport(plan.plan.image, summary);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title="Import channels"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <SubmitButton variant="primary" disabled={work === 0} onClick={run}>
            Apply
          </SubmitButton>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <p class="muted small">
        Use the columns that Export CSV writes. A row with an object number changes that channel, and a blank cell leaves a setting alone. A row with a blank object number adds a channel, which needs a frequency. To delete channels, add a column named delete and put yes in it.
      </p>
      <label class="field">
        <span class="label">CSV file</span>
        <input class="input" type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => load(e.currentTarget.files?.[0])} />
      </label>
      <label class="field">
        <span class="label">Or paste rows here, with the header row</span>
        <textarea class="input mono" rows={4} value={pasted} onInput={(e) => setPasted(e.currentTarget.value)} />
      </label>
      <div class="toolbar">
        <Button small disabled={!pasted.trim()} onClick={() => (setError(null), setSource({ text: pasted, name: "Pasted text" }))}>
          Read pasted rows
        </Button>
      </div>
      {read && "problems" in read ? (
        <div class="banner error" role="alert">
          <strong>{source!.name}: nothing can be applied until these are fixed.</strong>
          <ul class="small">
            {read.problems.slice(0, 12).map((p) => (
              <li key={p}>{p}</li>
            ))}
            {read.problems.length > 12 ? <li>…and {read.problems.length - 12} more.</li> : null}
          </ul>
        </div>
      ) : null}
      {plan ? (
        <>
          <p aria-live="polite">
            {source!.name}: {plural(plan.altered)} will change, {plan.plan.added.length} will be added and {plan.plan.deleted.length} deleted
            {plan.plan.updated.length > plan.altered ? `; ${plan.plan.updated.length - plan.altered} are already as written` : ""}.
          </p>
          {plan.plan.deleted.length ? (
            <div class="banner warn" role="note">
              This deletes {plural(plan.plan.deleted.length)} (object {plan.plan.deleted.slice(0, 20).join(", ")}
              {plan.plan.deleted.length > 20 ? ", …" : ""}). Undo brings {plan.plan.deleted.length === 1 ? "it" : "them"} back.
            </div>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
