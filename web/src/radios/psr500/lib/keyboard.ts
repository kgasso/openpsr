// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Which scanner key a computer key stands for on the Remote tab. DOM-free: the
 * caller says what the event was aimed at.
 */
import type { KeyName } from "@openpsr/core/psr500";

export interface KeyboardPress {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  /** something already used the press (for example a focused scanner key) */
  defaultPrevented: boolean;
}

/** What the press was aimed at. */
export interface PressTarget {
  /** a box to type in, or anything else that needs the arrows and the space bar */
  editable: boolean;
  /** a button or link, which Enter and the space bar already press */
  clickable: boolean;
  /** a dialog is open on top of the page */
  dialogOpen: boolean;
}

const ARROWS = { ArrowUp: "UP", ArrowDown: "DOWN", ArrowLeft: "LEFT", ArrowRight: "RIGHT" } as const;
const OTHERS: Readonly<Record<string, KeyName>> = { Enter: "ENT", " ": "SEL", Escape: "CLR", ".": "." };

/**
 * The scanner key for a press, or null to leave it alone. `repeats` is true for
 * the four arrows, which go on being sent while the computer key is held.
 */
export function scannerKey(press: KeyboardPress, target: PressTarget): { key: KeyName; repeats: boolean } | null {
  if (press.defaultPrevented || press.ctrlKey || press.altKey || press.metaKey) return null;
  if (target.editable || target.dialogOpen) return null;
  if (Object.hasOwn(ARROWS, press.key)) return { key: ARROWS[press.key as keyof typeof ARROWS], repeats: true };
  // a focused button or link already acts on these two
  if (target.clickable && (press.key === "Enter" || press.key === " ")) return null;
  if (/^[0-9]$/.test(press.key)) return { key: press.key as KeyName, repeats: false };
  const other = Object.hasOwn(OTHERS, press.key) ? OTHERS[press.key] : undefined;
  return other ? { key: other, repeats: false } : null;
}
