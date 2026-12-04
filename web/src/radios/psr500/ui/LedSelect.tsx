// SPDX-License-Identifier: GPL-3.0-or-later
import { useMemo } from "preact/hooks";
import { ledOptions } from "../lib/led";
import { type Commit, ColorSelect } from "../../../shell/ui/kit";
import { useImage } from "../../../shell/lib/useStore";

/** The "LED color" field for a channel, talkgroup, search or sweeper: each option shows the preset's real color. */
export function LedSelect(props: { value: number; onChange: Commit<number> }) {
  const img = useImage();
  const presets = img.getGeneral().ledPresets;
  const options = useMemo(() => ledOptions(presets), [presets.map((p) => p.join(",")).join(";")]);
  return <ColorSelect label="LED color" value={props.value} options={options} onChange={props.onChange} hint="The dot is the color currently set for that preset on the General tab." />;
}
