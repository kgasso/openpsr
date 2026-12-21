// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The small editors that open under the Lists, Flags and Alert cells of the channels and talkgroup tables in
 * spreadsheet mode, and the cells' read-only looks. Each editor works on a draft in the same plain text the cell
 * copies and pastes; the table saves it when the editor is applied, as one undo step. The text parsing is in
 * `lib/sheet.ts` (channels, and what both share) and `lib/tgSheet.ts`.
 */
import { ALARMS, BACKLIGHT, LED_COLORS, type Conventional as Conv } from "@openpsr/core/psr500";
import type { ColorOption } from "../lib/led";
import { FLAG_WORDS, alertParts, alertText, flagsText, listsTextFor, parseAlert, parseFlags, parseLists, type AlertFields, type ListFields } from "../lib/sheet";
import { TG_FLAG_WORDS, parseTgFlags, tgFlagsText } from "../lib/tgSheet";
import { SEARCH_FLAG_WORDS, activeGroups, groupsText, parseGroups, parseSearchFlags, parseService, searchFlagsText, serviceText } from "../lib/searchSheet";
import { LCN_SLOTS, parseLcns } from "../lib/sysSheet";
import { SERVICE_GROUPS, SERVICE_TYPES, type SearchCommon, type ServiceSearch, type Sweeper, type Talkgroup } from "@openpsr/core/psr500";
import { ColorSelect, Pill, Select } from "../../../shell/ui/kit";

interface Props<R> {
  /** The channel or talkgroup as it is now, before the draft. */
  rec: R;
  text: string;
  onText: (text: string) => void;
  error: string | null;
}

/** The flags worth showing in a narrow cell: the first two, then how many more there are. */
export function FlagChips({ flags }: { flags: readonly { word: string; kind: "accent" | "warn" | "" }[] }) {
  return (
    <span class="chips tight">
      {flags.slice(0, 2).map((f) => (
        <Pill key={f.word} kind={f.kind || undefined}>
          {f.word}
        </Pill>
      ))}
      {flags.length > 2 ? <span class="muted small">+{flags.length - 2}</span> : null}
    </span>
  );
}

/** The alert settings in a narrow cell: the alarm, the LED with its color, and how many other settings are on. */
export function AlertCell({ r, led }: { r: AlertFields; led: readonly ColorOption[] }) {
  const a = alertParts(r);
  return (
    <span>
      {a.alarm}
      {a.led ? (
        <>
          <span class="led-dot" style={{ background: led[a.led]?.color }} aria-hidden="true" />
          {led[a.led]?.custom ? "Custom" : (LED_COLORS[a.led] ?? `#${a.led}`)}
        </>
      ) : null}
      {a.extras.length ? <span class="muted small"> +{a.extras.length}</span> : null}
    </span>
  );
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The 20 scan lists with their names and Fav and Sky, beside a text box that reads the same thing. */
export function ListsPopover(p: Props<ListFields> & { names: readonly string[] }) {
  const parsed = parseLists(p.text, p.rec);
  const now = parsed.ok ? parsed : { lists: p.rec.scanLists, favorites: p.rec.favorites, skywarn: p.rec.skywarn };
  const has = new Set(now.lists);
  const emit = (lists: Iterable<number>, favorites: boolean, skywarn: boolean) => p.onText(listsTextFor([...lists], favorites, skywarn));
  const toggle = (n: number, on: boolean) => {
    const s = new Set(has);
    if (on) s.add(n);
    else s.delete(n);
    emit(s, now.favorites, now.skywarn);
  };
  return (
    <div class="sheet-pop-body">
      <h4>Scan lists</h4>
      <input
        type="text"
        class={`input mono ${p.error ? "invalid" : ""}`}
        value={p.text}
        aria-label="Scan lists, as text"
        aria-invalid={p.error ? true : undefined}
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => p.onText(e.currentTarget.value)}
      />
      <p class={`small sheet-pop-note ${p.error ? "bad" : "muted"}`} role={p.error ? "alert" : undefined}>
        {p.error ?? "Type 1-5 8 fav to set the lists, or +7 and -3 to change them."}
      </p>
      <div class="pop-grid" role="group" aria-label="Scan lists">
        {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
          <label class="check" key={n}>
            <input type="checkbox" checked={has.has(n)} onChange={(e) => toggle(n, e.currentTarget.checked)} />
            <span class="pop-list">
              <span class="mono">{pad2(n)}</span> <span class="muted">{p.names[n - 1] ?? ""}</span>
            </span>
          </label>
        ))}
      </div>
      <div class="pop-row">
        <label class="check">
          <input type="checkbox" checked={now.favorites} onChange={(e) => emit(has, e.currentTarget.checked, now.skywarn)} />
          <span class="text">Fav</span>
        </label>
        <label class="check">
          <input type="checkbox" checked={now.skywarn} onChange={(e) => emit(has, now.favorites, e.currentTarget.checked)} />
          <span class="text">Sky</span>
        </label>
        <span class="grow" />
        <button type="button" class="btn small" onClick={() => emit(Array.from({ length: 20 }, (_, i) => i + 1), now.favorites, now.skywarn)}>
          All
        </button>
        <button type="button" class="btn small" onClick={() => emit([], now.favorites, now.skywarn)}>
          None
        </button>
      </div>
    </div>
  );
}

