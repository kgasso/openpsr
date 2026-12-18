// SPDX-License-Identifier: GPL-3.0-or-later
import { useId, useState } from "preact/hooks";
import type { KeyName } from "@openpsr/core/psr500";
import { Button, Field } from "../../../../shell/ui/kit";
import { frequencyEntry } from "../../lib/tuneEntry";

/**
 * A box to type a frequency in MHz and send it to the scanner: Tune, the digits and
 * ENT (RemoteSession.tune). `onGo` says whether the keys were queued.
 */
export function TuneBox(props: { enabled: boolean; onGo: (digits: KeyName[]) => boolean }) {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  function go(e: Event) {
    e.preventDefault();
    const entry = frequencyEntry(text);
    if (!entry.ok) return setError(entry.error);
    setError(null);
    if (props.onGo(entry.keys)) setText("");
  }

  return (
    <form class="tune-box" onSubmit={go}>
      <Field label="Tune to" id={id} error={error} hint="MHz, for example 146.520. Sends TUNE, the digits and ENT." class="tune-field">
        <input
          id={id}
          class={`input mono ${error ? "invalid" : ""}`}
          type="text"
          inputMode="decimal"
          value={text}
          maxLength={14}
          placeholder="146.520"
          disabled={!props.enabled}
          spellcheck={false}
          autocomplete="off"
          onInput={(e) => (setText(e.currentTarget.value), setError(null))}
        />
      </Field>
      <Button type="submit" disabled={!props.enabled || !text.trim()}>
        Go
      </Button>
    </form>
  );
}
