// SPDX-License-Identifier: GPL-3.0-or-later
/** Small, dependency-free UI kit. Fields report codec errors back to the user instead of throwing. */
import { type ComponentChildren, type JSX, createContext } from "preact";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { draftFor, formatMHz, parseIntIn, parseMHz } from "../lib/numbers";
import { FIX_FIRST, Validity } from "../lib/validity";

/** Handlers return an error message to show under the field, or null/undefined when applied. */
export type Commit<T> = (value: T) => string | null | undefined | void;

// ------------------------------------------------------------------ icons

const svg = (d: string, extra?: JSX.Element) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={d} />
    {extra}
  </svg>
);
export const Icon = {
  open: () => svg("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"),
  save: () => svg("M5 3h11l3 3v15H5z M8 3v5h7V3 M8 21v-7h8v7"),
  radio: () => svg("M4 9h16v11H4z M8 9l8-6 M8 14h2 M8 17h8"),
  write: () => svg("M12 20V6 M6 12l6-6 6 6 M5 20h14"),
  remote: () => svg("M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M9 7h6 M9.5 12h.01 M14.5 12h.01 M9.5 16.5h.01 M14.5 16.5h.01"),
  install: () => svg("M12 3v12 M7 10l5 5 5-5 M5 20h14"),
  undo: () => svg("M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3"),
  redo: () => svg("M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3"),
  sun: () => svg("M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6l1.4 1.4 M17 17l1.4 1.4 M18.4 5.6L17 7 M7 17l-1.4 1.4", <circle cx="12" cy="12" r="4" />),
  moon: () => svg("M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"),
  folders: () => svg("M3 9a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M7 8V5a1 1 0 0 1 1-1h3l2 2h7a1 1 0 0 1 1 1v8h-4"),
  edit: () => svg("M4 20h4L19 9l-4-4L4 16z M14 6l4 4"),
  lock: () => svg("M6 11h12v9H6z M8 11V8a4 4 0 0 1 8 0v3"),
  logo: () => (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
      <path d="M6 20a10 10 0 0 1 20 0 M10 20a6 6 0 0 1 12 0" />
      <circle cx="16" cy="20" r="1.8" fill="currentColor" />
      <path d="M16 22v6" />
    </svg>
  ),
};

// ------------------------------------------------------------------ toasts

type Toast = { id: number; text: string; kind: "info" | "error" };
let toasts: Toast[] = [];
let nextToast = 1;
const toastListeners = new Set<() => void>();

export function toast(text: string, kind: Toast["kind"] = "info"): void {
  const t = { id: nextToast++, text, kind };
  toasts = [...toasts, t];
  toastListeners.forEach((l) => l());
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    toastListeners.forEach((l) => l());
  }, kind === "error" ? 7000 : 3500);
}

