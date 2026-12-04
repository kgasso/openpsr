// SPDX-License-Identifier: GPL-3.0-or-later
import type { ScannerImage } from "@openpsr/core/psr500";
import { useEffect, useState } from "preact/hooks";
import { ImageStore } from "./store";

/** The one working image for the page. */
export const store = new ImageStore();

/** Re-render whenever the image changes; returns the version so callers can key memos on it. */
export function useStoreVersion(): number {
  const [, set] = useState(0);
  useEffect(() => store.subscribe(() => set((n) => n + 1)), []);
  return store.version;
}

/** The current image (never null inside the tabs, which only render once an image is loaded). */
export function useImage(): ScannerImage {
  useStoreVersion();
  return store.image!;
}

/** Apply a change from a form control. Returns the codec's message when it refuses. */
export function change(label: string, fn: (img: ScannerImage) => void, merge?: string): string | null {
  return store.edit(label, fn, merge ? { merge } : {});
}
