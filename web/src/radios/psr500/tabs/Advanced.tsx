// SPDX-License-Identifier: GPL-3.0-or-later
import { type AdvancedConfig, SIGNAL_BAR_MAX, TUNE_MODE_TEXTS, ZEROMATIC_MAX } from "@openpsr/core/psr500";
import { hex } from "../lib/format";
import { Check, NumberInput, Section, Select, TextInput } from "../../../shell/ui/kit";
import { useAdvanced } from "./advancedCommon";

type ArrKey = "signalBars" | "zeromaticFiveKRanges" | "zeromaticOtherRanges";

export function Advanced() {
  const { a, edit, num } = useAdvanced("Advanced");
  const arr = (key: ArrKey, i: number, label: string, max: number) => (
    <NumberInput
      key={`${key}${i}`}
      label={label}
      value={a[key][i]!}
      min={0}
      max={max}
      onChange={(v) => edit(label, (c) => ({ ...c, [key]: c[key].map((x, k) => (k === i ? v : x)) }), `a:${key}${i}`)}
    />
  );
  const flag = (key: keyof Pick<AdvancedConfig, "ledShowsRssi">, label: string) => <Check label={label} checked={a[key]} onChange={(v) => edit(label, (c) => ({ ...c, [key]: v }))} />;

  return (
    <>
      <header>
        <div class="grow">
          <h2>Advanced</h2>
          <p>Signal bars, protocol timers, and search and ZeroMatic options. Leave the timers alone unless you know what you want from them.</p>
        </div>
      </header>

      <div class="section-grid">
        <Section title="Signal bars" note={`Strength values for bars 1 to 5 (0–${SIGNAL_BAR_MAX}).`}>
          <div class="form-grid">{a.signalBars.map((_, i) => arr("signalBars", i, `Bar ${i + 1}`, SIGNAL_BAR_MAX))}</div>
        </Section>

        <Section title="Tune mode text">
          <div class="form-grid">
            <Select label="Alternate line 3 text in Tune mode" value={a.tuneModeText} options={TUNE_MODE_TEXTS.map((l, value) => ({ value, label: l }))} onChange={(v) => edit("tune mode text", (c) => ({ ...c, tuneModeText: v }))} />
          </div>
          {flag("ledShowsRssi", "LED shows RSSI")}
        </Section>

        <Section title="Motorola sub-audible">
          <div class="form-grid">
            {num("motorolaDelayTime", "Delay time", 65535)}
            {num("motorolaEndToneThreshold", "End tone threshold")}
            <TextInput
              label="End tone pattern"
              value={hex(a.motorolaEndTonePattern, 4)}
              normalize={(v) => (/^[0-9a-f]{1,4}$/i.test(v) ? hex(parseInt(v, 16), 4) : v)}
              maxLength={4}
              mono
              hint="Hexadecimal, up to 4 digits"
              onChange={(v) => (/^[0-9a-f]{1,4}$/i.test(v) ? edit("end tone pattern", (c) => ({ ...c, motorolaEndTonePattern: parseInt(v, 16) }), "pattern") : "Enter 1 to 4 hex digits")}
            />
          </div>
        </Section>

        <Section title="P25 timeouts">
          <div class="form-grid">
            {num("p25CcHd2Timeout", "CC HD2 timeout")}
            {num("p25VcSqTimeout", "VC SQ timeout")}
            {num("p25VcVfTimeout", "VC VF timeout")}
          </div>
        </Section>

        <Section title="HD2 and HD5">
          <div class="form-grid">
            {num("hd2QualifyAnalog", "HD2 qualify time (analog)", 65535)}
            {num("hd2QualifyDigital", "HD2 qualify time (digital)", 65535)}
            {num("hd2MuteTime", "HD2 mute time", 65535)}
            {num("hd5FadeDelay", "HD5 fade delay", 65535)}
            {num("hd5SearchDelay", "HD5 search delay", 65535)}
            {num("hd5QueryInterval", "HD5 query interval", 65535)}
          </div>
        </Section>

        <Section title="EDACS">
          <div class="form-grid">
            {num("edacsGcgUnmuteDelay", "GCG unmute delay")}
            {num("edacsEndToneThreshold", "End tone threshold")}
            {num("edacsEndToneHoldoff", "End tone holdoff")}
          </div>
        </Section>

        <Section title="Expert">
          <div class="form-grid">
            {num("squelchTimeoutSameBand", "Squelch timeout, same band")}
            {num("squelchTimeoutDifferentBand", "Squelch timeout, different band")}
            {num("rfFadeTime", "RF fade time")}
            {num("digitalDetectTime", "Digital detect time")}
            {num("noiseThreshold", "Noise threshold")}
          </div>
        </Section>

        <Section title="Sweeper and search">
          <div class="form-grid">
            {num("squelchDelayScan", "Squelch delay in scan mode")}
            {num("squelchDelaySearch1", "Squelch delay #1 in search mode")}
            {num("squelchDelaySearch2", "Squelch delay #2 in search mode")}
            {num("unmuteDelayAm", "Unmute delay (AM)")}
            {num("unmuteDelayFm", "Unmute delay (FM)")}
            {num("resumeDelay", "Resume delay time")}
            {num("maxLockoutsPerRange", "Max lockouts per range in SPCL")}
            {num("maxSearchTunesPerScanCycle", "Max search tunes per scan cycle", 65535)}
          </div>
        </Section>

        <Section title="ZeroMatic" note={`Ranges in raw units (0–${ZEROMATIC_MAX}).`}>
          <h3 style="margin-top:0.25rem">5K ranges</h3>
          <div class="form-grid">{["In low", "In high", "Out low", "Out high"].map((l, i) => arr("zeromaticFiveKRanges", i, l, ZEROMATIC_MAX))}</div>
          <h3>Other ranges</h3>
          <div class="form-grid">{["In low", "In high", "Out low", "Out high"].map((l, i) => arr("zeromaticOtherRanges", i, `${l} `, ZEROMATIC_MAX))}</div>
          <div class="form-grid">{num("zeromaticCheckDelay", "Check delay", 255, "ms")}</div>
        </Section>
      </div>
    </>
  );
}
