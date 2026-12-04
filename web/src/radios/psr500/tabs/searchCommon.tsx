// SPDX-License-Identifier: GPL-3.0-or-later
/** The sections every search and sweeper dialog shares, and the table chips. */
import { ALARMS, BACKLIGHT, type SearchCommon } from "@openpsr/core/psr500";
import { DELAY_TENTHS, formatDelay } from "../lib/format";
import { LedSelect } from "../ui/LedSelect";
import { Button, Check, ListsPicker, Pill, Select } from "../../../shell/ui/kit";

export const opts = (names: readonly string[]) => names.map((label, value) => ({ value, label }));

export function CommonSections(props: {
  d: SearchCommon;
  patch: (p: Partial<SearchCommon>) => void;
  listNames: string[];
}) {
  const { d, patch } = props;
  const flag = (k: "delayEnabled" | "priority" | "lockout" | "scanDown" | "zeromatic" | "attenuator" | "ledLatch" | "ledFlash", label: string, hint?: string) => (
    <Check label={label} hint={hint} checked={d[k]} onChange={(v) => (patch({ [k]: v }), null)} />
  );
  // Delays are offered from 0.5 s in 0.5 s steps; keep a stored value outside that list selectable.
  const delayOptions = DELAY_TENTHS.includes(d.delayTenths) ? DELAY_TENTHS : [d.delayTenths, ...DELAY_TENTHS].sort((a, b) => a - b);
  return (
    <>
      <div class="section-grid">
        <section class="section">
          <h3>Scanning</h3>
          {flag("delayEnabled", "Delay enabled")}
          <Select
            label="Delay time"
            value={d.delayTenths}
            disabled={!d.delayEnabled}
            options={delayOptions.map((t) => ({ value: t, label: formatDelay(t) }))}
            onChange={(v) => (patch({ delayTenths: v }), null)}
          />
          {flag("priority", "Priority")}
          {flag("lockout", "Lockout")}
          {flag("scanDown", "Scan down")}
        </section>
        <section class="section">
          <h3>Audio</h3>
          {flag("zeromatic", "Zeromatic", "Tunes to the exact center of a signal while searching.")}
          {flag("attenuator", "Attenuator")}
        </section>
        <section class="section">
          <h3>Alert</h3>
          <div class="form-grid">
            <Select label="Alarm type" value={d.alarm} options={opts(ALARMS)} onChange={(v) => (patch({ alarm: v }), null)} hint="Values confirmed from saved objects; how each sounds is not documented." />
            <Select label="Backlight" value={d.backlight} options={opts(BACKLIGHT)} onChange={(v) => (patch({ backlight: v }), null)} />
            <LedSelect value={d.ledColor} onChange={(v) => (patch({ ledColor: v }), null)} />
          </div>
          {flag("ledLatch", "LED latch")}
          {flag("ledFlash", "LED flash")}
        </section>
      </div>
      <section class="section">
        <h3>Scan lists</h3>
        <ListsPicker
          lists={d.scanLists}
          favorites={d.favorites}
          skywarn={d.skywarn}
          names={props.listNames}
          onChange={(n) => patch({ scanLists: n.lists, favorites: n.favorites, skywarn: n.skywarn })}
        />
      </section>
    </>
  );
}

export const flagText = (r: SearchCommon): string =>
  [r.priority && "priority", r.lockout && "lockout", r.attenuator && "attenuator", r.scanDown && "scan down", !r.zeromatic && "no zeromatic"].filter(Boolean).join(" ");

export function Flags({ r }: { r: SearchCommon }) {
  return (
    <span class="chips">
      {r.priority ? <Pill kind="accent">Pri</Pill> : null}
      {r.lockout ? <Pill kind="warn">L/O</Pill> : null}
      {r.attenuator ? <Pill>Att</Pill> : null}
      {r.scanDown ? <Pill>Down</Pill> : null}
      {!r.zeromatic ? <Pill>no ZM</Pill> : null}
      {r.backlight ? <Pill>BL {BACKLIGHT[r.backlight] ?? `#${r.backlight}`}</Pill> : null}
    </span>
  );
}

export const delayText = (r: SearchCommon): string => (r.delayEnabled ? `${r.delayTenths / 10} s` : "off");

/** A group list: "All on / All off" plus one checkbox per label, for a service search or sweeper. */
export function GroupChecks(props: { title: string; labels: readonly string[]; on: number[]; onChange: (next: number[]) => void; note?: string }) {
  const set = new Set(props.on);
  const toggle = (n: number, v: boolean) => {
    const s = new Set(set);
    v ? s.add(n) : s.delete(n);
    props.onChange([...s].sort((a, b) => a - b));
  };
  const all = Array.from({ length: props.labels.length }, (_, i) => i);
  const outside = props.on.filter((n) => n >= props.labels.length); // bits past the list stay as they were
  return (
    <section class="section">
      <h3>{props.title}</h3>
      {props.note ? <p class="small muted">{props.note}</p> : null}
      {props.labels.length === 0 ? (
        <p class="muted">There is nothing to choose for this service.</p>
      ) : (
        <>
          <div class="toolbar">
            <Button small onClick={() => props.onChange([...all, ...outside])}>
              All on
            </Button>
            <Button small onClick={() => props.onChange(outside)}>
              All off
            </Button>
            <span class="muted small">{props.on.filter((n) => n < props.labels.length).length} of {props.labels.length} on</span>
          </div>
          <div class="lists-grid wide" role="group" aria-label={props.title}>
            {props.labels.map((label, n) => (
              <label class="check" key={n}>
                <input type="checkbox" checked={set.has(n)} onChange={(e) => toggle(n, e.currentTarget.checked)} />
                <span class="text">{label}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
