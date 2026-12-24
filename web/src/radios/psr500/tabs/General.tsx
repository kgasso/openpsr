// SPDX-License-Identifier: GPL-3.0-or-later
import {
  ALERTS,
  BACKLIGHT_AREAS,
  BACKLIGHT_LEVELS,
  BACKLIGHT_MODES,
  BATTERY_TYPES,
  DIM_LED,
  type GeneralConfig,
  LED_PRESET_DEFAULTS,
  SOUND_MODES,
} from "@openpsr/core/psr500";
import { useState } from "preact/hooks";
import { getPref, setPref } from "../../../shell/lib/prefs";
import { change, useImage } from "../../../shell/lib/useStore";
import { presetsAreDefault } from "../lib/led";
import { ALIGNS, type Align, alignAll, alignLine, detectAlign, lineContent } from "../lib/welcome";
import { Button, Check, NumberInput, Section, Segmented, Select, TextInput } from "../../../shell/ui/kit";

const ALIGN_PREF = "openpsr-welcome-align";
const ALIGN_OPTIONS: ReadonlyArray<{ value: Align; label: string }> = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

type BoolKey = { [K in keyof GeneralConfig]: GeneralConfig[K] extends boolean ? K : never }[keyof GeneralConfig];
type NumKey = { [K in keyof GeneralConfig]: GeneralConfig[K] extends number ? K : never }[keyof GeneralConfig];

const opts = (names: readonly string[]) => names.map((label, value) => ({ value, label }));
const hex2 = (n: number) => n.toString(16).padStart(2, "0");

// A few settings are used only by the handheld models or only by the desktop ones. Both sets are in every
// memory image, so all are editable and the groups are labeled.
const DESKTOPS = "PSR-600, PSR-600C, PRO-197, PRO-652, WS1065";
const HANDHELDS = "PSR-500, PSR-500C, PRO-106, PRO-651, WS1040";

