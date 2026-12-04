// SPDX-License-Identifier: GPL-3.0-or-later
import type { AdvancedConfig } from "@openpsr/core/psr500";
import { change, useImage } from "../../../shell/lib/useStore";
import { NumberInput } from "../../../shell/ui/kit";

type NumKey = { [K in keyof AdvancedConfig]: AdvancedConfig[K] extends number ? K : never }[keyof AdvancedConfig];

/** The Weather and Advanced tabs edit the same block of settings; `area` names the tab in the undo history. */
export function useAdvanced(area: "Weather" | "Advanced") {
  const a = useImage().getAdvanced();
  const edit = (label: string, fn: (c: AdvancedConfig) => AdvancedConfig, merge?: string) =>
    change(`${area}: ${label}`, (i) => i.setAdvanced(fn(i.getAdvanced())), merge);

  const num = (key: NumKey, label: string, max = 255, unit?: string, hint?: string) => (
    <NumberInput
      label={label}
      value={a[key]}
      min={0}
      max={max}
      unit={unit}
      hint={hint}
      onChange={(v) => edit(label, (c) => ({ ...c, [key]: v }), `n:${key}`)}
    />
  );

  return { a, edit, num };
}
