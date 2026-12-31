// SPDX-License-Identifier: GPL-3.0-or-later
/** Small, dependency-free UI kit. Fields report codec errors back to the user instead of throwing. */
import { type ComponentChildren, type JSX, createContext } from "preact";
import { getPref, setPref } from "../lib/prefs";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { draftFor, formatMHz, parseIntIn, parseMHz } from "../lib/numbers";
import { FIX_FIRST, Validity } from "../lib/validity";
import { onMac } from "../lib/keys";
import { type CellEditor, SheetEditor, SheetPopover, type SheetProps } from "./sheet";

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

type Toast = { id: number; text: string; kind: "info" | "warn" | "error" };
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
  }, kind === "info" ? 3500 : kind === "warn" ? 10000 : 7000);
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
        <div key={t.id} class={`toast ${t.kind === "info" ? "" : t.kind}`}>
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
  "aria-haspopup"?: "menu";
  "aria-expanded"?: boolean;
}) {
  const cls = ["btn", props.variant ?? "", props.small ? "small" : "", props.icon && !props.children ? "icon" : "", props.class ?? ""].join(" ").trim();
  return (
    <button type={props.type ?? "button"} class={cls} onClick={props.onClick} disabled={props.disabled} title={props.title} aria-label={props["aria-label"]} aria-pressed={props["aria-pressed"]} aria-haspopup={props["aria-haspopup"]} aria-expanded={props["aria-expanded"]}>
      {props.icon}
      {props.children}
    </button>
  );
}

