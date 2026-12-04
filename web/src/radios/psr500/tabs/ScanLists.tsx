// SPDX-License-Identifier: GPL-3.0-or-later
import { change, useImage } from "../../../shell/lib/useStore";
import { pad2 } from "../lib/format";
import { Check, Select, TextInput } from "../../../shell/ui/kit";

export function ScanLists() {
  const img = useImage();
  const g = img.getGeneral();
  const edit = (label: string, fn: (c: typeof g) => typeof g, merge?: string) =>
    change(`Scan lists: ${label}`, (i) => i.setGeneral(fn(i.getGeneral())), merge);
  const defaults = [
    { value: 0, label: "None" },
    ...g.scanListNames.map((n, i) => ({ value: i + 1, label: `${pad2(i + 1)} ${n}` })),
    { value: 21, label: "Favorites" },
    { value: 22, label: "Skywarn" },
  ];
  return (
    <>
      <header>
        <div class="grow">
          <h2>Scan lists</h2>
          <p>Twenty lists you can switch on and off at the scanner. Channels and talkgroups choose which lists they belong to.</p>
        </div>
      </header>
      <div class="form-grid">
        <Select label="Default scan list" value={g.defaultScanList} options={defaults} onChange={(v) => edit("default list", (c) => ({ ...c, defaultScanList: v }))} />
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">On</th>
              <th scope="col">Name</th>
            </tr>
          </thead>
          <tbody>
            {g.scanListNames.map((name, i) => (
              <tr key={i}>
                <td class="mono">{pad2(i + 1)}</td>
                <td>
                  <Check label="" checked={g.scanListEnabled[i]!} onChange={(v) => edit(`list ${i + 1}`, (c) => ({ ...c, scanListEnabled: c.scanListEnabled.map((e, k) => (k === i ? v : e)) }))} title={`Enable scan list ${i + 1}`} />
                </td>
                <td style="min-width:14rem">
                  <TextInput label={`Name of list ${i + 1}`} value={name} maxLength={16} mono hideLabel onChange={(v) => edit(`list ${i + 1} name`, (c) => ({ ...c, scanListNames: c.scanListNames.map((n, k) => (k === i ? v : n)) }), `ln${i}`)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
