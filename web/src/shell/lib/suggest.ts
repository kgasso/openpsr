// SPDX-License-Identifier: GPL-3.0-or-later
/** The suggestions a cell offers while it is typed into. No DOM here, so it is unit-testable. */

export interface Suggestion {
  /** What is put in the cell when this one is chosen. */
  value: string;
  /** What the list shows. */
  label: string;
}

/** Suggestions that fit what was typed: those that start with it first, then those that hold it. */
export function matching(list: readonly Suggestion[], typed: string): Suggestion[] {
  const t = typed.trim().toLowerCase();
  if (!t) return [...list];
  const starts: Suggestion[] = [];
  const holds: Suggestion[] = [];
  for (const s of list) {
    const v = s.value.toLowerCase();
    const l = s.label.toLowerCase();
    if (v.startsWith(t) || l.startsWith(t)) starts.push(s);
    else if (v.includes(t) || l.includes(t)) holds.push(s);
  }
  return [...starts, ...holds];
}
