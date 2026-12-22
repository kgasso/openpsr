// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type StoredImage, listImages } from "../../../shell/backups";
import { Button, Modal, Segmented } from "../../../shell/ui/kit";
import { type CompareDirection, differingBytes, readComparisonFile } from "../lib/compare";
import { ChangeList } from "./ChangeList";

interface Other {
  name: string;
  bytes: Uint8Array;
}

/**
 * Compare the image being edited with another file (or a copy kept from a read): the same list the Write
 * dialog shows, read from one image to the other. Nothing is changed or written.
 */
export function CompareDialog(props: { current: Uint8Array; currentName: string; onClose: () => void }) {
  const [other, setOther] = useState<Other | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [direction, setDirection] = useState<CompareDirection>("to-this");
  const [kept, setKept] = useState<StoredImage[]>([]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => void listImages().then(setKept, () => setKept([])), []);

  const choose = (name: string, load: () => Uint8Array) => {
    try {
      setOther({ name, bytes: load() });
      setError(null);
    } catch (e) {
      setOther(null);
      setError((e as Error).message);
    }
  };
  async function pick(f: File | undefined) {
    if (!f) return;
    const raw = new Uint8Array(await f.arrayBuffer());
    choose(f.name, () => readComparisonFile(f.name, raw));
  }

  const [before, after] = useMemo(() => (!other ? [null, null] : direction === "to-this" ? [other.bytes, props.current] : [props.current, other.bytes]), [other, direction, props.current]);
  const [fromName, toName] = !other ? ["", ""] : direction === "to-this" ? [other.name, props.currentName] : [props.currentName, other.name];
  const differ = before && after ? differingBytes(before, after) : 0;

  return (
    <Modal title="Compare with another file" size="large" onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}>
      <p class="muted small">Lists what differs between the image you are editing and another file, the way the Write dialog lists what a write will change. Nothing is changed or written.</p>
      <div class="toolbar">
        <input ref={input} type="file" accept=".bin,.img" hidden onChange={(e) => (void pick(e.currentTarget.files?.[0]), (e.currentTarget.value = ""))} />
        <Button onClick={() => input.current?.click()}>Choose a file…</Button>
        {kept.length ? (
          <label class="field">
            <span class="label">or a copy kept from a read</span>
            <select
              class="input"
              value=""
              onChange={(e) => {
                const item = kept.find((k) => String(k.id) === e.currentTarget.value);
                if (item) choose(item.label, () => readComparisonFile(item.label, new Uint8Array(item.bytes)));
              }}
            >
              <option value="">Choose…</option>
              {kept.map((k) => (
                <option key={k.id} value={String(k.id)}>
                  {k.label} ({new Date(k.savedAt).toLocaleString()})
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {error ? (
        <div class="banner error" role="alert">
          {error}
        </div>
      ) : null}
      {other && before && after ? (
        <>
          <Segmented
            label="Read the comparison"
            value={direction}
            options={[
              { value: "to-this", label: "From the other file to this image" },
              { value: "to-other", label: "From this image to the other file" },
            ]}
            onChange={setDirection}
            hint="Added means present only in the second of the two; removed means present only in the first."
          />
          <p>
            From <strong>{fromName}</strong> to <strong>{toName}</strong>
            {differ ? `: ${differ.toLocaleString()} byte${differ === 1 ? "" : "s"} differ.` : ": the two are identical."}
          </p>
          {differ ? (
            <ChangeList before={before} after={after} label="What differs" note="Bytes the app does not interpret are compared too, so the byte count can be larger than what is listed." />
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
