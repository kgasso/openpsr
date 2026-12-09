// SPDX-License-Identifier: GPL-3.0-or-later
import { useMemo, useRef, useState } from "preact/hooks";
import { useImage, store } from "../../../shell/lib/useStore";
import { Button, Check, Modal } from "../../../shell/ui/kit";
import { KINDS, KIND_NAMES, type Kind } from "../lib/listing";
import { buildSheet, defaultSheetOptions, sheetHtml } from "../lib/printSheet";

/**
 * The scan list sheet: choices, the page as it will print, and the browser's print dialog (which
 * can also save a PDF). The page is a plain document in a frame, so none of the app is printed.
 */
export function PrintSheetDialog(props: { onClose: () => void }) {
  const img = useImage();
  const [options, setOptions] = useState(defaultSheetOptions);
  const frame = useRef<HTMLIFrameElement>(null);

  const sheet = useMemo(() => buildSheet(img, options), [img, options]);
  const html = useMemo(
    () =>
      sheetHtml(sheet, {
        label: store.label ?? "the open image",
        printedOn: new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }),
        version: __APP_VERSION__,
      }),
    [sheet],
  );

  const toggleKind = (kind: Kind, on: boolean) => {
    const kinds = new Set(options.kinds);
    if (on) kinds.add(kind);
    else kinds.delete(kind);
    setOptions({ ...options, kinds });
    return null;
  };
  const print = () => {
    const w = frame.current?.contentWindow;
    if (!w) return;
    w.focus();
    w.print();
  };

  return (
    <Modal
      title="Print scan lists"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Close</Button>
          <Button variant="primary" onClick={print} disabled={sheet.sections.length === 0}>
            Print…
          </Button>
        </>
      }
    >
      <p>A page listing what is on each scan list, to keep with the scanner. Print opens your browser&apos;s print dialog, where you can also save a PDF.</p>
      <div class="toolbar" role="group" aria-label="What to include">
        {KINDS.map((k) => (
          <Check key={k} label={KIND_NAMES[k]} checked={options.kinds.has(k)} onChange={(on) => toggleKind(k, on)} />
        ))}
      </div>
      <div class="toolbar" role="group" aria-label="Which lists">
        <Check label="Lists with nothing on them" checked={options.emptyLists} onChange={(v) => (setOptions({ ...options, emptyLists: v }), null)} />
        <Check label="Favorites, Skywarn and objects on no list" checked={options.extras} onChange={(v) => (setOptions({ ...options, extras: v }), null)} />
      </div>
      <iframe
        ref={frame}
        title="Print preview"
        srcDoc={html}
        sandbox="allow-same-origin allow-modals"
        style="width:100%;height:22rem;border:1px solid var(--border);border-radius:6px;background:#fff"
      />
    </Modal>
  );
}