export function Toasts() {
  const [, setN] = useState(0);
  useEffect(() => {
    const l = () => setN((n) => n + 1);
    toastListeners.add(l);
    return () => void toastListeners.delete(l);
  }, []);
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} class={`toast ${t.kind === "error" ? "error" : ""}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ buttons, pills

export function Button(props: {
  children?: ComponentChildren;
  onClick?: () => void;
  variant?: "primary" | "danger" | "ghost";
  small?: boolean;
  icon?: JSX.Element;
  disabled?: boolean;
  title?: string;
  class?: string;
  type?: "button" | "submit";
  "aria-label"?: string;
  /** for a button that shows what is open: true draws it as selected */
  "aria-pressed"?: boolean;
}) {
  const cls = ["btn", props.variant ?? "", props.small ? "small" : "", props.icon && !props.children ? "icon" : "", props.class ?? ""].join(" ").trim();
  return (
    <button type={props.type ?? "button"} class={cls} onClick={props.onClick} disabled={props.disabled} title={props.title} aria-label={props["aria-label"]} aria-pressed={props["aria-pressed"]}>
      {props.icon}
      {props.children}
    </button>
  );
}

export const Pill = (p: { kind?: "accent" | "warn" | "error" | "ok" | "info"; children: ComponentChildren; title?: string }) => (
  <span class={`pill ${p.kind ?? ""}`} title={p.title}>
    {p.children}
  </span>
);

// ------------------------------------------------------------------ forms

/** The form that the fields inside report to; null where entries do not count (a section that is switched off). */
export const FormContext = createContext<Validity | null>(null);

/** True while any field of `form` holds an entry that cannot be used. */
export function useInvalid(form: Validity | null): boolean {
  const [, setN] = useState(0);
  useLayoutEffect(() => {
    if (!form) return;
    const off = form.subscribe(() => setN((n) => n + 1));
    setN((n) => n + 1); // fields inside may have reported before this ran
    return off;
  }, [form]);
  return form !== null && !form.ok;
}

/** A button that saves or applies a form: off while any of its fields holds an entry that cannot be used. */
export function SubmitButton(props: Parameters<typeof Button>[0]) {
  const form = useContext(FormContext);
  const invalid = useInvalid(form);
  return <Button {...props} disabled={props.disabled || invalid} title={invalid ? FIX_FIRST : props.title} onClick={() => (form?.ok ?? true) && props.onClick?.()} />;
}

function FormNote() {
  const invalid = useInvalid(useContext(FormContext));
  return invalid ? (
    <span class="form-note" role="status">
      {FIX_FIRST}
    </span>
  ) : null;
}

// ------------------------------------------------------------------ modal

export function Modal(props: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  footer?: ComponentChildren;
  size?: "narrow" | "large";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const form = useMemo(() => new Validity(), []);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button.primary");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        props.onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div class="scrim">
      <div class={`modal ${props.size ?? ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <header>
          <h2 id={titleId}>{props.title}</h2>
          <Button variant="ghost" small onClick={props.onClose} aria-label="Close">
            ✕
          </Button>
        </header>
        <FormContext.Provider value={form}>
          <div class="body">{props.children}</div>
          {props.footer ? (
            <footer>
              <FormNote />
              {props.footer}
            </footer>
          ) : null}
        </FormContext.Provider>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ fields

export function Field(props: { label: string; id: string; hint?: ComponentChildren; error?: string | null; children: ComponentChildren; class?: string; hideLabel?: boolean }) {
  return (
    <div class={`field ${props.class ?? ""}`}>
      <label for={props.id} class={props.hideLabel ? "sr-only" : ""}>
        {props.label}
      </label>
      {props.children}
      {props.error ? (
        <span class="error" role="alert">
          {props.error}
        </span>
      ) : props.hint ? (
        <span class="hint">{props.hint}</span>
      ) : null}
    </div>
  );
}

/**
 * The text of an input box. `read` is needed when the box shows a value in a different form from what may
 * be typed. An entry with an error stays in the box, and is reported to the form unless the box is disabled.
 */
export function useDraft<T>(value: T, show: (v: T) => string, read?: (text: string) => T | undefined, disabled?: boolean) {
  const [draft, setDraft] = useState(show(value));
  const [err, setErr] = useState<string | null>(null);
  const form = useContext(FormContext);
  const field = useRef({}).current;
  const invalid = err !== null && !disabled;
  useLayoutEffect(() => {
    form?.mark(field, invalid);
    return () => form?.mark(field, false);
  }, [form, invalid]);
  // A layout effect, so that it has run before the next keystroke arrives.
  useLayoutEffect(() => {
    setDraft((now) => draftFor(now, value, show, read));
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return { draft, setDraft, err, setErr, reset: () => (setDraft(show(value)), setErr(null)) };
}

export function TextInput(props: {
  label: string;
  value: string;
  onChange: Commit<string>;
  maxLength?: number;
  mono?: boolean;
  hint?: ComponentChildren;
  disabled?: boolean;
  placeholder?: string;
  title?: string;
  class?: string;
  hideLabel?: boolean;
  /** For a formatted value such as padded hex: the form typed text takes as a value. */
  normalize?: (text: string) => string;
}) {
  const id = useId();
  const d = useDraft(props.value, (v) => v, props.normalize, props.disabled);
  return (
    <Field label={props.label} id={id} hint={props.hint} error={d.err} class={props.class} hideLabel={props.hideLabel}>
      <input
        id={id}
        class={`input ${props.mono ? "mono" : ""} ${d.err ? "invalid" : ""}`}
        type="text"
        value={d.draft}
        maxLength={props.maxLength}
        disabled={props.disabled}
        placeholder={props.placeholder}
        title={props.title}
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => {
          const v = e.currentTarget.value;
          d.setDraft(v);
          d.setErr(props.onChange(v) ?? null);
        }}
        onBlur={() => props.normalize && !d.err && d.reset()}
      />
    </Field>
  );
}

export function NumberInput(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: Commit<number>;
  unit?: string;
  hint?: ComponentChildren;
  disabled?: boolean;
  title?: string;
  class?: string;
}) {
  const id = useId();
  const d = useDraft(
    props.value,
    String,
    (text) => {
      const p = parseIntIn(text, props.min, props.max);
      return p.ok ? p.value : undefined;
    },
    props.disabled,
  );
  return (
    <Field label={props.label} id={id} hint={props.hint ?? `${props.min}–${props.max}`} error={d.err} class={props.class}>
      <div class="input-wrap">
        <input
          id={id}
          class={`input mono ${d.err ? "invalid" : ""}`}
          type="text"
          inputMode="numeric"
          value={d.draft}
          disabled={props.disabled}
          title={props.title}
          autocomplete="off"
          onInput={(e) => {
            const v = e.currentTarget.value;
            d.setDraft(v);
            const p = parseIntIn(v, props.min, props.max);
            d.setErr(p.ok ? (props.onChange(p.value) ?? null) : p.error);
          }}
          onBlur={() => !d.err && d.reset()}
        />
        {props.unit ? <span class="unit">{props.unit}</span> : null}
      </div>
    </Field>
  );
}

/** Frequency in MHz; the value is Hz. */
export function MHzInput(props: { label: string; hz: number; onChange: Commit<number>; hint?: ComponentChildren; disabled?: boolean; allowBlank?: boolean; class?: string }) {
  const id = useId();
  const show = (hz: number) => (hz === 0 && props.allowBlank ? "" : formatMHz(hz));
  const d = useDraft(
    props.hz,
    show,
    (text) => {
      if (props.allowBlank && text.trim() === "") return 0;
      const p = parseMHz(text);
      return p.ok ? p.value : undefined;
    },
    props.disabled,
  );
  return (
    <Field label={props.label} id={id} hint={props.hint} error={d.err} class={props.class}>
      <div class="input-wrap">
        <input
          id={id}
          class={`input mono ${d.err ? "invalid" : ""}`}
          type="text"
          inputMode="decimal"
          value={d.draft}
          disabled={props.disabled}
          title={`${props.hz} Hz`}
          autocomplete="off"
          onInput={(e) => {
            const v = e.currentTarget.value;
            d.setDraft(v);
            if (props.allowBlank && v.trim() === "") return void d.setErr(props.onChange(0) ?? null);
            const p = parseMHz(v);
            d.setErr(p.ok ? (props.onChange(p.value) ?? null) : p.error);
          }}
          onBlur={() => !d.err && d.reset()}
        />
        <span class="unit">MHz</span>
      </div>
    </Field>
  );
}

export function Select<T extends string | number>(props: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
  onChange: Commit<T>;
  hint?: ComponentChildren;
  disabled?: boolean;
  title?: string;
  class?: string;
}) {
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  const byString = useMemo(() => new Map(props.options.map((o) => [String(o.value), o.value])), [props.options]);
  const known = byString.has(String(props.value));
  return (
    <Field label={props.label} id={id} hint={props.hint} error={err} class={props.class}>
      <select
        id={id}
        class="input"
        disabled={props.disabled}
        title={props.title}
        value={String(props.value)}
        onChange={(e) => {
          const v = byString.get(e.currentTarget.value);
          if (v !== undefined) setErr(props.onChange(v) ?? null);
        }}
      >
        {!known ? <option value={String(props.value)}>{`#${props.value} (unknown)`}</option> : null}
        {props.options.map((o) => (
          <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/**
 * A dropdown whose options carry a color dot (for the LED color presets, where a native <select>
 * cannot show the color). Keyboard: Up/Down/Home/End move, Enter or Space picks, Escape closes
 * (without closing the dialog around it).
 */
export function ColorSelect(props: {
  label: string;
  value: number;
  options: ReadonlyArray<{ value: number; label: string; color: string }>;
  onChange: Commit<number>;
  hint?: ComponentChildren;
  disabled?: boolean;
  class?: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const idx = props.options.findIndex((o) => o.value === props.value);
  const cur = props.options[idx];

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  const show = () => {
    setActive(Math.max(0, idx));
    setOpen(true);
  };
  const pick = (v: number) => {
    setErr(props.onChange(v) ?? null);
    setOpen(false);
    root.current?.querySelector("button")?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const last = props.options.length - 1;
    const move = (to: number) => (e.preventDefault(), open ? setActive(Math.max(0, Math.min(last, to))) : show());
    if (e.key === "ArrowDown") move(active + 1);
    else if (e.key === "ArrowUp") move(active - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(last);
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open ? pick(props.options[active]!.value) : show();
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Tab") setOpen(false);
  };

  return (
    <Field label={props.label} id={id} hint={props.hint} error={err} class={props.class}>
      <div class="colorselect" ref={root}>
        <button
          type="button"
          id={id}
          class="input cs-button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={open ? `${id}-o${active}` : undefined}
          disabled={props.disabled}
          onClick={() => (open ? setOpen(false) : show())}
          onKeyDown={onKey}
        >
          {cur ? <span class="dot" style={`background:${cur.color}`} /> : <span class="dot none" />}
          <span class="grow">{cur ? cur.label : `#${props.value} (unknown)`}</span>
          <span class="caret" aria-hidden="true">
            ▾
          </span>
        </button>
        {open ? (
          <ul class="cs-list" role="listbox" id={`${id}-list`} aria-label={props.label}>
            {props.options.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-o${i}`}
                role="option"
                aria-selected={o.value === props.value}
                class={i === active ? "active" : ""}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o.value)}
              >
                <span class="dot" style={`background:${o.color}`} />
                <span>{o.label}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Field>
  );
}

export function Check(props: { label: string; checked: boolean; onChange: Commit<boolean>; hint?: ComponentChildren; disabled?: boolean; title?: string }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      <label class="check" title={props.title}>
        <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(e) => setErr(props.onChange(e.currentTarget.checked) ?? null)} />
        <span class="text">
          <span>{props.label}</span>
          {props.hint ? <span class="hint">{props.hint}</span> : null}
        </span>
      </label>
      {err ? <span class="error small">{err}</span> : null}
    </div>
  );
}

/** A small row of mutually exclusive choices (native radios, so the arrow keys work). `value` may be none of them. */
export function Segmented<T extends string>(props: {
  label: string;
  value: T | null;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  hint?: ComponentChildren;
}) {
  const name = useId();
  return (
    <div class="field" role="radiogroup" aria-label={props.label}>
      <span class="label">{props.label}</span>
      <div class="segmented">
        {props.options.map((o) => (
          <label key={o.value} class={props.value === o.value ? "on" : ""}>
            <input type="radio" name={name} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {props.hint ? <span class="hint">{props.hint}</span> : null}
    </div>
  );
}

/**
 * `off` is the reason a section does not apply right now (shown instead of the note). Its controls are
 * then grayed out and cannot be used, but still show their values.
 */
export function Section(props: { title: string; children: ComponentChildren; note?: ComponentChildren; class?: string; off?: string }) {
  return (
    <section class={`section ${props.off ? "off" : ""} ${props.class ?? ""}`}>
      <h3>{props.title}</h3>
      {props.off || props.note ? <p class="small muted">{props.off ?? props.note}</p> : null}
      {props.off ? (
        <FormContext.Provider value={null}>
          <fieldset class="group" disabled>
            {props.children}
          </fieldset>
        </FormContext.Provider>
      ) : (
        props.children
      )}
    </section>
  );
}

/** Scan list membership: lists 1-20 plus Favorites and Skywarn. */
export function ListsPicker(props: {
  lists: number[];
  favorites: boolean;
  skywarn: boolean;
  names?: string[];
  onChange: (next: { lists: number[]; favorites: boolean; skywarn: boolean }) => void;
}) {
  const set = new Set(props.lists);
  const toggle = (n: number, on: boolean) => {
    const s = new Set(set);
    on ? s.add(n) : s.delete(n);
    props.onChange({ lists: [...s].sort((a, b) => a - b), favorites: props.favorites, skywarn: props.skywarn });
  };
  return (
    <div class="lists-grid" role="group" aria-label="Scan lists">
      {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
        <label class="check" key={n} title={props.names?.[n - 1] ?? `Scan list ${n}`}>
          <input type="checkbox" checked={set.has(n)} onChange={(e) => toggle(n, e.currentTarget.checked)} />
          <span class="text">{String(n).padStart(2, "0")}</span>
        </label>
      ))}
      <label class="check">
        <input type="checkbox" checked={props.favorites} onChange={(e) => props.onChange({ lists: props.lists, favorites: e.currentTarget.checked, skywarn: props.skywarn })} />
        <span class="text">Fav</span>
      </label>
      <label class="check">
        <input type="checkbox" checked={props.skywarn} onChange={(e) => props.onChange({ lists: props.lists, favorites: props.favorites, skywarn: e.currentTarget.checked })} />
        <span class="text">Sky</span>
      </label>
    </div>
  );
}

// ------------------------------------------------------------------ data table

export interface Column<T> {
  id: string;
  header: string;
  /** What to show. */
  cell: (row: T) => ComponentChildren;
  /** Plain text used for filtering; defaults to the cell when it is a string. */
  text?: (row: T) => string;
  /** Sort key; defaults to text. */
  sort?: (row: T) => string | number;
  num?: boolean;
  title?: (row: T) => string | undefined;
  wrap?: boolean;
}

export function DataTable<T>(props: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  onEdit?: (row: T) => void;
  filterPlaceholder?: string;
  empty: string;
  selectedKey?: string | number | null;
  /** Clicking a row selects it (for Duplicate and Delete). */
  onSelect?: (row: T) => void;
  /** Optional checkbox column for acting on several rows; `onCheck` gets the rows that changed. */
  checked?: ReadonlySet<string | number>;
  onCheck?: (rows: T[], on: boolean) => void;
  toolbar?: ComponentChildren;
  /** Label for the screen reader on the edit button. */
  editLabel?: (row: T) => string;
}) {
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | null>(null);
  const textOf = (c: Column<T>, r: T): string => (c.text ? c.text(r) : (() => { const v = c.cell(r); return typeof v === "string" || typeof v === "number" ? String(v) : ""; })());
  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    let out = f ? props.rows.filter((r) => props.columns.some((c) => textOf(c, r).toLowerCase().includes(f))) : props.rows;
    if (sort) {
      const col = props.columns.find((c) => c.id === sort.id);
      if (col) {
        const key = (r: T) => (col.sort ? col.sort(r) : textOf(col, r));
        out = [...out].sort((a, b) => {
          const x = key(a);
          const y = key(b);
          return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.rows, filter, sort]);
  return (
    <div class="stack" style="display:flex;flex-direction:column;gap:0.6rem">
      <div class="toolbar">
        <input class="input" type="search" placeholder={props.filterPlaceholder ?? "Filter"} aria-label="Filter" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
        <span class="muted small">{filter ? `${rows.length} of ${props.rows.length}` : `${props.rows.length} shown`}</span>
        <span class="grow" />
        {props.toolbar}
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr>
              {props.onEdit ? <th class="actions" scope="col"><span class="sr-only">Edit</span></th> : null}
              {props.onCheck ? (
                <th class="actions" scope="col">
                  <input
                    type="checkbox"
                    aria-label="Select all shown rows"
                    disabled={rows.length === 0}
                    checked={rows.length > 0 && rows.every((r) => props.checked?.has(props.rowKey(r)))}
                    onChange={(e) => props.onCheck!(rows, e.currentTarget.checked)}
                  />
                </th>
              ) : null}
              {props.columns.map((c) => (
                <th key={c.id} scope="col" class={c.num ? "num" : ""} aria-sort={sort?.id === c.id ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  <button type="button" onClick={() => setSort((s) => (s?.id === c.id ? (s.dir === 1 ? { id: c.id, dir: -1 } : null) : { id: c.id, dir: 1 }))}>
                    {c.header}
                    {sort?.id === c.id ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td class="empty" colSpan={props.columns.length + 2}>
                  {props.empty}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={props.rowKey(r)} class={props.selectedKey === props.rowKey(r) ? "selected" : ""} aria-selected={props.onSelect ? props.selectedKey === props.rowKey(r) : undefined} onClick={() => props.onSelect?.(r)} onDblClick={() => props.onEdit?.(r)}>
                  {props.onEdit ? (
                    <td class="actions">
                      <Button small variant="ghost" icon={Icon.edit()} onClick={() => props.onEdit!(r)} aria-label={props.editLabel?.(r) ?? "Edit"} title="Edit" />
                    </td>
                  ) : null}
                  {props.onCheck ? (
                    <td class="actions" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label="Select row" checked={!!props.checked?.has(props.rowKey(r))} onChange={(e) => props.onCheck!([r], e.currentTarget.checked)} />
                    </td>
                  ) : null}
                  {props.columns.map((c) => (
                    <td key={c.id} class={`${c.num ? "num mono" : ""} ${c.wrap ? "wrap" : ""}`} title={c.title?.(r)}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ misc

export function useTheme(): [string, () => void] {
  const [mode, setMode] = useState<string>(() => localStorage.getItem("openpsr-theme") ?? "auto");
  useEffect(() => {
    const root = document.documentElement;
    if (mode === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", mode);
    localStorage.setItem("openpsr-theme", mode);
  }, [mode]);
  const dark = mode === "dark" || (mode === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  return [dark ? "dark" : "light", () => setMode(dark ? "light" : "dark")];
}

/** A yes/no question before something destructive. Everything can be undone, and the text says so. */
export function ConfirmDialog(props: { title: string; children: ComponentChildren; confirmLabel: string; onConfirm: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Modal
      title={props.title}
      size="narrow"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant={props.danger ? "danger" : "primary"} onClick={props.onConfirm}>
            {props.confirmLabel}
          </Button>
        </>
      }
    >
      {props.children}
    </Modal>
  );
}
