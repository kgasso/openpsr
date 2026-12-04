// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Which fields of a form (a dialog, or the tab behind it) hold an entry that cannot be used. While any
 * does, the form's save controls are off, so that a refused or half-typed entry is never saved as
 * something else. No DOM here, so it is unit-testable.
 */
export const FIX_FIRST = "Correct the field marked in red first.";

export class Validity {
  private bad = new Set<object>();
  private listeners = new Set<() => void>();

  /** True while no field holds an unusable entry. */
  get ok(): boolean {
    return this.bad.size === 0;
  }

  /** Records whether the field identified by `field` holds an unusable entry. */
  mark(field: object, invalid: boolean): void {
    if (invalid === this.bad.has(field)) return;
    if (invalid) this.bad.add(field);
    else this.bad.delete(field);
    this.listeners.forEach((l) => l());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
