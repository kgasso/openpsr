// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Rules for unsaved work: when to ask before it is lost, and which autosaved copies are offered again. Each open
 * tab autosaves to a slot of its own (`shell/backups.ts`), so tabs never replace each other's copy. DOM-free.
 */

/**
 * Whether closing or reloading the page now needs the browser's "Leave site?" question: a transfer is running
 * (a write cut short leaves the scanner half written), or there are unsaved changes that the autosave has not
 * kept. Changes that are kept are offered again the next time the app opens, so they need no question.
 */
export const askBeforeLeaving = (now: { transferring: boolean; dirty: boolean; kept: boolean }): boolean => now.transferring || (now.dirty && !now.kept);

/**
 * Call before loading an image over the open one. Asks first when this would throw away unsaved changes. True:
 * go ahead. Copies left by other tabs are not touched by it, so they need no question.
 */
export function mayReplaceImage(open: { loaded: boolean; dirty: boolean }, ask: (question: string) => boolean): boolean {
  return !open.loaded || !open.dirty || ask("You have unsaved changes. Loading another image discards them. Continue?");
}

/** How many leftover copies with unsaved changes are kept. */
export const KEEP_SESSIONS = 10;

/**
 * Sorts the autosaved copies whose tab is gone (`openTabs` holds the ones still open) into those to offer, newest
 * first, and those to drop. Copies with unsaved changes are kept up to a limit; of the others, which are also in a
 * file or on a scanner, only the newest is.
 */
export function leftBehind<T extends { id: string; savedAt: number; dirty: boolean }>(all: readonly T[], openTabs: ReadonlySet<string>): { offer: T[]; drop: T[] } {
  const left = all.filter((s) => !openTabs.has(s.id)).sort((a, b) => b.savedAt - a.savedAt);
  const offer = new Set([...left.filter((s) => s.dirty).slice(0, KEEP_SESSIONS), ...left.filter((s) => !s.dirty).slice(0, 1)]);
  return { offer: left.filter((s) => offer.has(s)), drop: left.filter((s) => !offer.has(s)) };
}
