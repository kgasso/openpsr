// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "preact/hooks";
import { saveSession } from "../backups";
import { transferRunning } from "../lib/transfer";
import type { UpdateState } from "../lib/updates";
import { store } from "../lib/useStore";
import { updater } from "../pwa";
import { Button, toast } from "./kit";

export function useUpdateState(): UpdateState {
  const [state, set] = useState(updater.state);
  useEffect(() => {
    set(updater.state);
    return updater.subscribe(() => set(updater.state));
  }, []);
  return state;
}

const BUSY = "A radio transfer is running. Update once it has finished.";

/** Switch to the new version, which reloads the page: keep the working copy first and ask about unsaved changes. */
async function update(): Promise<void> {
  if (transferRunning()) return toast(BUSY, "error");
  const bytes = store.bytes;
  if (bytes) {
    // Do not rely on the delayed autosave having caught the last edit.
    const kept = await saveSession({ label: store.label, dirty: store.dirty, bytes: bytes.slice().buffer }).then(
      () => true,
      () => false,
    );
    const question = kept
      ? "You have unsaved changes. Updating reloads the page; a copy is kept in this browser and offered for restore, but undo history is lost. Update now?"
      : "You have unsaved changes and this browser could not keep a copy of them. Updating reloads the page and loses them. Update anyway?";
    if (store.dirty && !confirm(question)) return;
  }
  if (!updater.apply()) toast(BUSY, "error");
}

export function UpdateNotice(props: { state: UpdateState; onLater: () => void }) {
  const applying = props.state === "applying";
  return (
    <div class="update-notice" role="status">
      <p>
        <strong>A new version of OpenPSR is ready.</strong> Updating reloads the page.
      </p>
      <div class="command-row">
        <Button small variant="primary" disabled={applying} onClick={() => void update()}>
          {applying ? "Updating…" : "Update now"}
        </Button>
        <Button small disabled={applying} onClick={props.onLater}>
          Later
        </Button>
      </div>
    </div>
  );
}