/** A button that opens a short list of commands, closed by a click elsewhere or Esc. */
export function MenuButton(props: {
  label: string;
  title?: string;
  small?: boolean;
  icon?: JSX.Element;
  disabled?: boolean;
  /** The list lines up with the button's right edge, for a button at the right of the page. */
  right?: boolean;
  items: ReadonlyArray<{ label: string; hint?: string; onClick: () => void; disabled?: boolean; title?: string }>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const button = () => ref.current?.querySelector<HTMLElement>("button[aria-haspopup]");
  /** The arrow key that opened the menu, which then puts the focus on a command once the list is there. */
  const opening = useRef<string | null>(null);
  /** Moves the focus among the commands that can be used. */
  const go = (key: string) => {
    const items = [...ref.current!.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = key === "Home" ? 0 : key === "End" ? items.length - 1 : key === "ArrowDown" ? at + 1 : at < 0 ? items.length - 1 : at - 1;
    items[(to + items.length) % items.length]!.focus();
  };
  useLayoutEffect(() => {
    if (open && opening.current) go(opening.current);
    opening.current = null;
  }, [open]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button()?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key) && !(open && ["Home", "End"].includes(e.key))) return;
    e.preventDefault();
    if (open) return go(e.key);
    opening.current = e.key;
    setOpen(true);
  };
  return (
    <div
      class={`menu ${props.right ? "right" : ""}`}
      ref={ref}
      onKeyDown={onKeyDown}
      onFocusOut={(e) => {
        // Tab went on to something else on the page
        const to = e.relatedTarget as Node | null;
        if (to && !ref.current?.contains(to)) setOpen(false);
      }}
    >
      <Button small={props.small} icon={props.icon} disabled={props.disabled} title={props.title} aria-haspopup="menu" aria-expanded={open && !props.disabled} onClick={() => setOpen((o) => !o)}>
        {props.label} ▾
      </Button>
      {open && !props.disabled ? (
        <div class="menu-list" role="menu">
          {props.items.map((i) => (
            <button key={i.label} type="button" role="menuitem" disabled={i.disabled} title={i.title} onClick={() => (setOpen(false), button()?.focus(), i.onClick())}>
              {i.label}
              {i.hint ? <small>{i.hint}</small> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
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

/** What Tab stops at inside `root`, in order. Of a group of radio buttons only the chosen one is a stop. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, iframe, [tabindex]")].filter((el) => {
    if (el.tabIndex < 0 || el.matches(":disabled") || !el.getClientRects().length) return false;
    if (!(el instanceof HTMLInputElement) || el.type !== "radio" || el.checked || !el.name) return true;
    return ![...root.querySelectorAll<HTMLInputElement>("input[type=radio]")].some((r) => r.name === el.name && r.checked);
  });
}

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
  // Before the dialog is drawn, so that what is typed right after a shortcut opened it lands in it.
  useLayoutEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const root = ref.current!;
    (tabStops(root).find((el) => el.matches("input, select, textarea, button.primary")) ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        props.onClose();
      }
      if (e.key !== "Tab" || e.defaultPrevented) return;
      // Tab goes round inside the dialog: the page behind it cannot be used while it is open.
      const stops = tabStops(root);
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const leaving = !root.contains(document.activeElement) || (e.shiftKey ? at === 0 || document.activeElement === root : at === stops.length - 1);
      if (!leaving) return;
      e.preventDefault();
      (stops[e.shiftKey ? stops.length - 1 : 0] ?? root).focus();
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
      <div class={`modal ${props.size ?? ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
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
  /** The label is shown beside the choices, not above them. */
  inline?: boolean;
}) {
  const name = useId();
  return (
    <div class={`field ${props.inline ? "inline" : ""}`} role="radiogroup" aria-label={props.label}>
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
  /** Lets the cell be typed into when the table has `sheet`. */
  editor?: CellEditor<T>;
}

type Key = string | number;

export function DataTable<T>(props: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  onEdit?: (row: T) => void;
  filterPlaceholder?: string;
  empty: string;
  selectedKey?: string | number | null;
  /** Scrolls to a row when `n` changes, clearing the filter if it hides the row (the Go to box). */
  reveal?: { key: string | number; n: number };
  /** Clicking a row selects it (for Duplicate and Delete). */
  onSelect?: (row: T) => void;
  /** Optional checkbox column for acting on several rows; `onCheck` gets the rows that changed. */
  checked?: ReadonlySet<string | number>;
  onCheck?: (rows: T[], on: boolean) => void;
  toolbar?: ComponentChildren;
  /** Label for the screen reader on the edit button. */
  editLabel?: (row: T) => string;
  /** Spreadsheet-style editing: the columns that have an `editor` can be typed into, and double-click edits a cell. */
  sheet?: SheetProps<T>;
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

  const body = useRef<HTMLTableSectionElement>(null);
  const revealed = useRef(0);
  useEffect(() => {
    const r = props.reveal;
    if (!r || revealed.current === r.n) return;
    if (!rows.some((x) => props.rowKey(x) === r.key)) {
      if (filter) setFilter("");
      return;
    }
    revealed.current = r.n;
    const tr = body.current?.querySelector<HTMLElement>(`tr[data-key="${r.key}"]`);
    tr?.scrollIntoView({ block: "center" });
    // The keyboard carries on from there: in the row's first cell, or on its edit button.
    const first = props.sheet && props.columns.find((c) => c.editor)?.id;
    if (first) {
      setCell({ key: r.key, col: first });
      setAnchor(r.key);
      runCol.current = first;
      wrap.current?.focus({ preventScroll: true });
    } else tr?.querySelector<HTMLElement>("td.actions button")?.focus({ preventScroll: true });
  }, [props.reveal?.n, rows]);

  // ---- spreadsheet-style editing
  const sheet = props.sheet;
  const editable = useMemo(() => props.columns.filter((c) => c.editor), [props.columns]);
  const [cell, setCell] = useState<{ key: Key; col: string } | null>(null);
  const [anchor, setAnchor] = useState<Key | null>(null);
  const [edit, setEdit] = useState<{ key: Key; col: string; typed: string | null; error: string | null; draft: string } | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const form = useContext(FormContext);
  const field = useRef({}).current;
  const bad = !!edit?.error;
  useLayoutEffect(() => {
    form?.mark(field, bad);
    return () => form?.mark(field, false);
  }, [form, bad]);
  useLayoutEffect(() => {
    if (refocus.current && !edit) {
      refocus.current = false;
      wrap.current?.focus({ preventScroll: true });
    }
  });
  // The cell you are on stays in view, scrolling only as far as it takes (the table itself never jumps).
  useLayoutEffect(() => {
    wrap.current?.querySelector("td.sheet-edit, td.sheet-cur")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [cell?.key, cell?.col, edit?.key, edit?.col]);
  useEffect(() => {
    if (!sheet) (setCell(null), setAnchor(null), setEdit(null), setNote(null));
  }, [!sheet]);

  // The blank row that Enter on the bottom row starts. It is there only while the cell in use is one of its own,
  // and is not in the data until a cell of it gets a value.
  const newRows = sheet?.newRows;
  const [blank, setBlank] = useState<{ row: T; key: Key; from: { key: Key; col: string } | null; n: number } | null>(null);
  const drafting = blank && newRows && (cell?.key === blank.key || edit?.key === blank.key) ? blank : null;
  const all = drafting ? [...rows, drafting.row] : rows;
  const isBlank = (r: T | undefined): boolean => !!drafting && r === drafting.row;
  /** The row last made from a blank one: Enter goes on to another new row from it, wherever it was put. */
  const made = useRef<Key | null>(null);
  /** The column last chosen other than by Tab; a new row starts there, as Enter after Tab does in a spreadsheet. */
  const runCol = useRef<string | null>(null);
  /** The cell that Esc left, for going back to it. */
  const left = useRef<{ key: Key; col: string } | null>(null);

  const at = (key: Key | null | undefined): number => (key == null ? -1 : all.findIndex((r) => props.rowKey(r) === key));
  const colOf = (id: string) => editable.findIndex((c) => c.id === id);
  const here = cell && at(cell.key) >= 0 ? cell : null;
  const range = here && anchor !== null && at(anchor) >= 0 ? ([Math.min(at(anchor), at(here.key)), Math.max(at(anchor), at(here.key))] as const) : null;
  const say = (text: string, isBad = false) => setNote({ text, bad: isBad });

  /**
   * The cell `dr` rows and `dc` columns away, among the cells that can be edited. With `wrapCols` (Tab), going past
   * the last column continues in the first column of the next row, and the other way round. Stops at the table's edges.
   */
  const targetOf = (key: Key, col: string, dr: number, dc: number, wrapCols = false): { key: Key; col: string } | null => {
    let r = at(key) + dr;
    let c = colOf(col) + dc;
    if (wrapCols) {
      if (c >= editable.length) (c = 0, r += 1);
      else if (c < 0) (c = editable.length - 1, r -= 1);
    }
    r = Math.max(0, Math.min(all.length - 1, r));
    c = Math.max(0, Math.min(editable.length - 1, c));
    const row = all[r];
    const target = editable[c];
    return row && target ? { key: props.rowKey(row), col: target.id } : null;
  };
  /** Selects a cell's row too, as a click does, for the commands that act on the selected row. */
  const selectRow = (key: Key) => {
    const row = rows.find((r) => props.rowKey(r) === key);
    if (row && props.selectedKey !== key) props.onSelect?.(row);
  };
  /** Moves the selected cell by rows and columns, staying among the cells that can be edited. */
  const moveFrom = (key: Key, col: string, dr: number, dc: number, extend = false, wrapCols = false) => {
    const t = targetOf(key, col, dr, dc, wrapCols);
    if (!t) return;
    if (!wrapCols) runCol.current = t.col;
    setCell(t);
    selectRow(t.key);
    if (!extend) setAnchor(t.key);
  };
  /** What a cell's popover opens holding: the character that opened it, or else the cell's own text. */
  const popoverDraft = (r: T, colId: string, typed: string | null): string => {
    const ed = props.columns.find((c) => c.id === colId)?.editor;
    return ed?.popover ? (typed ?? ed.initial(r)) : "";
  };
  const startEdit = (typed: string | null) => {
    if (!here || at(here.key) < 0) return;
    if (here.key !== drafting?.key && here.key !== made.current) made.current = null;
    setEdit({ key: here.key, col: here.col, typed, error: null, draft: popoverDraft(all[at(here.key)]!, here.col, typed) });
    say("Editing. Enter saves and edits the cell below, Tab saves and edits the next cell, Esc cancels.");
  };
  const rowAndEditor = (e: { key: Key; col: string }) => {
    const row = all[at(e.key)];
    const col = props.columns.find((c) => c.id === e.col);
    return row && col?.editor ? { row, col, editor: col.editor } : null;
  };
  /** Whether Enter on this row starts a new one: it is the bottom row, or was itself just added. */
  const startsNew = (key: Key): boolean => !!newRows && (key === drafting?.key || key === made.current || at(key) === rows.length - 1);
  /** Opens a blank row under the table, in the column the typing began in. */
  const openBlank = (from: { key: Key; col: string } | null): boolean => {
    if (!newRows) return false;
    const typable = (id: string | null | undefined) => editable.find((c) => c.id === id && !c.editor!.popover)?.id;
    const col = typable(runCol.current) ?? typable(from?.col) ?? editable.find((c) => !c.editor!.popover)?.id;
    if (!col) return false;
    let row: T;
    try {
      row = newRows.blank(from ? (all[at(from.key)] ?? rows[rows.length - 1] ?? null) : null);
    } catch (e) {
      // Such as no room left for another object: the cell just left stays selected.
      if (from) (setCell(from), setAnchor(from.key));
      setEdit(null);
      refocus.current = true;
      say(e instanceof Error ? e.message : String(e), true);
      return false;
    }
    const key = props.rowKey(row);
    setBlank({ row, key, from, n: (blank?.n ?? 0) + 1 });
    setCell({ key, col });
    setAnchor(key);
    setEdit({ key, col, typed: null, error: null, draft: "" });
    runCol.current = col;
    say(`New ${newRows.what(row)}. It is added once you type something; Esc leaves it out.`);
    return true;
  };
  /** Goes back from a blank row that was not used; a click that already chose another cell keeps it. */
  const closeBlank = () => {
    if (!drafting) return;
    const { key, from } = drafting;
    setEdit(null);
    setCell((c) => (c?.key === key ? from : c));
    setAnchor((a) => (a === key ? (from?.key ?? null) : a));
  };
  /** Makes the blank row an object with these cells filled in. Returns why not, or null; `made` then holds its key. */
  const addBlank = (edits: { row: T; col: string; text: string }[]): string | null => {
    const res = newRows!.add(drafting!.row, edits);
    if ("error" in res) return res.error;
    made.current = res.key;
    // A filter would hide the row that was just typed.
    if (filter) setFilter("");
    return null;
  };
  /** Ends editing. Returns false when the text was refused, so that the box stays open. */
  const finishEdit = (how: "commit" | "cancel" | "blur", text: string, dr: number, dc: number): boolean => {
    if (!edit || !sheet) return true;
    const found = rowAndEditor(edit);
    // Enter and Tab go on to the next cell and keep editing there, so it looks and works like the one just left.
    // At the edge of the table, where there is no next cell, the cell stays selected instead.
    const next = how === "commit" && (dr !== 0 || dc !== 0) ? targetOf(edit.key, edit.col, dr, dc, dc !== 0) : null;
    const moved = !!next && (next.key !== edit.key || next.col !== edit.col);
    const onBlank = !!drafting && edit.key === drafting.key;
    const goesNew = how === "commit" && dr === 1 && dc === 0 && startsNew(edit.key);
    const leave = () => {
      if (goesNew) return void openBlank({ key: edit.key, col: edit.col });
      if (moved && next) {
        if (dr !== 0) runCol.current = next.col;
        setCell(next);
        setAnchor(next.key);
        selectRow(next.key);
        // A cell with a popover is only selected on the way past, so that tabbing across a row does not open it.
        if (props.columns.find((c) => c.id === next.col)?.editor?.popover) {
          setEdit(null);
          refocus.current = true;
          return;
        }
        setEdit({ key: next.key, col: next.col, typed: null, error: null, draft: "" });
        return;
      }
      setEdit(null);
      if (how !== "blur") refocus.current = true;
    };
    if (onBlank && found) {
      const popup = !!found.editor.popover;
      const nothing = popup ? text === found.editor.initial(found.row) : !text.trim();
      if (how === "cancel" || nothing) {
        // Tab goes on through the blank row, and a cell with a small editor stays selected; otherwise it goes away.
        if (how === "commit" && dc !== 0 && next?.key === edit.key) leave();
        else if (popup && how !== "blur") {
          setEdit(null);
          refocus.current = true;
          say(`Nothing changed, so no ${newRows!.what(found.row)} was added yet.`);
        }
        else {
          closeBlank();
          if (how !== "blur") refocus.current = true;
          say(`No ${newRows!.what(found.row)} was added.`);
        }
        return true;
      }
      const no = sheet.check(found.row, edit.col, text) ?? addBlank([{ row: found.row, col: edit.col, text }]);
      if (no) {
        setEdit({ ...edit, error: no });
        say(`${no}${/[.!?]$/.test(no) ? "" : "."} Fix it, or press Esc to cancel.`, true);
        return false;
      }
      // It is a row of its own now, under its own key.
      const key = made.current!;
      const what = newRows!.what(found.row);
      if (goesNew) {
        if (openBlank({ key, col: edit.col })) say(`Added the ${what}. This is another new one; Esc leaves it out.`);
        return true;
      }
      const to = next && next.key !== edit.key ? next : { key, col: next?.col ?? edit.col };
      setCell((c) => (how === "blur" && c?.key !== edit.key ? c : to));
      setAnchor((a) => (how === "blur" && a !== edit.key ? a : to.key));
      if (moved && !props.columns.find((c) => c.id === to.col)?.editor?.popover) setEdit({ key: to.key, col: to.col, typed: null, error: null, draft: "" });
      else {
        setEdit(null);
        if (how !== "blur") refocus.current = true;
      }
      say(`Added the ${what}. Undo takes it back.`);
      return true;
    }
    if (!found || how === "cancel") {
      leave();
      if (how === "cancel") say("Canceled. Nothing changed.");
      return true;
    }
    if (text === found.editor.initial(found.row)) {
      leave();
      if (!goesNew) setNote(null);
      return true;
    }
    const why = sheet.check(found.row, edit.col, text) ?? sheet.commit([{ row: found.row, col: edit.col, text }]);
    if (why) {
      setEdit({ ...edit, error: why });
      say(`${why}${/[.!?]$/.test(why) ? "" : "."} Fix it, or press Esc to cancel.`, true);
      return false;
    }
    leave();
    if (!goesNew) say("Saved. Undo takes it back.");
    return true;
  };
  /** Applies several cells' text as one undo step, leaving out those that cannot be used. */
  const apply = (edits: { row: T; col: string; text: string }[], what: string) => {
    if (!sheet) return;
    const ok = edits.filter((e) => !sheet.check(e.row, e.col, e.text));
    const first = edits.map((e) => sheet.check(e.row, e.col, e.text)).find((x) => x);
    const adding = ok.some((e) => isBlank(e.row));
    const why = !ok.length ? null : adding ? addBlank(ok) : sheet.commit(ok);
    if (why) return say(why, true);
    if (adding && here) (setCell({ key: made.current!, col: here.col }), setAnchor(made.current));
    const left = edits.length - ok.length;
    say(ok.length ? `${what} ${ok.length} cell${ok.length === 1 ? "" : "s"}.${left ? ` ${left} left out: ${first}` : " Undo takes it back."}` : `Nothing changed. ${first ?? ""}`.trim(), !ok.length && !!first);
  };
  const rangeRows = (): T[] => (range ? all.slice(range[0], range[1] + 1) : here ? [all[at(here.key)]!] : []);
  const fillDown = () => {
    if (!here || !sheet) return;
    const ed = props.columns.find((c) => c.id === here.col)?.editor;
    const list = rangeRows();
    const from = list.length > 1 ? list[0]! : all[at(here.key) - 1];
    const to = list.length > 1 ? list.slice(1) : list;
    if (!ed || !from) return say("There is no cell above to copy from.", true);
    const text = ed.initial(from);
    apply(to.map((row) => ({ row, col: here.col, text })), "Filled");
  };
  const clearCells = () => {
    if (!here || here.key === drafting?.key) return;
    const ed = props.columns.find((c) => c.id === here.col)?.editor;
    if (ed?.clearTo === undefined) return say("This cell cannot be empty. Type a new value instead.", true);
    apply(rangeRows().map((row) => ({ row, col: here.col, text: ed.clearTo! })), "Cleared");
  };
  const paste = (text: string) => {
    if (!here) return;
    const lines = text.replace(/\r/g, "").split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    const edits: { row: T; col: string; text: string }[] = [];
    lines.forEach((line, i) =>
      line.split("\t").forEach((cellText, j) => {
        const row = all[at(here.key) + i];
        const col = editable[colOf(here.col) + j];
        if (row && col) edits.push({ row, col: col.id, text: cellText });
      }),
    );
    apply(edits, "Pasted");
  };

  /** The popover's draft changed: checked as it will be saved. */
  const setDraft = (r: T, colId: string, text: string) => {
    const why = sheet!.check(r, colId, text);
    setEdit((x) => (x ? { ...x, draft: text, error: why } : x));
    if (why) say(why, true);
    else setNote(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!sheet || edit) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    if (k === "?" && sheet.onHelp) return (e.preventDefault(), sheet.onHelp());
    if (e.target !== wrap.current) {
      // On a heading, checkbox or pencil inside the table: its own keys (Enter, Space, Tab) are left to it.
      if (!k.startsWith("Arrow") && !(mod && k.toLowerCase() === "d")) return;
      wrap.current?.focus({ preventScroll: true });
    }
    if (!here) {
      if (k === "Enter" && !props.rows.length && newRows) return (e.preventDefault(), void openBlank(null));
      if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "F2"].includes(k) && rows.length && editable.length) {
        e.preventDefault();
        // Back to the cell that Esc left, or else the first one.
        const back = left.current && at(left.current.key) >= 0 && colOf(left.current.col) >= 0 ? left.current : { key: props.rowKey(rows[0]!), col: editable[0]!.id };
        runCol.current = back.col;
        setCell(back);
        setAnchor(back.key);
        selectRow(back.key);
        setNote(null);
      }
      return;
    }
    if (mod && k.toLowerCase() === "d") return (e.preventDefault(), fillDown());
    if (k === "ArrowDown" || k === "ArrowUp") return (e.preventDefault(), moveFrom(here.key, here.col, k === "ArrowDown" ? 1 : -1, 0, e.shiftKey));
    if (k === "ArrowRight" || k === "ArrowLeft") return (e.preventDefault(), moveFrom(here.key, here.col, 0, k === "ArrowRight" ? 1 : -1));
    if (k === "Tab") {
      // Moves between cells; at the first or last cell it lets the browser carry on, so the table is never a trap.
      const t = targetOf(here.key, here.col, 0, e.shiftKey ? -1 : 1, true);
      if (!t || (t.key === here.key && t.col === here.col)) return;
      return (e.preventDefault(), moveFrom(here.key, here.col, 0, e.shiftKey ? -1 : 1, false, true));
    }
    if (k === "Enter" || k === "F2") return (e.preventDefault(), startEdit(null));
    if (k === "Delete" || k === "Backspace") return (e.preventDefault(), clearCells());
    if (k === "Escape") {
      if (drafting) return closeBlank();
      if (range && range[0] !== range[1]) return (setAnchor(here.key), setNote(null));
      // Out of the cells, so that Tab goes on through the rest of the page.
      left.current = here;
      setCell(null);
      setAnchor(null);
      return say("Left the cells. Tab goes on to the headings and row buttons, Shift+Tab to the toolbar; an arrow key goes back to the cell.");
    }
    const ed = props.columns.find((c) => c.id === here.col)?.editor;
    if (ed?.popover) {
      // Space opens a popover; a character does too where it can start the draft (the scan lists).
      if (k === " ") return (e.preventDefault(), startEdit(null));
      if (ed.typeSeeds && k.length === 1 && !mod && !e.altKey) return (e.preventDefault(), startEdit(k));
      return;
    }
    if (k.length === 1 && !mod && !e.altKey) (e.preventDefault(), startEdit(k));
  };

  const table = (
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
        <tbody ref={body}>
          {all.length === 0 ? (
            <tr>
              <td class="empty" colSpan={props.columns.length + 2}>
                {props.empty}
              </td>
            </tr>
          ) : (
            all.map((r, ri) => {
              const key = props.rowKey(r);
              const fresh = isBlank(r);
              // Each blank row gets its own key, so that the box of the last one is not taken over by the next.
              const id = fresh ? `new-${drafting!.n}` : key;
              const rowName = fresh ? "new row" : `row ${ri + 1}`;
              return (
                <tr
                  key={id}
                  data-key={fresh ? undefined : key}
                  class={fresh ? "sheet-new" : props.selectedKey === key ? "selected" : ""}
                  aria-selected={props.onSelect && !fresh ? props.selectedKey === key : undefined}
                  onClick={fresh ? undefined : () => props.onSelect?.(r)}
                  onDblClick={fresh ? undefined : () => props.onEdit?.(r)}
                >
                  {props.onEdit ? (
                    <td class="actions">
                      {fresh ? null : <Button small variant="ghost" icon={Icon.edit()} onClick={() => props.onEdit!(r)} aria-label={props.editLabel?.(r) ?? "Edit"} title="Edit" />}
                    </td>
                  ) : null}
                  {props.onCheck && fresh ? (
                    <td class="actions" />
                  ) : props.onCheck ? (
                    <td class="actions" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label="Select row" checked={!!props.checked?.has(key)} onChange={(e) => props.onCheck!([r], e.currentTarget.checked)} />
                    </td>
                  ) : null}
                  {props.columns.map((c) => {
                    const typable = !!sheet && !!c.editor;
                    const current = typable && here?.key === key && here.col === c.id;
                    const inRange = typable && !current && here?.col === c.id && range !== null && ri >= range[0] && ri <= range[1];
                    const open = typable && edit?.key === key && edit.col === c.id;
                    const popup = !!c.editor?.popover;
                    const cls = [c.num ? "num mono" : "", c.wrap ? "wrap" : "", typable ? "sheet" : "", current ? "sheet-cur" : "", inRange ? "sheet-range" : "", open && popup ? "sheet-cur" : open ? `sheet-edit ${edit!.error ? "bad" : ""}` : ""].filter(Boolean).join(" ");
                    return (
                      <td
                        key={c.id}
                        class={cls}
                        title={open || fresh ? undefined : c.title?.(r)}
                        onMouseDown={
                          typable
                            ? (e) => {
                                if (!edit) e.preventDefault();
                                runCol.current = c.id;
                                setCell({ key, col: c.id });
                                if (!e.shiftKey || here?.col !== c.id) setAnchor(key);
                                setNote(null);
                                if (!edit) wrap.current?.focus({ preventScroll: true });
                              }
                            : undefined
                        }
                        onDblClick={
                          typable
                            ? (e) => {
                                e.stopPropagation();
                                setCell({ key, col: c.id });
                                setAnchor(key);
                                if (!fresh && key !== made.current) made.current = null;
                                setEdit({ key, col: c.id, typed: null, error: null, draft: popoverDraft(r, c.id, null) });
                              }
                            : undefined
                        }
                      >
                        {open && c.editor!.popover ? (
                          <>
                            {fresh ? null : c.cell(r)}
                            <SheetPopover key={`${id}:${c.id}`} label={`${c.header}, ${rowName}`} error={edit!.error} onDone={(how, enter) => finishEdit(how, edit!.draft, enter && startsNew(key) ? 1 : 0, 0)}>
                              {c.editor!.popover({ row: r, text: edit!.draft, onText: (text) => setDraft(r, c.id, text), error: edit!.error })}
                            </SheetPopover>
                          </>
                        ) : open ? (
                          <SheetEditor
                            key={`${id}:${c.id}`}
                            label={`${c.header}, ${rowName}`}
                            initial={edit!.typed ?? (fresh ? "" : c.editor!.initial(r))}
                            typed={edit!.typed !== null}
                            suggestions={c.editor!.suggestions}
                            refine={c.editor!.refine}
                            num={c.num}
                            maxLength={c.editor!.maxLength}
                            error={edit!.error}
                            onText={(text) => {
                              const why = fresh && !text.trim() ? null : sheet!.check(r, c.id, text);
                              setEdit((x) => (x ? { ...x, error: why } : x));
                              if (why) say(why, true);
                              else setNote(null);
                            }}
                            onDone={finishEdit}
                          />
                        ) : fresh ? null : (
                          c.cell(r)
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div class="stack" style="display:flex;flex-direction:column;gap:0.6rem">
      <div class="toolbar">
        <input class="input" type="search" placeholder={props.filterPlaceholder ?? "Filter"} aria-label="Filter" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
        <span class="muted small">{filter ? `${rows.length} of ${props.rows.length}` : `${props.rows.length} shown`}</span>
        <span class="grow" />
        {props.toolbar}
      </div>
      {sheet ? (
        <>
          <div
            ref={wrap}
            class="sheet-wrap"
            tabIndex={0}
            aria-label={`Table you can type into. Arrow keys move between cells, Enter or typing edits one, Space opens the editor of a cell with several settings, Esc cancels, ${onMac() ? "Command" : "Ctrl"}+D fills down, question mark lists the shortcuts.`}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              if (edit) return;
              e.preventDefault();
              paste(e.clipboardData?.getData("text/plain") ?? "");
            }}
            onCopy={(e) => {
              if (edit || !here) return;
              const ed = props.columns.find((c) => c.id === here.col)?.editor;
              if (!ed) return;
              e.preventDefault();
              e.clipboardData?.setData("text/plain", rangeRows().map((r) => ed.initial(r)).join("\n"));
              say(`Copied ${rangeRows().length} cell${rangeRows().length === 1 ? "" : "s"}.`);
            }}
          >
            {table}
          </div>
          <p class={`sheet-note small ${note?.bad ? "bad" : ""}`} role={note?.bad ? "alert" : "status"}>
            {note?.text ?? "Spreadsheet editing: click a cell, then press Enter or start typing. Space opens the Lists, Flags and Alert editors, and ? lists every shortcut. The pencil opens the dialog."}
          </p>
        </>
      ) : (
        table
      )}
    </div>
  );
}

// ------------------------------------------------------------------ misc

export function useTheme(): [string, () => void] {
  const [mode, setMode] = useState<string>(() => getPref("openpsr-theme") ?? "auto");
  useEffect(() => {
    const root = document.documentElement;
    if (mode === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", mode);
    setPref("openpsr-theme", mode);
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