export function General() {
  const img = useImage();
  const g = img.getGeneral();
  const edit = (label: string, fn: (c: GeneralConfig) => GeneralConfig, merge?: string) =>
    change(`General: ${label}`, (i) => i.setGeneral(fn(i.getGeneral())), merge);
  const flag = (key: BoolKey, label: string, hint?: string) => (
    <Check label={label} hint={hint} checked={g[key]} onChange={(v) => edit(label, (c) => ({ ...c, [key]: v }))} />
  );
  const num = (key: NumKey, label: string, min: number, max: number, unit?: string, hint?: string) => (
    <NumberInput label={label} value={g[key]} min={min} max={max} unit={unit} hint={hint} onChange={(v) => edit(label, (c) => ({ ...c, [key]: v }), `n:${key}`)} />
  );
  const sel = (key: NumKey, label: string, names: readonly string[], hint?: string) => (
    <Select label={label} value={g[key]} options={opts(names)} hint={hint} onChange={(v) => edit(label, (c) => ({ ...c, [key]: v }))} />
  );
  // The scanner keeps no alignment setting (only padded text), so it is worked out from the padding;
  // `alignPref` only decides when the text fits more than one (empty lines, 16-character lines).
  const [alignPref, setAlignPref] = useState<Align>(() => {
    const saved = getPref(ALIGN_PREF);
    return (ALIGNS as readonly string[]).includes(saved ?? "") ? (saved as Align) : "center";
  });
  const align = detectAlign(g.welcome, alignPref);
  const setAlignment = (a: Align) => {
    setAlignPref(a);
    setPref(ALIGN_PREF, a);
    if (a !== align) edit(`welcome alignment (${a})`, (c) => ({ ...c, welcome: alignAll(c.welcome, a) }));
  };
  const volts = (n: number) => `${((n * 4.55) / 511).toFixed(2)} V`;
  const th = g.batteryThresholds;

  return (
    <>
      <header>
        <div class="grow">
          <h2>General settings</h2>
          <p>Welcome text, sounds, backlight, battery and the other global options. Edits change only the copy in this browser until you use Write to radio.</p>
        </div>
      </header>

      <div class="section-grid">
        <Section title="Welcome text" note="Four lines of 16 characters. The scanner shows them at power-on.">
          <Segmented
            label="Alignment"
            value={align === "custom" ? null : align}
            options={ALIGN_OPTIONS}
            onChange={setAlignment}
            hint={
              align === "custom"
                ? "The spacing was set by hand, so the lines are shown as stored. Choosing an alignment re-pads all four lines."
                : "The scanner stores the lines padded with spaces; this pads them for you."
            }
          />
          <div class="lcd-inputs">
            {[0, 1, 2, 3].map((i) => (
              <TextInput
                key={i}
                label={`Line ${i + 1}`}
                value={align === "custom" ? (g.welcome[i] ?? "") : lineContent(g.welcome[i] ?? "")}
                maxLength={16}
                mono
                onChange={(v) =>
                  edit(`welcome line ${i + 1}`, (c) => ({ ...c, welcome: c.welcome.map((l, k) => (k === i ? (align === "custom" ? v : alignLine(v, align)) : l)) }), `w${i}`)
                }
              />
            ))}
          </div>
          <pre class="lcd" aria-label="Preview of the welcome screen">
            {g.welcome.map((l) => l.padEnd(16, " ")).join("\n")}
          </pre>
        </Section>

        <Section title="Global flags">
          {flag("digitalAgc", "Digital AGC")}
          {flag("superTrack", "SuperTrack")}
          {flag("keyBeeps", "Key beeps")}
          {flag("keyRepeat", "Key repeat")}
          {num("displayContrast", "Display contrast", 1, 31)}
        </Section>

        <Section title="Priority">
          {flag("priorityOnWhenScanning", "Priority on when scanning")}
          {flag("priorityInterruptsTalkgroup", "Priority interrupts talkgroup")}
          {flag("ignoreToneSettings", "Ignore tone settings")}
          <div class="form-grid">
            {num("channelsPerCheck", "Channels per check", 0, 255, undefined, "0 = all")}
            {num("checkInterval", "Check interval", 0, 255, "×0.1 s", `${g.checkInterval / 10} s`)}
          </div>
        </Section>

        <Section title="Sound">
          <div class="form-grid">
            {sel("soundMode", "Mode", SOUND_MODES)}
            {sel("alerts", "Alerts", ALERTS)}
          </div>
        </Section>

        <Section title="Other options">
          {flag("enableHitCounts", "Enable hit counts")}
          {flag("tempLockoutRequiresFunc", "Temp lockout requires Func")}
          {flag("showTrunkingChannel", "Show trunking channel")}
          {flag("dupeCheckChecksTone", "Dupe check checks tone")}
          {flag("wildcardIgnoresStoredTalkgroups", "Wildcard ignores stored talkgroups")}
          {flag("useRadioIdAlertValues", "Use RadioID alert values")}
          {flag("enableFlexStep", "Enable FlexStep")}
          {flag("showCcInformation", "Show CC information")}
          {flag("enableCcDump", "Enable CC dump")}
          {flag("enableDspDump", "Enable DSP dump")}
          {flag("enableRadioIdDisplay", "Enable Radio ID display")}
          {flag("useCanadianBandPlan", "Use Canadian band plan")}
        </Section>

        <Section title="LED and LCD blink times" note="Centiseconds, 1 to 250">
          <div class="form-grid">
            {num("ledBlinkOn", "LED on", 1, 250)}
            {num("ledBlinkOff", "LED off", 1, 250)}
            {num("lcdBlinkOn", "LCD on", 1, 250)}
            {num("lcdBlinkOff", "LCD off", 1, 250)}
          </div>
        </Section>

        <Section title="Backlight" note="Mode is shared by all models. The other settings depend on whether the scanner is a desktop or a handheld.">
          <div class="form-grid">{sel("backlightMode", "Mode", BACKLIGHT_MODES)}</div>
          <fieldset class="group">
            <p class="small muted">Desktop models only ({DESKTOPS})</p>
            <div class="form-grid">
              {sel("backlightLevel", "Level", BACKLIGHT_LEVELS)}
              {sel("dimLed", "Dim LED", DIM_LED, "Dim links the LED brightness to the backlight brightness setting.")}
            </div>
          </fieldset>
          <fieldset class="group">
            <p class="small muted">Handheld models only ({HANDHELDS})</p>
            <div class="form-grid">
              {sel("backlightArea", "Area", BACKLIGHT_AREAS)}
              {num("backlightTimeout", "Timeout", 0, 255, "s")}
            </div>
          </fieldset>
        </Section>

        <Section title="Battery" note={`Handheld models only (${HANDHELDS}). Desktop scanners have no battery.`}>
          <div class="form-grid">
            {sel("batteryType", "Type", BATTERY_TYPES)}
            {num("lowBatteryAlert", "Low battery alert", 0, 255, "s", "0 = off")}
            {num("batteryChargeTime", "Charge time", 0, 99, "h", "0 = no charge")}
          </div>
          <div class="table-wrap">
            <table class="mini">
              <caption class="small muted" style="text-align:left;padding:0.3rem 0.6rem">
                Voltage thresholds (read-only)
              </caption>
              <thead>
                <tr>
                  <th />
                  {BATTERY_TYPES.map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {["Icon off", "Icon on", "Blink off", "Blink on"].map((row, r) => (
                  <tr key={row}>
                    <th scope="row">{row}</th>
                    {[0, 1, 2].map((t) => (
                      <td key={t} title={`${th[t * 4 + r]} counts`}>
                        {volts(th[t * 4 + r]!)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Quick text" note="Ten phrases for the keypad; up to 16 characters.">
          <div class="form-grid">
            {g.quickText.map((t, i) => (
              <TextInput
                key={i}
                label={`Quick text ${(i + 1) % 10}`}
                value={t}
                maxLength={16}
                mono
                onChange={(v) => edit(`quick text ${(i + 1) % 10}`, (c) => ({ ...c, quickText: c.quickText.map((q, k) => (k === i ? v : q)) }), `q${i}`)}
              />
            ))}
          </div>
        </Section>

        <Section title="LED color presets" note="Eight colors the channel LED can use. Changed colors showed fairly accurately on a PRO-652's LED.">
          <div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr))">
            {g.ledPresets.map(([r = 0, gr = 0, b = 0], i) => (
              <div class="field" key={i}>
                <label for={`led${i}`}>Preset {i}</label>
                <div style="display:flex;align-items:center;gap:0.5rem">
                  <input
                    id={`led${i}`}
                    class="input"
                    type="color"
                    value={`#${hex2(r)}${hex2(gr)}${hex2(b)}`}
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      const rgb = [1, 3, 5].map((k) => parseInt(v.slice(k, k + 2), 16));
                      edit(`LED preset ${i}`, (c) => ({ ...c, ledPresets: c.ledPresets.map((p, k) => (k === i ? rgb : p)) }), `led${i}`);
                    }}
                  />
                  <span class="mono small muted">{`${hex2(r)} ${hex2(gr)} ${hex2(b)}`.toUpperCase()}</span>
                </div>
              </div>
            ))}
          </div>
          <div class="toolbar">
            <Button
              small
              disabled={presetsAreDefault(g.ledPresets)}
              title="Set all eight presets back to the factory colors"
              onClick={() => edit("reset LED presets", (c) => ({ ...c, ledPresets: LED_PRESET_DEFAULTS.map((p) => [...p]) }))}
            >
              Reset to defaults
            </Button>
            <span class="muted small">Off, red, yellow, green, aqua, blue, magenta, white.</span>
          </div>
        </Section>
      </div>
    </>
  );
}
