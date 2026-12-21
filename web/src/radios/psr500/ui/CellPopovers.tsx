// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The small editors that open under the Lists, Flags and Alert cells of the channels table in spreadsheet mode.
 * Each works on a draft in the same plain text the cell copies and pastes; the table saves it when the editor
 * is applied, as one undo step. The text parsing is in `lib/sheet.ts`.
 */
import { ALARMS, BACKLIGHT, type Conventional as Conv } from "@openpsr/core/psr500";
import type { ColorOption } from "../lib/led";
import { FLAG_WORDS, alertText, flagsText, listsTextFor, parseAlert, parseFlags, parseLists } from "../lib/sheet";
import { ColorSelect, Select } from "../../../shell/ui/kit";

interface Props {
  /** The channel as it is now, before the draft. */
  rec: Conv;
  text: string;
  onText: (text: string) => void;
  error: string | null;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The 20 scan lists with their names and Fav and Sky, beside a text box that reads the same thing. */
export function ListsPopover(p: Props & { names: readonly string[] }) {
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
export function FlagsPopover(p: Props) {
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
export function AlertPopover(p: Props & { led: readonly ColorOption[] }) {
  const parsed = parseAlert(p.text);
  const a = parsed.ok ? parsed : { alarm: p.rec.alarm, ledColor: p.rec.ledColor, ledLatch: p.rec.ledLatch, ledFlash: p.rec.ledFlash, backlight: p.rec.backlight };
  const set = (patch: Partial<Conv>): null => {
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
