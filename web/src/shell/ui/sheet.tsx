// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The box that opens in a table cell for spreadsheet-style editing: a text box, with a list of suggestions
 * that narrows as you type where the cell has them. The table that hosts it (DataTable, in kit.tsx) owns
 * which cell is open, what happens when it is done, and what is shown when the text cannot be used.
 */
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Suggestion, matching } from "../lib/suggest";

/** How a cell's editor can be used: what it opens with, and what it suggests. */
export interface CellEditor<T> {
  /** The text the box opens with. */
  initial: (row: T) => string;
  /** What to suggest while typing; the text may still be anything the cell accepts. Omit for a plain box. */
  suggestions?: readonly Suggestion[];
  /** What Delete writes to the cell; omit where a cell cannot be cleared. */
  clearTo?: string;
  maxLength?: number;
  /** Adjusts the suggestions that fit the typed text, for a cell whose choices cannot all be listed. */
  refine?: (typed: string, found: readonly Suggestion[]) => Suggestion[];
}

/** One cell's new text. */
export interface SheetEdit<T> {
  row: T;
  col: string;
  text: string;
}

/** What a table needs to let its cells be typed into. */
export interface SheetProps<T> {
  /** Applies the edits as one undo step. Returns why they were refused, or null when they were applied. */
  commit: (edits: SheetEdit<T>[]) => string | null;
  /** Why the text cannot go in the cell, or null when it can. Called as the text is typed. */
  check: (row: T, col: string, text: string) => string | null;
}

export interface SheetEditorProps {
  label: string;
  initial: string;
  /** Opened by typing a character: the box holds it and the caret follows. Otherwise the whole text is selected. */
  typed: boolean;
  suggestions?: readonly Suggestion[];
  refine?: (typed: string, found: readonly Suggestion[]) => Suggestion[];
  num?: boolean;
  maxLength?: number;
  error: string | null;
  /** Called with each change of the text, for checking it as it is typed. */
  onText: (text: string) => void;
  /**
   * `dr` and `dc` say which way to move on: Enter is down, Tab is right, Shift reverses them. `blur` is a click
   * elsewhere. Returns false when the text was refused, so that the box stays open.
   */
  onDone: (how: "commit" | "cancel" | "blur", text: string, dr: number, dc: number) => boolean | void;
}

export function SheetEditor(p: SheetEditorProps) {
  const ref = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const done = useRef(false);
  const id = useId();
  const all = p.suggestions ?? [];
  const [text, setText] = useState(p.initial);
  const [changed, setChanged] = useState(false);
  const [hl, setHl] = useState(() => (p.typed ? -1 : all.findIndex((s) => s.value.toLowerCase() === p.initial.toLowerCase())));
  const [open, setOpen] = useState(all.length > 0);
  const [box, setBox] = useState<DOMRect | null>(null);
  const find = (v: string) => (p.refine ? p.refine(v, matching(all, v)) : matching(all, v));
  const shown = changed ? find(text) : all;

  useLayoutEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    if (p.typed) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
  }, []);
  // Where the list goes follows the box; the state changes only when the place does, or this would not settle.
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setBox((b) => (b && b.left === r.left && b.bottom === r.bottom && b.width === r.width ? b : r));
  });
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [hl, open]);

  /** What the cell gets: the suggestion that is marked, or else what was typed. */
  const resolved = (): string => (hl >= 0 && shown[hl] ? shown[hl]!.value : text);
  const finish = (how: "commit" | "cancel" | "blur", value: string, dr: number, dc: number) => {
    if (done.current) return;
    done.current = p.onDone(how, value, dr, dc) !== false;
  };
  const edit = (v: string) => {
    const fits = find(v);
    setText(v);
    setChanged(true);
    setOpen(all.length > 0);
    setHl(fits.length ? 0 : -1);
    // Checked as it will be saved: the suggestion that is marked, or else what was typed.
    p.onText(fits[0]?.value ?? v);
  };

  return (
    <>
      <input
        ref={ref}
        class={`sheet-input ${p.num ? "num" : ""} ${p.error ? "invalid" : ""}`}
        type="text"
        value={text}
        maxLength={p.maxLength}
        aria-label={p.label}
        aria-invalid={p.error ? true : undefined}
        role={all.length ? "combobox" : undefined}
        aria-expanded={all.length ? open && shown.length > 0 : undefined}
        aria-controls={all.length ? id : undefined}
        aria-activedescendant={all.length && hl >= 0 ? `${id}-${hl}` : undefined}
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => edit(e.currentTarget.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") (e.preventDefault(), finish("commit", resolved(), e.shiftKey ? -1 : 1, 0));
          else if (e.key === "Tab") (e.preventDefault(), finish("commit", resolved(), 0, e.shiftKey ? -1 : 1));
          else if (e.key === "Escape") (e.preventDefault(), finish("cancel", p.initial, 0, 0));
          else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && shown.length) {
            e.preventDefault();
            setOpen(true);
            const next = e.key === "ArrowDown" ? (hl + 1) % shown.length : (hl - 1 + shown.length) % shown.length;
            setHl(next);
            p.onText(shown[next]!.value);
          }
        }}
        onBlur={() => {
          // Clicking away keeps what was typed when it can be used; otherwise the box stays, marked, until it is fixed.
          if (!p.error) finish("blur", resolved(), 0, 0);
        }}
      />
      {open && shown.length && box ? (
        <ul
          ref={listRef}
          id={id}
          class="sheet-options"
          role="listbox"
          aria-label={`${p.label}: suggestions`}
          style={{ left: `${box.left}px`, top: `${box.bottom}px`, minWidth: `${box.width}px` }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {shown.map((s, i) => (
            <li key={s.value} id={`${id}-${i}`} role="option" aria-selected={i === hl} class={i === hl ? "on" : ""} onClick={() => finish("commit", s.value, 0, 0)}>
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
