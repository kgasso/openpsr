// SPDX-License-Identifier: GPL-3.0-or-later
/** Tables where several channels or talkgroups can be checked and acted on together. DOM-free. */
import { type ScannerImage, channelCsvRows } from "@openpsr/core/psr500";

/**
 * What a command on several rows acts on: the checked ones, else the selected one.
 * `rows` are the object numbers the table holds; the result is in object order.
 */
export function pickRows(rows: readonly number[], checked: ReadonlySet<number>, selected: number | null): number[] {
  const ticked = rows.filter((n) => checked.has(n));
  const picked = ticked.length ? ticked : rows.filter((n) => n === selected);
  return picked.sort((a, b) => a - b);
}

/**
 * Forgets checks on rows that are gone, so that an object later put in the same slot does not
 * show up checked. Returns the same set when there is nothing to forget.
 */
export function pruneChecked(checked: ReadonlySet<number>, rows: readonly number[]): ReadonlySet<number> {
  const present = new Set(rows);
  const kept = [...checked].filter((n) => present.has(n));
  return kept.length === checked.size ? checked : new Set(kept);
}

/** The names of the rows a question is about: the first few, then how many more. */
export function nameList(names: readonly string[], shown = 8): string {
  const more = names.length - shown;
  return more > 0 ? `${names.slice(0, shown).join(", ")} and ${more} more` : names.join(", ");
}

/** The channel CSV for the checked channels, or for all of them when none are checked. */
export function channelCsvFor(data: Uint8Array, checked: ReadonlySet<number>): string[][] {
  const [header, ...rows] = channelCsvRows(data);
  const ticked = rows.filter((r) => checked.has(Number(r[0]))); // the first column is the object number
  return [header!, ...(ticked.length ? ticked : rows)];
}

/** Objects the scanner has room for, taken by one new channel, search object or sweeper. */
const SLOTS = { channel: 1, "search object": 2, sweeper: 2 } as const;

/** Throws when there is no room for one more: checked before a blank row is opened, not once it is typed in. */
export function needRoomFor(img: ScannerImage, kind: keyof typeof SLOTS): void {
  const need = SLOTS[kind];
  const free = img.freeObjectIndexes().length;
  if (free >= need) return;
  throw new Error(free === 0 ? `There is no room for another ${kind}: the memory is full.` : `There is no room for another ${kind}: it needs ${need} free object slots and ${free} is free.`);
}

/**
 * Duplicates channels or talkgroups into free slots, in the order given, and returns the copies.
 * Throws before changing anything if they do not all fit.
 */
export function duplicateMany(img: ScannerImage, kind: "channel" | "talkgroup", objects: readonly number[]): number[] {
  const free = img.freeObjectIndexes().length;
  if (free < objects.length) throw new Error(`Duplicating ${objects.length} ${kind}s needs ${objects.length} free object slots; ${free} ${free === 1 ? "is" : "are"} free.`);
  return objects.map((n) => (kind === "channel" ? img.duplicateConventional(n) : img.duplicateTalkgroup(n)));
}
