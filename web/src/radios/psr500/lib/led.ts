// SPDX-License-Identifier: GPL-3.0-or-later
/** LED colors: the scanner stores 8 user-editable RGB presets, and a channel picks one by number. */
import { LED_COLORS, LED_PRESET_DEFAULTS } from "@openpsr/core/psr500";

const hex2 = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");

export const rgbCss = (rgb: ArrayLike<number>): string => `#${hex2(rgb[0] ?? 0)}${hex2(rgb[1] ?? 0)}${hex2(rgb[2] ?? 0)}`;

export const isDefaultPreset = (rgb: ArrayLike<number>, i: number): boolean => {
  const d = LED_PRESET_DEFAULTS[i];
  return !!d && d.every((v, k) => v === (rgb[k] ?? 0));
};

export const presetsAreDefault = (presets: ReadonlyArray<ArrayLike<number>>): boolean =>
  presets.length === LED_PRESET_DEFAULTS.length && presets.every((p, i) => isDefaultPreset(p, i));

export interface ColorOption {
  value: number;
  label: string;
  color: string;
  /** The preset has been changed from its factory color, so its factory name no longer fits. */
  custom?: boolean;
}

/**
 * One option per preset, showing the color the scanner is actually set to. The name (Red, Aqua, ...)
 * is only used while a preset still has its factory color; a changed preset is just "Preset n".
 */
export function ledOptions(presets: ReadonlyArray<ArrayLike<number>>): ColorOption[] {
  return LED_COLORS.map((name, value) => {
    const rgb = presets[value] ?? LED_PRESET_DEFAULTS[value]!;
    return {
      value,
      label: isDefaultPreset(rgb, value) ? `${value} ${name}` : `${value} Preset (custom)`,
      color: rgbCss(rgb),
      custom: !isDefaultPreset(rgb, value),
    };
  });
}
