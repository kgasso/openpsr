// SPDX-License-Identifier: GPL-3.0-or-later
import { SAME_ENTRIES, type SameEntry } from "@openpsr/core/psr500";
import { useState } from "preact/hooks";
import { WX_FREQS, pad2 } from "../lib/format";
import { alertOptions, eventOptions, sameAlertName } from "../lib/sameCodes";
import { change } from "../../../shell/lib/useStore";
import { Button, Check, DataTable, Modal, Pill, Section, Select, TextInput, toast, SubmitButton } from "../../../shell/ui/kit";
import { useAdvanced } from "./advancedCommon";

export function Weather() {
  const { a, edit, num } = useAdvanced("Weather");
  const [editing, setEditing] = useState<number | null>(null);

  return (
    <>
      <header>
        <div class="grow">
          <h2>Weather</h2>
          <p>Weather channels, 1050 Hz tone detection and the SAME alert list.</p>
        </div>
      </header>

      <Section title="Weather">
        <div class="chips" role="group" aria-label="Weather channel attenuation">
          {a.wxAttenuation.map((on, i) => (
            <Check key={i} label={`${i + 1}  ${WX_FREQS[i]}`} hint={undefined} checked={on} onChange={(v) => edit(`WX ${i + 1} attenuation`, (c) => ({ ...c, wxAttenuation: c.wxAttenuation.map((x, k) => (k === i ? v : x)) }))} />
          ))}
        </div>
        <p class="small muted">Check a channel to attenuate it.</p>
        <div class="form-grid">
          <Select
            label="Priority channel"
            value={a.wxPriorityChannel}
            options={[{ value: 0, label: "0 – Disabled" }, ...WX_FREQS.map((f, i) => ({ value: i + 1, label: `${i + 1} – ${f}` }))]}
            onChange={(v) => edit("priority channel", (c) => ({ ...c, wxPriorityChannel: v }))}
          />
          {num("wxCheckInterval", "Check interval", 255, "×0.1 s", `${a.wxCheckInterval / 10} s`)}
          {num("alarmLength", "Alarm length", 65535, "s")}
          {num("alarmListen", "Alarm listen", 65535, "s")}
          {num("toneDetectThreshold", "1050 Hz threshold", 255, "×0.01 s")}
          {num("toneDetectTimeout", "1050 Hz timeout", 255, "×0.01 s")}
        </div>
      </Section>

      <Section title="SAME entries" note="NOAA weather alert filters. A location of ****** and an event of *** match everything.">
        <DataTable
          rows={a.sameEntries.map((e, i) => ({ e, i }))}
          rowKey={(r) => r.i}
          onEdit={(r) => setEditing(r.i)}
          editLabel={(r) => `Edit SAME entry ${r.i + 1}`}
          empty="No SAME entries."
          columns={[
            { id: "n", header: "#", num: true, cell: (r) => pad2(r.i + 1), sort: (r) => r.i },
            { id: "name", header: "Name", cell: (r) => r.e.name },
            { id: "loc", header: "Location", cell: (r) => <span class="mono">{r.e.location}</span>, text: (r) => r.e.location },
            { id: "ev", header: "Event", cell: (r) => <span class="mono">{r.e.event}</span>, text: (r) => r.e.event },
            { id: "on", header: "On", cell: (r) => (r.e.enabled ? <Pill kind="ok">Yes</Pill> : <Pill>No</Pill>), text: (r) => (r.e.enabled ? "yes" : "no") },
            { id: "lo", header: "L/O", cell: (r) => (r.e.lockedOut ? <Pill kind="warn">Yes</Pill> : <Pill>No</Pill>), text: (r) => (r.e.lockedOut ? "yes" : "no") },
            { id: "al", header: "Alert", cell: (r) => sameAlertName(r.e.alert) },
          ]}
        />
      </Section>

      {editing !== null ? <SameDialog index={editing} entry={a.sameEntries[editing]!} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function SameDialog(props: { index: number; entry: SameEntry; onClose: () => void }) {
  const [d, setD] = useState<SameEntry>({ ...props.entry });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof SameEntry>(k: K, v: SameEntry[K]) => (setD((x) => ({ ...x, [k]: v })), null);
  const save = () => {
    const err = change(`SAME entry ${props.index + 1}`, (i) => i.setAdvanced({ ...i.getAdvanced(), sameEntries: i.getAdvanced().sameEntries.map((e, k) => (k === props.index ? d : e)) }));
    if (err) return setError(err);
    toast(`SAME entry ${props.index + 1} updated`);
    props.onClose();
  };
  return (
    <Modal
      title={`SAME entry ${props.index + 1} of ${SAME_ENTRIES}`}
      size="narrow"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <SubmitButton variant="primary" onClick={save}>
            Save
          </SubmitButton>
        </>
      }
    >
      {error ? <div class="banner error" role="alert">{error}</div> : null}
      <div class="form-grid">
        <TextInput label="Name" value={d.name} maxLength={16} onChange={(v) => set("name", v)} />
        <TextInput label="Location code" value={d.location} maxLength={6} mono hint="6 digits, * for any" onChange={(v) => set("location", v)} />
        <Select label="Event code" value={d.event} options={eventOptions(props.entry.event)} onChange={(v) => set("event", v)} hint="*** matches every message." />
        <Select label="Alert type" value={d.alert} options={alertOptions(props.entry.alert)} onChange={(v) => set("alert", v)} />
      </div>
      <Check label="Event enabled" checked={d.enabled} onChange={(v) => set("enabled", v)} />
      <Check label="Locked out" checked={d.lockedOut} onChange={(v) => set("lockedOut", v)} />
    </Modal>
  );
}
