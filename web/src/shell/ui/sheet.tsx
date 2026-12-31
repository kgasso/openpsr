// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The box that opens in a table cell for spreadsheet-style editing: a text box, with a list of suggestions
 * that narrows as you type where the cell has them. The table that hosts it (DataTable, in kit.tsx) owns
 * which cell is open, what happens when it is done, and what is shown when the text cannot be used.
 */
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Suggestion, matching } from "../lib/suggest";

/** What a cell's popover editor is given. The text is a draft: nothing is saved until `apply`. */
export interface PopoverProps<T> {
  row: T;
  /** The draft, in the same plain text the cell copies and pastes. */
  text: string;
  /** Replaces the draft. */
  onText: (text: string) => void;
  /** Why the draft cannot be used, or null. */
  error: string | null;
}

/** How a cell's editor can be used: what it opens with, and what it suggests. */
export interface CellEditor<T> {
  /** For a cell with several settings: a small editor that opens under it in place of the text box. */
  popover?: (p: PopoverProps<T>) => ComponentChildren;
  /** With `popover`: typing a character opens it with that text as the draft (otherwise only Enter, F2, Space or a double-click do). */
  typeSeeds?: boolean;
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

/**
 * How Enter on the bottom row starts another entry. The new row is blank and is only on the screen: `add` makes the
 * object when its first cell gets a value, so a row that is left blank leaves nothing behind.
 */
export interface NewRows<T> {
  /** A row with the settings a new object starts with. `like` is the row it follows, if there is one. */
  blank: (like: T | null) => T;
  /** What the row would be, in words: "channel". */
  what: (row: T) => string;
  /** Adds the object with these cells filled in, as one undo step. Returns its row key, or why it was refused. */
  add: (row: T, edits: SheetEdit<T>[]) => { key: string | number } | { error: string };
}

/** What a table needs to let its cells be typed into. */
export interface SheetProps<T> {
  /** Applies the edits as one undo step. Returns why they were refused, or null when they were applied. */
  commit: (edits: SheetEdit<T>[]) => string | null;
  /** Why the text cannot go in the cell, or null when it can. Called as the text is typed. */
  check: (row: T, col: string, text: string) => string | null;
  /** Called when the ? key asks for the list of keyboard shortcuts. */
  onHelp?: () => void;
  /** Lets Enter on the bottom row start a new one; omit for a table whose rows are made another way. */
  newRows?: NewRows<T>;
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

/** The most of the suggestion list to show at once, in pixels; the rest scrolls. */
const LIST_MAX = 224;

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
    setBox((b) => (b && b.left === r.left && b.top === r.top && b.bottom === r.bottom && b.width === r.width ? b : r));
  });
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [hl, open]);

  // Under the box, or above it where that leaves more to see (a cell near the bottom of the window).
  const below = box ? innerHeight - box.bottom - 8 : 0;
  const above = box ? box.top - 8 : 0;
  const up = below < LIST_MAX && above > below;
  const place = !box ? {} : up ? { bottom: `${innerHeight - box.top}px`, maxHeight: `${Math.min(LIST_MAX, above)}px` } : { top: `${box.bottom}px`, maxHeight: `${Math.min(LIST_MAX, below)}px` };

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
          style={{ left: `${box.left}px`, minWidth: `${box.width}px`, ...place }}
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

export interface SheetPopoverProps {
  label: string;
  /** Why the draft cannot be saved; Enter and a click elsewhere then leave the editor open. */
  error: string | null;
  /**
   * `commit` saves the draft, `cancel` drops it, `blur` is a click or Tab elsewhere. `enter` says the Enter key did it,
   * not the Apply button. Returns false when the draft was refused.
   */
  onDone: (how: "commit" | "cancel" | "blur", enter: boolean) => boolean | void;
  children: ComponentChildren;
}

/**
 * A small editor under a table cell, for a cell that holds several settings. It lives inside the cell it edits,
 * is placed from that cell, and closes the way the text box does: Enter saves, Esc drops, clicking elsewhere saves.
 */
export function SheetPopover(p: SheetPopoverProps) {
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // The listeners below are set up once; they read the latest props through this.
  const latest = useRef(p);
  latest.current = p;
  const finish = (how: "commit" | "cancel" | "blur", enter = false) => {
    if (done.current) return;
    done.current = latest.current.onDone(how, enter) !== false;
  };

  // Focus goes in once it is placed and shown: a hidden element cannot take it.
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (!pos || focused.current) return;
    focused.current = true;
    const el = root.current!;
    el.querySelector<HTMLElement>("input[type=text], textarea, input, select, button")?.focus({ preventScroll: true });
    el.querySelector<HTMLInputElement | HTMLTextAreaElement>("input[type=text], textarea")?.select();
  }, [pos]);
  // Where it goes follows the cell; the state changes only when the place does, or this would not settle.
  useLayoutEffect(() => {
    const el = root.current!;
    const cell = el.closest("td")!.getBoundingClientRect();
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    let top = cell.bottom + 4;
    if (top + h > innerHeight - 8 && cell.top - h - 4 > 8) top = cell.top - h - 4;
    // With no room on either side (a phone), it covers the cell but stays whole, so Apply and Cancel can be reached.
    top = Math.max(8, Math.min(top, innerHeight - h - 8));
    const left = Math.max(8, Math.min(cell.left, innerWidth - w - 8));
    setPos((q) => (q && q.left === left && q.top === top ? q : { left, top }));
  });
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node) && !latest.current.error) finish("blur");
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  return (
    <div
      ref={root}
      class="sheet-pop"
      // Focusable, so that a click on its text or a label lands focus on the popover itself; with nothing focusable
      // inside, focus would go to the table, which reads as leaving the popover and closes it.
      tabIndex={-1}
      role="dialog"
      aria-label={p.label}
      style={{ left: `${pos?.left ?? 0}px`, top: `${pos?.top ?? 0}px`, visibility: pos ? "visible" : "hidden" }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") (e.preventDefault(), finish("cancel"));
        else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) (e.preventDefault(), finish("commit", !e.shiftKey));
      }}
      onFocusOut={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !root.current?.contains(to) && !latest.current.error) finish("blur");
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {p.children}
      <div class="sheet-pop-foot">
        <span class="muted small grow">
          <kbd>Enter</kbd> applies, <kbd>Esc</kbd> cancels
        </span>
        <button type="button" class="btn small" onClick={() => finish("cancel")}>
          Cancel
        </button>
        <button type="button" class="btn small primary" onClick={() => finish("commit")}>
          Apply
        </button>
      </div>
    </div>
  );
}
