// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "preact/hooks";
import { type StoredImage, deleteImage, listImages, loadSession } from "../backups";
import { mayReplaceImage } from "../lib/session";
import { store } from "../lib/useStore";
import { Button, Modal, toast } from "./kit";

/** Every scanner download is kept in this browser; this lists them. */
export function BackupsDialog(props: { onClose: () => void; onOpened: () => void }) {
  const [rows, setRows] = useState<StoredImage[] | null>(null);
  const refresh = () => listImages().then(setRows, () => setRows([]));
  useEffect(() => void refresh(), []);
  return (
    <Modal title="Recent downloads" size="narrow" onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}>
      <p class="muted small">Kept only in this browser and never uploaded. Opening one replaces the image you are working on.</p>
      {rows === null ? (
        <p class="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p class="muted">Nothing stored yet. Reading from a scanner keeps a copy here.</p>
      ) : (
        <ul class="plain">
          {rows.map((r) => (
            <li key={r.id}>
              <span class="grow">
                {r.label} <span class="muted small">({new Date(r.savedAt).toLocaleString()})</span>
              </span>
              <Button
                small
                onClick={async () => {
                  if (!(await mayReplaceImage(store, loadSession, confirm))) return;
                  try {
                    store.load(new Uint8Array(r.bytes), r.label);
                    props.onOpened();
                  } catch (e) {
                    toast((e as Error).message, "error");
                  }
                }}
              >
                Open
              </Button>
              <Button small variant="danger" onClick={() => deleteImage(r.id).then(refresh)}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