/** The channel's on/off settings. */
export function FlagsPopover(p: Props<Conv>) {
  const parsed = parseFlags(p.text, p.rec);
  const flags = parsed.ok ? parsed.flags : { priority: p.rec.priority, lockout: p.rec.lockout, attenuator: p.rec.attenuator, audioBoost: p.rec.audioBoost, digitalAgc: p.rec.digitalAgc, superTrack: p.rec.superTrack };
  return (
    <div class="sheet-pop-body">
      <h4>Flags</h4>
      {FLAG_WORDS.map((f) => (
        <label class="check" key={f.key}>
          <input type="checkbox" checked={flags[f.key]} onChange={(e) => p.onText(flagsText({ ...p.rec, ...flags, [f.key]: e.currentTarget.checked }))} />
          <span class="text">{f.label}</span>
        </label>
      ))}
    </div>
  );
}

/** Alarm, LED and backlight: a choice each, and the LED's latch and flash. */
export function AlertPopover(p: Props<AlertFields> & { led: readonly ColorOption[] }) {
  const parsed = parseAlert(p.text);
  const a = parsed.ok ? parsed : { alarm: p.rec.alarm, ledColor: p.rec.ledColor, ledLatch: p.rec.ledLatch, ledFlash: p.rec.ledFlash, backlight: p.rec.backlight };
  const set = (patch: Partial<AlertFields>): null => {
    p.onText(alertText({ ...p.rec, alarm: a.alarm, ledColor: a.ledColor, ledLatch: a.ledLatch, ledFlash: a.ledFlash, backlight: a.backlight, ...patch }));
    return null;
  };
  const opts = (names: readonly string[]) => names.map((label, value) => ({ value, label }));
  return (
    <div class="sheet-pop-body">
      <h4>Alert</h4>
      <Select label="Alarm type" value={a.alarm} options={opts(ALARMS)} onChange={(v) => set({ alarm: v })} />
      <ColorSelect label="LED color" value={a.ledColor} options={p.led} onChange={(v) => set({ ledColor: v })} />
      <Select label="Backlight" value={a.backlight} options={opts(BACKLIGHT)} onChange={(v) => set({ backlight: v })} />
      <label class="check">
        <input type="checkbox" checked={a.ledLatch} onChange={(e) => set({ ledLatch: e.currentTarget.checked })} />
        <span class="text">LED latch</span>
      </label>
      <label class="check">
        <input type="checkbox" checked={a.ledFlash} onChange={(e) => set({ ledFlash: e.currentTarget.checked })} />
        <span class="text">LED flash</span>
      </label>
    </div>
  );
}

/** A talkgroup's on/off settings: priority, lockout and audio boost. */
export function TgFlagsPopover(p: Props<Talkgroup>) {
  const parsed = parseTgFlags(p.text, p.rec);
  const flags = parsed.ok ? parsed.flags : { priority: p.rec.priority, lockout: p.rec.lockout, audioBoost: p.rec.audioBoost };
  return (
    <div class="sheet-pop-body">
      <h4>Flags</h4>
      {TG_FLAG_WORDS.map((f) => (
        <label class="check" key={f.key}>
          <input type="checkbox" checked={flags[f.key]} onChange={(e) => p.onText(tgFlagsText({ ...flags, [f.key]: e.currentTarget.checked }))} />
          <span class="text">{f.label}</span>
        </label>
      ))}
    </div>
  );
}

/** A search's or sweeper's on/off settings. */
export function SearchFlagsPopover(p: Props<SearchCommon>) {
  const parsed = parseSearchFlags(p.text, p.rec);
  const flags = parsed.ok ? parsed.flags : { priority: p.rec.priority, lockout: p.rec.lockout, attenuator: p.rec.attenuator, scanDown: p.rec.scanDown, zeromatic: p.rec.zeromatic };
  return (
    <div class="sheet-pop-body">
      <h4>Flags</h4>
      {SEARCH_FLAG_WORDS.map((f) => (
        <label class="check" key={f.key}>
          <input type="checkbox" checked={flags[f.key]} onChange={(e) => p.onText(searchFlagsText({ ...flags, [f.key]: e.currentTarget.checked }))} />
          <span class="text">{f.label}</span>
        </label>
      ))}
    </div>
  );
}

