// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "preact/hooks";
import { getPref, setPref } from "../../../shell/lib/prefs";

/** How a table is edited: in a dialog, or in the cells. One choice is remembered for the channels and talkgroup tables. */
export type EditView = "dialog" | "sheet";

const KEY = "openpsr-channel-editing";

export function useEditView(): [EditView, (v: EditView) => void] {
  const [view, setView] = useState<EditView>(() => (getPref(KEY) === "sheet" ? "sheet" : "dialog"));
  return [view, (v) => (setPref(KEY, v), setView(v))];
}
