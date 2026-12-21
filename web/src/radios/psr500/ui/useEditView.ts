// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "preact/hooks";

/** How a table is edited: in a dialog, or in the cells. One choice is remembered for the channels and talkgroup tables. */
export type EditView = "dialog" | "sheet";

const KEY = "openpsr-channel-editing";

export function useEditView(): [EditView, (v: EditView) => void] {
  const [view, setView] = useState<EditView>(() => (localStorage.getItem(KEY) === "sheet" ? "sheet" : "dialog"));
  return [view, (v) => (localStorage.setItem(KEY, v), setView(v))];
}
