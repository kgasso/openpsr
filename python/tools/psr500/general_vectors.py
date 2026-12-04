# SPDX-License-Identifier: GPL-3.0-or-later
"""General Configuration vectors for spec/vectors/psr500/general.json.

Imported by gen_vectors.py. Expected bytes are written by hand from
docs/radios/psr500/memory-map.md (the single-change experiments); inputs come from
tests/synthetic.py:general_header, which does not use the codec.
"""
import dataclasses
import random

from openpsr.radios.psr500.general import GENERAL_LEN, CHECKSUM_OFF, decode_general, encode_general, general_checksum
from synthetic import general_header

GDEFAULTS = dict(
    welcome=[" - Welcome To -", "Object Oriented", "Digital Trunking", "   RADIOSHACK"],
    digitalAgc=True, keyRepeat=True, superTrack=True, keyBeeps=True, displayContrast=16,
    priorityOnWhenScanning=False, priorityInterruptsTalkgroup=True, ignoreToneSettings=False,
    channelsPerCheck=0, checkInterval=20, soundMode=0, alerts=0,
    enableHitCounts=False, tempLockoutRequiresFunc=False, showTrunkingChannel=False,
    dupeCheckChecksTone=True, wildcardIgnoresStoredTalkgroups=True, useRadioIdAlertValues=False,
    enableFlexStep=False, showCcInformation=False, enableCcDump=False, enableDspDump=False,
    enableRadioIdDisplay=False, useCanadianBandPlan=False,
    lcdBlinkOn=50, lcdBlinkOff=150, ledBlinkOn=5, ledBlinkOff=50,
    backlightMode=0, backlightArea=0, backlightLevel=0, dimLed=1, backlightTimeout=5,
    batteryType=1, lowBatteryAlert=30, batteryChargeTime=99, defaultScanList=1,
    scanListEnabled=[True] + [False] * 19,
    scanListNames=[f"Scan List {i:02d}" for i in range(1, 21)],
    quickText=["Fire $", "Police $", "Sheriff $", "City $", "County $", "State $",
               "Qtxt 7 $", "Qtxt 8 $", "Qtxt 9 $", "Qtxt 0 $"],
    ledPresets=[[0, 0, 0], [255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255],
                [0, 0, 255], [255, 0, 255], [255, 255, 255]],
    batteryThresholds=[511, 502, 497, 484, 471, 462, 444, 430, 502, 493, 480, 466],
)


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def gfields(**kw):
    d = {k: (list(v) if isinstance(v, list) else v) for k, v in GDEFAULTS.items()}
    d.update(kw)
    return d


def gcamel(cfg):
    out = {}
    for f in dataclasses.fields(cfg):
        parts = f.name.split("_")
        out[parts[0] + "".join(p.title() for p in parts[1:])] = getattr(cfg, f.name)
    return out


def _checksum_holds(buf):
    return (sum(buf[:CHECKSUM_OFF]) + int.from_bytes(buf[CHECKSUM_OFF:CHECKSUM_OFF + 2], "little")) & 0xFFFF == 5


