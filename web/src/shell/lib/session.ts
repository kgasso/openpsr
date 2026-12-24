// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Guard for unsaved work when another image is about to be loaded. It is either
 * in the open image, or in a previous session that has not been restored: that
 * one exists only in browser storage, and the autosave of whatever image is
 * loaded next replaces it. Storage and the prompt are passed in so this is
 * unit-testable.
 */

/**
 * Whether closing or reloading the page now needs the browser's "Leave site?" question: a transfer is running
 * (a write cut short leaves the scanner half written), or there are unsaved changes that the autosave has not
 * kept. Changes that are kept are offered again the next time the app opens, so they need no question.
 */
export const askBeforeLeaving = (now: { transferring: boolean; dirty: boolean; kept: boolean }): boolean => now.transferring || (now.dirty && !now.kept);

/**
 * Call before loading an image from anywhere but the stored session. Asks first
 * when this would throw away unsaved changes. True: go ahead.
 */
export async function mayReplaceImage(
  open: { loaded: boolean; dirty: boolean },
  readSession: () => Promise<{ label: string; dirty: boolean } | null>,
  ask: (question: string) => boolean,
): Promise<boolean> {
  // With an image open, the stored session is only that image's own autosave.
  if (open.loaded) return !open.dirty || ask("You have unsaved changes. Loading another image discards them. Continue?");
  const s = await readSession().catch(() => null); // unreadable storage: nothing we could keep
  if (!s?.dirty) return true;
  return ask(`Your previous session (${s.label}) has unsaved changes that you have not restored. Loading another image discards them. Continue?`);
}
