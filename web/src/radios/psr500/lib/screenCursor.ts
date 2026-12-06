// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Where the scanner's cursor is. Neither reply says (docs/radios/psr500/protocol.md,
 * "The cursor"), so it is worked out from the mode and the text on the screen, as seen
 * on a PRO-652. Along the contrast digits and the text editor's line the text does not
 * tell, and the column is estimated from the keys sent from here. No cursor is placed
 * on a screen that has not been looked at. DOM-free.
 */
import type { KeyName, ModeName } from "@openpsr/core/psr500";
import { LCD_COLUMNS, LCD_ROWS } from "./lcdFont";

export type ScreenCursor =
  /** the cursor is on this character */
  | { kind: "cell"; row: number; col: number }
  /** it is somewhere in these characters, and the screen does not show which; `likely` is the estimate */
  | { kind: "range"; row: number; col: number; width: number; likely?: number };

/** A frequency being typed: right-aligned digits with at most one point. */
const TYPED = /^ *\d*\.?\d*$/;
/** Contrast is picked along its digits, and the text is the same wherever the cursor is. */
const CONTRAST = "Contrast:1234567";
const CONTRAST_LEVELS = 7;

/** A list of settings, the text editor, or anything else. */
type Kind = "list" | "editor" | "other";

const lines = (bytes: ArrayLike<number>) =>
  Array.from({ length: LCD_ROWS }, (_, row) => String.fromCharCode(...Array.from({ length: LCD_COLUMNS }, (_, col) => bytes[row * LCD_COLUMNS + col] ?? 0x20)));

function kindOf(line: readonly string[], mode: ModeName | null): Kind {
  if (mode !== "program") return "other";
  if (line[3]!.startsWith("Save") && line[3]!.includes("Exit")) return "list";
  return line[0]!.startsWith("Edit:") && line[3]!.startsWith("Done") ? "editor" : "other";
}

/** What the screen alone says about the cursor. */
export function screenCursor(bytes: ArrayLike<number>, mode: ModeName | null): ScreenCursor | null {
  const line = lines(bytes);

  if (mode === "tune") {
    const entry = line[1]!;
    return TYPED.test(entry) && !entry.endsWith(" ") ? { kind: "cell", row: 1, col: LCD_COLUMNS - 1 } : null;
  }
  const kind = kindOf(line, mode);
  // A list of settings moves under a cursor that stays on the second line.
  if (kind === "list") {
    const setting = line[1]!;
    const colon = setting.indexOf(":");
    if (colon < 0) return null;
    if (setting === CONTRAST) return { kind: "range", row: 1, col: colon + 1, width: CONTRAST_LEVELS };
    return { kind: "cell", row: 1, col: colon };
  }
  // The text editor works on the third line.
  return kind === "editor" ? { kind: "range", row: 2, col: 0, width: LCD_COLUMNS } : null;
}

/** The places the cursor can be in a range, first to last, counted from its start. */
interface Span {
  first: number;
  last: number;
}

const anywhere = (width: number): Span => ({ first: 0, last: width - 1 });

/**
 * Where Left or Right leaves the cursor. Neither goes round: at the first or last
 * place a further press leaves it there.
 */
function moved(span: Span, key: "LEFT" | "RIGHT", width: number): Span {
  const step = (at: number) => Math.max(0, Math.min(width - 1, at + (key === "LEFT" ? -1 : 1)));
  return { first: step(span.first), last: step(span.last) };
}

/**
 * Adds an estimate along a range by following the keys sent. It cannot see keys
 * pressed on the scanner itself. Tell it every screen and every key sent.
 */
export class CursorFollower {
  private kind: Kind = "other";
  private onContrast = false;
  private funcLit = false;
  /** the editor was left for its quick texts, so it will not open afresh */
  private returning = false;
  private contrast = anywhere(CONTRAST_LEVELS);
  private editor = anywhere(LCD_COLUMNS);

  see(bytes: ArrayLike<number>, mode: ModeName | null, funcLit: boolean): ScreenCursor | null {
    const line = lines(bytes);
    const kind = kindOf(line, mode);
    if (kind === "editor" && this.kind !== "editor") {
      // opened from a list of settings, it starts in the first column
      this.editor = this.kind === "list" && !this.returning ? { first: 0, last: 0 } : anywhere(LCD_COLUMNS);
      this.returning = false;
    }
    // outside the menus an unsaved contrast setting is gone
    if (kind === "other") this.contrast = anywhere(CONTRAST_LEVELS);
    this.kind = kind;
    this.onContrast = kind === "list" && line[1] === CONTRAST;
    this.funcLit = funcLit;

    const cursor = screenCursor(bytes, mode);
    if (cursor?.kind !== "range") return cursor;
    const span = kind === "editor" ? this.editor : this.contrast;
    return span.first === span.last ? { ...cursor, likely: cursor.col + span.first } : cursor;
  }

  /** A key went to the scanner; `func` for the function printed by it. */
  sent(key: KeyName, func = false): void {
    // neither moves a cursor: FUNC shows on the screen, and DIM is the backlight
    if (!func && (key === "FUNC" || key === "DIM")) return;
    const plain = !func && !this.funcLit;
    const arrow = key === "LEFT" || key === "RIGHT";
    const upDown = key === "UP" || key === "DOWN";
    if (this.kind === "editor") {
      // the column stays from one line to the next
      if (plain && upDown) return;
      this.editor = plain && arrow ? moved(this.editor, key, LCD_COLUMNS) : anywhere(LCD_COLUMNS);
      if (key === "F3") this.returning = true;
    } else if (this.onContrast) {
      if (plain && upDown) return;
      this.contrast = plain && arrow ? moved(this.contrast, key, CONTRAST_LEVELS) : anywhere(CONTRAST_LEVELS);
    } else if (key === "F3") {
      // restores the defaults
      this.contrast = anywhere(CONTRAST_LEVELS);
    }
  }
}