def general():
    base = general_header()
    base_noise = general_header(noise_seed=7)

    custom_patch = {0x02: 0x24, 0x4C: 0x01, 0x4B: 2, 0x6D5: 0x01, 0x6F0: 0x55, 0x07: 0xE6,
                    0x06: 3, 0x08: 12, 0x09: 31, 0x57: 0, 0x29A: 22, 0x6EF: 0, 0x6F1: 7,
                    0x6F2: 100, 0x6F6: 0, 0x6D7: 1, 0x6D8: 250, 0x6D9: 2, 0x6DA: 3,
                    0x143: 0, 0x155: 1, 0x299: 1}
    custom = general_header(patch=custom_patch)
    decode = [
        dict(name="factory defaults", base="clean", fields=gfields()),
        dict(name="every setting different", base="custom", fields=gfields(
            digitalAgc=False, keyRepeat=True, superTrack=True, keyBeeps=False,
            displayContrast=31, priorityOnWhenScanning=True, priorityInterruptsTalkgroup=False,
            ignoreToneSettings=True, channelsPerCheck=7, checkInterval=100, soundMode=1, alerts=2,
            enableHitCounts=True, tempLockoutRequiresFunc=True, showTrunkingChannel=False,
            dupeCheckChecksTone=False, wildcardIgnoresStoredTalkgroups=False,
            useRadioIdAlertValues=True, enableFlexStep=False, showCcInformation=True,
            enableCcDump=False, enableDspDump=False, enableRadioIdDisplay=True,
            useCanadianBandPlan=True, lcdBlinkOn=1, lcdBlinkOff=250, ledBlinkOn=2, ledBlinkOff=3,
            backlightMode=3, backlightArea=2, backlightLevel=1, dimLed=0, backlightTimeout=12,
            batteryType=0, lowBatteryAlert=0, batteryChargeTime=0, defaultScanList=22,
            scanListEnabled=[False, True] + [False] * 17 + [True])),
    ]

    sle = GDEFAULTS["scanListEnabled"]
    sln = GDEFAULTS["scanListNames"]
    qt = GDEFAULTS["quickText"]
    pre = GDEFAULTS["ledPresets"]
    wel = GDEFAULTS["welcome"]
    # (name, changes, {offset: expected byte}); expectations derived by hand from docs/radios/psr500/memory-map.md
    edits = [
        ("digital agc off", dict(digitalAgc=False), {0x02: "2d"}),
        ("key repeat off", dict(keyRepeat=False), {0x02: "2b"}),
        ("supertrack off", dict(superTrack=False), {0x02: "0f"}),
        ("key beeps off", dict(keyBeeps=False), {0x4C: "00"}),
        ("priority on when scanning", dict(priorityOnWhenScanning=True), {0x6F0: "a3"}),
        ("priority interrupts talkgroup off", dict(priorityInterruptsTalkgroup=False), {0x6F0: "a0"}),
        ("ignore tone on", dict(ignoreToneSettings=True), {0x6F0: "a6"}),
        ("temp L/O requires func", dict(tempLockoutRequiresFunc=True), {0x6F0: "b2"}),
        ("dupe check tone off", dict(dupeCheckChecksTone=False), {0x6F0: "82"}),
        ("show cc information", dict(showCcInformation=True), {0x6F0: "e2"}),
        ("wildcard ignores off", dict(wildcardIgnoresStoredTalkgroups=False), {0x6F0: "22"}),
        ("hit counts on (inverted bit)", dict(enableHitCounts=True), {0x6D5: "01"}),
        ("cc dump", dict(enableCcDump=True), {0x6D5: "07"}),
        ("show trunking channel", dict(showTrunkingChannel=True), {0x6D5: "23"}),
        ("dsp dump", dict(enableDspDump=True), {0x6D5: "43"}),
        ("flexstep", dict(enableFlexStep=True), {0x6D5: "83"}),
        ("radio id display", dict(enableRadioIdDisplay=True), {0x07: "30"}),
        ("canadian band plan", dict(useCanadianBandPlan=True), {0x07: "50"}),
        ("radio id alert values", dict(useRadioIdAlertValues=True), {0x07: "90"}),
        ("sound stealth", dict(soundMode=1), {0x4C: "05"}),
        ("alerts off", dict(alerts=3), {0x4B: "03"}),
        ("backlight area keypad only", dict(backlightArea=2), {0x07: "12"}),
        ("backlight level off", dict(backlightLevel=2), {0x07: "18"}),
        ("dim led bright", dict(dimLed=0), {0x07: "00"}),
        ("backlight mode stealth", dict(backlightMode=4), {0x06: "04"}),
        ("backlight timeout 8", dict(backlightTimeout=8), {0x08: "08"}),
        ("contrast 20", dict(displayContrast=20), {0x09: "14"}),
        ("battery type nicad", dict(batteryType=2), {0x57: "02"}),
        ("low battery alert 35", dict(lowBatteryAlert=35), {0x6F6: "23"}),
        ("charge time 94", dict(batteryChargeTime=94), {0x6EF: "5e"}),
        ("channels per check 5", dict(channelsPerCheck=5), {0x6F1: "05"}),
        ("check interval 25", dict(checkInterval=25), {0x6F2: "19"}),
        ("lcd blink on 55", dict(lcdBlinkOn=55), {0x6D7: "37"}),
        ("lcd blink off 155", dict(lcdBlinkOff=155), {0x6D8: "9b"}),
        ("led blink on 10", dict(ledBlinkOn=10), {0x6D9: "0a"}),
        ("led blink off 55", dict(ledBlinkOff=55), {0x6DA: "37"}),
        ("default scan list 4", dict(defaultScanList=4), {0x29A: "04"}),
        ("scan list 2 enabled", dict(scanListEnabled=[True, True] + [False] * 18), {0x155: "01"}),
        ("scan list 1 disabled", dict(scanListEnabled=[False] * 20), {0x143: "00"}),
        ("scan list 2 renamed", dict(scanListNames=sln[:1] + ["MY LIST"] + sln[2:]),
         {0x144: "4d", 0x145: "59"}),
        ("welcome line 1", dict(welcome=["HELLO"] + wel[1:]), {0x0A: "48", 0x0B: "45"}),
        ("quick text 1", dict(quickText=["Hi $"] + qt[1:]), {0x70: "48", 0x73: "24"}),
        ("led preset 1 half red", dict(ledPresets=[pre[0], [128, 0, 0]] + pre[2:]), {0x11D: "80"}),
    ]

    edit_vectors = []
    for suffix, bname, hdr in (("", "clean", base), (" (noise base)", "noise", base_noise)):
        for name, changes, expect in edits:
            cfg = dataclasses.replace(decode_general(hdr), **{snake(k): v for k, v in changes.items()})
            out = encode_general(cfg, hdr)
            assert _checksum_holds(out), name
            if not suffix:
                for off, hx in expect.items():
                    assert out[off] == int(hx, 16), (name, hex(off), out[off], hx)
            # strings rewrite whole 16-byte fields, so allow the field span for text edits
            allowed = {int(o) for o in expect} | {CHECKSUM_OFF, CHECKSUM_OFF + 1}
            for key in changes:
                if key == "welcome":
                    allowed |= set(range(0x0A, 0x4A))
                elif key == "quickText":
                    allowed |= set(range(0x70, 0x11A))
                elif key == "scanListNames":
                    allowed |= {0x132 + 18 * i + k for i in range(20) for k in range(16)}
                elif key == "ledPresets":
                    allowed |= set(range(0x11A, 0x132))
            moved = {i for i in range(GENERAL_LEN) if out[i] != hdr[i]}
            assert moved <= allowed, (name, sorted(map(hex, moved - allowed)))
            edit_vectors.append(dict(
                name=name + suffix, base=bname, changes=changes,
                expectedDiff={str(i): f"{out[i]:02x}" for i in sorted(moved)},
                expectBytes={str(k): v for k, v in expect.items()},
                allowedChangedOffsets=sorted(allowed)))

    invalid = [
        ("welcome line too long", dict(welcome=["X" * 17] + wel[1:])),
        ("welcome not ascii", dict(welcome=["café"] + wel[1:])),
        ("welcome wrong count", dict(welcome=["a", "b", "c"])),
        ("contrast 0", dict(displayContrast=0)),
        ("contrast 32", dict(displayContrast=32)),
        ("blink 0", dict(ledBlinkOn=0)),
        ("blink 251", dict(lcdBlinkOff=251)),
        ("sound mode 2", dict(soundMode=2)),
        ("alerts 4", dict(alerts=4)),
        ("backlight mode 5", dict(backlightMode=5)),
        ("backlight area 3", dict(backlightArea=3)),
        ("backlight level 3", dict(backlightLevel=3)),
        ("battery type 3", dict(batteryType=3)),
        ("default scan list 23", dict(defaultScanList=23)),
        ("charge time 100", dict(batteryChargeTime=100)),
        ("scan list name too long", dict(scanListNames=["X" * 17] + sln[1:])),
        ("scan list enabled wrong length", dict(scanListEnabled=[True] * 19)),
        ("quick text control char", dict(quickText=["a\tb"] + qt[1:])),
        ("led preset out of range", dict(ledPresets=[[256, 0, 0]] + pre[1:])),
    ]

    rng = random.Random(20261202)
    fuzz = []
    for _ in range(12):
        h = bytearray(rng.randbytes(GENERAL_LEN))
        h[CHECKSUM_OFF:CHECKSUM_OFF + 2] = general_checksum(h).to_bytes(2, "little")
        fuzz.append(dict(headerHex=bytes(h).hex(), fields=gcamel(decode_general(bytes(h)))))

    return dict(
        headerLength=GENERAL_LEN, checksumOffset=CHECKSUM_OFF, checksumTarget=5,
        bases=dict(clean=base.hex(), custom=custom.hex(), noise=base_noise.hex()),
        checksumCases=[dict(base=n, checksum=general_checksum(h))
                       for n, h in (("clean", base), ("custom", custom), ("noise", base_noise))],
        decode=decode, edits=edit_vectors,
        invalid=[dict(name=n, base="clean", changes=c) for n, c in invalid],
        fuzz=fuzz)
