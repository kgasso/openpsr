// SPDX-License-Identifier: GPL-3.0-or-later
import { defaultConventional } from "@openpsr/core/psr500";
import { useMemo, useState } from "preact/hooks";
import { getPref, setPref } from "../../../shell/lib/prefs";
import { useImage } from "../../../shell/lib/useStore";
import { Button, ListsPicker, Modal, Section, Segmented, Select, SubmitButton } from "../../../shell/ui/kit";
import { formatMHz } from "../lib/format";
import { QUICK_SETS, hasTones, knownFrequencies, startChecked, type QuickChannel, type QuickOptions, type QuickSquelch } from "../lib/quickAdd";

const SQUELCH_PREF = "openpsr.quickAddSquelch";

/** Pick a set of common channels, which of them to add, their squelch and their scan lists. */
export function QuickAddDialog(props: { listNames: string[]; onClose: () => void; onAdd: (channels: QuickChannel[], options: QuickOptions, setName: string) => string | null }) {
  const img = useImage();
  const known = useMemo(() => knownFrequencies(img), [img]);
  const free = useMemo(() => img.freeObjectIndexes().length, [img]);
  const [id, setId] = useState(QUICK_SETS[0]!.id);
  /** What is checked in each set, so that looking at another set does not lose it. */
  const [picks, setPicks] = useState(() => new Map(QUICK_SETS.map((s) => [s.id, startChecked(s, known)])));
  const [squelch, setSquelch] = useState<QuickSquelch>(() => (getPref(SQUELCH_PREF) === "none" ? "none" : "search"));
  const [lists, setLists] = useState(() => {
    const d = defaultConventional();
    return { lists: d.scanLists, favorites: d.favorites, skywarn: d.skywarn };
  });
  const [error, setError] = useState<string | null>(null);

  const set = QUICK_SETS.find((s) => s.id === id)!;
  const checked = picks.get(id)!;
  const chosen = set.channels.filter((c) => checked.has(c.tag));
  const have = set.channels.filter((c) => known.has(c.frequencyHz)).length;
  const tones = hasTones(set);
  const onNoList = !lists.lists.length && !lists.favorites && !lists.skywarn;
  const tooMany = chosen.length > free;

  const pick = (next: Set<string>) => setPicks((m) => new Map(m).set(id, next));
  const toggle = (tag: string, on: boolean) => {
    const next = new Set(checked);
    on ? next.add(tag) : next.delete(tag);
    pick(next);
  };
  const add = () => {
    const err = props.onAdd(chosen, { squelch, scanLists: lists.lists, favorites: lists.favorites, skywarn: lists.skywarn }, set.name);
    if (err) return setError(err);
    props.onClose();
  };

  return (
    <Modal
      title="Quick add channels"
      size="large"
      onClose={props.onClose}
      footer={
        <>
          {tooMany ? (
            <span class="form-note" role="status">
              Only {free} free object slot{free === 1 ? "" : "s"} left in this image. Check fewer channels.
            </span>
          ) : null}
          <Button onClick={props.onClose}>Cancel</Button>
          <SubmitButton variant="primary" disabled={!chosen.length || tooMany} onClick={add}>
            {chosen.length ? `Add ${chosen.length} channel${chosen.length === 1 ? "" : "s"}` : "Add channels"}
          </SubmitButton>
        </>
      }
    >
      {error ? (
        <div class="banner error" role="alert">
          {error}
        </div>
      ) : null}
      <div class="form-grid wide">
        <Select
          label="Channel set (US)"
          value={id}
          options={QUICK_SETS.map((s) => ({ value: s.id, label: `${s.name} (${s.channels.length})` }))}
          onChange={(v) => (setId(v), setError(null))}
        />
        {tones ? (
          <Segmented
            label="Squelch"
            value={squelch}
            options={[
              { value: "search", label: "Search" },
              { value: "none", label: "None" },
            ]}
            onChange={(v) => (setSquelch(v), setPref(SQUELCH_PREF, v))}
            hint={
              squelch === "search"
                ? "You hear everything, and the scanner shows the CTCSS tone or DCS code it finds. For a P25 channel's NAC, set the channel's mode to AUTO afterward."
                : "You hear everything, and the scanner does not look for a tone or code."
            }
          />
        ) : null}
      </div>
      <p class="small muted">{set.note}</p>

      <section class="section">
        <div class="toolbar">
          <h3 class="grow">Channels</h3>
          <Button small onClick={() => pick(startChecked(set, known))} title="The usual ones that this image does not have yet">
            Suggested
          </Button>
          <Button small onClick={() => pick(new Set(set.channels.map((c) => c.tag)))}>
            All
          </Button>
          <Button small onClick={() => pick(new Set())}>
            None
          </Button>
        </div>
        <div class="quick-grid" role="group" aria-label={`${set.name} channels`}>
          {set.channels.map((c) => (
            <label class="check" key={`${id} ${c.tag}`}>
              <input type="checkbox" checked={checked.has(c.tag)} onChange={(e) => toggle(c.tag, e.currentTarget.checked)} />
              <span class="text">
                <span>{c.tag}</span>
                <span class="hint">
                  {formatMHz(c.frequencyHz)} {c.mode}
                  {known.has(c.frequencyHz) ? " · already have" : ""}
                </span>
              </span>
            </label>
          ))}
        </div>
        {have ? <p class="small muted">This image already has a channel on {have === 1 ? "one of these frequencies" : `${have} of these frequencies`}. Checking it adds another.</p> : null}
      </section>

      <Section title="Scan lists" note={onNoList ? "On no scan list: the scanner will not scan these channels until you put them on one." : "The new channels go on the lists you check here."}>
        <ListsPicker lists={lists.lists} favorites={lists.favorites} skywarn={lists.skywarn} names={props.listNames} onChange={setLists} />
      </Section>
    </Modal>
  );
}