/** The groups of a service or sweeper type as checkboxes, with a text box that reads the same thing. */
function GroupsBody(p: { title: string; labels: readonly string[]; on: ReadonlySet<number>; text: string; onText: (text: string) => void; error: string | null; emit: (on: number[]) => void; head?: preact.ComponentChildren; note: string }) {
  const toggle = (n: number, v: boolean) => {
    const s = new Set(p.on);
    if (v) s.add(n);
    else s.delete(n);
    p.emit([...s].sort((a, b) => a - b));
  };
  const all = Array.from({ length: p.labels.length }, (_, i) => i);
  return (
    <div class="sheet-pop-body">
      <h4>{p.title}</h4>
      {p.head}
      <input
        type="text"
        class={`input mono ${p.error ? "invalid" : ""}`}
        value={p.text}
        aria-label={`${p.title}, as text`}
        aria-invalid={p.error ? true : undefined}
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => p.onText(e.currentTarget.value)}
      />
      <p class={`small sheet-pop-note ${p.error ? "bad" : "muted"}`} role={p.error ? "alert" : undefined}>
        {p.error ?? p.note}
      </p>
      <div class="pop-grid" role="group" aria-label={p.title}>
        {p.labels.map((label, n) => (
          <label class="check" key={n}>
            <input type="checkbox" checked={p.on.has(n)} onChange={(e) => toggle(n, e.currentTarget.checked)} />
            <span class="pop-list">
              <span class="mono">{n + 1}</span> <span class="muted">{label}</span>
            </span>
          </label>
        ))}
      </div>
      <div class="pop-row">
        <span class="grow" />
        <button type="button" class="btn small" onClick={() => p.emit([...all, ...[...p.on].filter((n) => n >= p.labels.length)])}>
          All
        </button>
        <button type="button" class="btn small" onClick={() => p.emit([...p.on].filter((n) => n >= p.labels.length))}>
          None
        </button>
      </div>
    </div>
  );
}

/** A system's LCNs as text, in LCN order, with a dash for a position left empty. */
export function LcnPopover(p: Props<unknown>) {
  const parsed = parseLcns(p.text);
  const used = parsed.ok ? parsed.hz.filter((f) => f > 0).length : null;
  return (
    <div class="sheet-pop-body">
      <h4>Control and voice channels (LCN)</h4>
      <textarea
        class={`input mono ${p.error ? "invalid" : ""}`}
        rows={5}
        value={p.text}
        aria-label="LCN frequencies in MHz, in order"
        aria-invalid={p.error ? true : undefined}
        spellcheck={false}
        onInput={(e) => p.onText(e.currentTarget.value)}
      />
      <p class={`small sheet-pop-note ${p.error ? "bad" : "muted"}`} role={p.error ? "alert" : undefined}>
        {p.error ?? `${used ?? 0} of ${LCN_SLOTS} filled. MHz in LCN order, a space between; a dash leaves a position empty. Pasting a column works.`}
      </p>
    </div>
  );
}

/** A limit search's range: one text box, since the low and high frequencies are read together. */
export function RangePopover(p: Props<unknown>) {
  return (
    <div class="sheet-pop-body">
      <h4>Range</h4>
      <input
        type="text"
        class={`input mono ${p.error ? "invalid" : ""}`}
        value={p.text}
        aria-label="Range in MHz, low first"
        aria-invalid={p.error ? true : undefined}
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => p.onText(e.currentTarget.value)}
      />
      <p class={`small sheet-pop-note ${p.error ? "bad" : "muted"}`} role={p.error ? "alert" : undefined}>
        {p.error ?? "MHz, low first, such as 160.215-161.565."}
      </p>
    </div>
  );
}

/** A service search's service and groups. Choosing another service turns every group on, as the dialog does. */
export function ServicePopover(p: Props<ServiceSearch>) {
  const parsed = parseService(p.text, p.rec);
  const now = parsed.ok ? parsed : { serviceType: p.rec.serviceType, enabled: p.rec.enabled };
  const labels = SERVICE_GROUPS[now.serviceType] ?? [];
  return (
    <GroupsBody
      title="Service"
      labels={labels}
      on={new Set(now.enabled)}
      text={p.text}
      onText={p.onText}
      error={p.error}
      emit={(on) => p.onText(serviceText(now.serviceType, on))}
      note="Type Marine Radio: 1-12 16, or the service alone."
      head={
        <Select
          label="Service type"
          value={now.serviceType}
          options={SERVICE_TYPES.map((label, value) => ({ value, label }))}
          onChange={(v) => (p.onText(serviceText(v, Array.from({ length: 64 }, (_, i) => i))), null)}
        />
      }
    />
  );
}

/** A sweeper's groups for its current type. */
export function SweeperGroupsPopover(p: Props<Sweeper>) {
  const a = activeGroups(p.rec);
  const parsed = parseGroups(p.text, a.labels.length, a.on);
  const on = parsed.ok ? parsed.on : a.on;
  return (
    <GroupsBody
      title={p.rec.sweeperType === 1 ? "Public Safety groups" : "All Bands groups"}
      labels={a.labels}
      on={new Set(on)}
      text={p.text}
      onText={p.onText}
      error={p.error}
      emit={(next) => p.onText(groupsText(next, a.labels.length))}
      note="Type all, none or numbers such as 1-5 8, or +7 and -3 to change them."
    />
  );
}
