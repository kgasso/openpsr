// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "preact/hooks";
import { type StoredSession, clearSession, leftSessions, saveSession } from "../backups";
import { store } from "../lib/useStore";
import { Button, toast } from "./kit";

const about = (s: StoredSession) => `${s.label}, ${new Date(s.savedAt).toLocaleString()}${s.dirty ? ", with unsaved changes" : ""}`;

/** Offers the working copies that closed tabs left behind. Shown while no image is open. */
export function EarlierSessions() {
  const [left, setLeft] = useState<StoredSession[]>([]);

  useEffect(() => {
    const look = () => void leftSessions().then(setLeft, () => {});
    look();
    // A reload can start this page before the browser has let go of the last one's lock.
    const again = setTimeout(look, 1500);
    const onShow = () => document.visibilityState === "visible" && look();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearTimeout(again);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);

  function restore(s: StoredSession) {
    try {
      store.load(new Uint8Array(s.bytes), s.label, { unsaved: s.dirty });
    } catch (e) {
      return toast((e as Error).message, "error");
    }
    if (s.dirty) toast("Restored with your unsaved changes. Save to a file to keep them; Undo only covers edits made from now on.");
    // It becomes this tab's working copy; the old one goes once that is kept.
    saveSession({ label: s.label, dirty: s.dirty, bytes: s.bytes }).then(() => clearSession(s.id)).catch(() => {});
  }

  function discard(s: StoredSession) {
    setLeft((l) => l.filter((x) => x.id !== s.id));
    void clearSession(s.id).catch(() => {});
  }

  const buttons = (s: StoredSession) => (
    <>
      <Button small variant="primary" onClick={() => restore(s)} aria-label={`Restore ${about(s)}`}>
        Restore
      </Button>
      <Button small onClick={() => discard(s)} aria-label={`Discard ${about(s)}`}>
        Discard
      </Button>
    </>
  );

  if (!left.length) return null;
  if (left.length === 1) {
    return (
      <div class="banner" role="status">
        <div class="body">Your previous session ({about(left[0]!)}) is available.</div>
        {buttons(left[0]!)}
      </div>
    );
  }
  return (
    <div class="banner" role="status">
      <div class="body">
        {left.length} earlier sessions are available. Those you do not restore stay here for next time.
        <ul class="plain">
          {left.map((s) => (
            <li key={s.id}>
              <span class="grow">{about(s)}</span>
              {buttons(s)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
