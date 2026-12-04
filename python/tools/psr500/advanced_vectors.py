# SPDX-License-Identifier: GPL-3.0-or-later
"""Weather/Advanced vectors for spec/vectors/psr500/advanced.json.

Imported by gen_vectors.py. Expected bytes are written by hand from
docs/radios/psr500/memory-map.md (the Weather/Advanced experiments); inputs come from
tests/synthetic.py:advanced_header, which does not use the codec.
"""
import dataclasses
import random

from openpsr.radios.psr500.advanced import decode_advanced, encode_advanced
from openpsr.radios.psr500.general import GENERAL_LEN, CHECKSUM_OFF, general_checksum
from synthetic import advanced_header

SAME_DEFAULT = [dict(name=f"SAME {i + 1:02d}", location="******", event="***",
                     enabled=(i == 0), lockedOut=False, alert=1) for i in range(10)]

ADEFAULTS = dict(
    wxAttenuation=[False] * 7, wxPriorityChannel=0, wxCheckInterval=60, alarmLength=0,
    alarmListen=90, toneDetectThreshold=20, toneDetectTimeout=5,
    motorolaDelayTime=150, motorolaEndToneThreshold=80, motorolaEndTonePattern=0x2B2B,
    p25CcHd2Timeout=30, p25VcSqTimeout=50, p25VcVfTimeout=100,
    hd2QualifyAnalog=75, hd2QualifyDigital=100, hd2MuteTime=500,
    signalBars=[190, 230, 260, 290, 320], tuneModeText=0, ledShowsRssi=False,
    edacsGcgUnmuteDelay=18, edacsEndToneThreshold=10, edacsEndToneHoldoff=35,
    hd5FadeDelay=2000, hd5SearchDelay=500, hd5QueryInterval=100,
    squelchTimeoutSameBand=10, squelchTimeoutDifferentBand=15, rfFadeTime=10,
    digitalDetectTime=60, noiseThreshold=20,
    squelchDelayScan=5, squelchDelaySearch1=10, squelchDelaySearch2=5,
    unmuteDelayAm=150, unmuteDelayFm=50, resumeDelay=20, maxLockoutsPerRange=5,
    maxSearchTunesPerScanCycle=20,
    zeromaticFiveKRanges=[252, 527, 210, 594], zeromaticOtherRanges=[210, 558, 174, 633],
    zeromaticCheckDelay=5, sameEntries=SAME_DEFAULT,
)


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def afields(**kw):
    d = {k: ([dict(e) for e in v] if k == "sameEntries" else list(v) if isinstance(v, list) else v)
         for k, v in ADEFAULTS.items()}
    d.update(kw)
    return d


def acamel(cfg):
    out = {}
    for f in dataclasses.fields(cfg):
        parts = f.name.split("_")
        out[parts[0] + "".join(p.title() for p in parts[1:])] = getattr(cfg, f.name)
    return out


def same(**entries):
    """SAME_DEFAULT with entry N (1-based, keyword eN) updated."""
    out = [dict(e) for e in SAME_DEFAULT]
    for key, upd in entries.items():
        out[int(key[1:]) - 1].update(upd)
    return out


def _checksum_holds(buf):
    return (sum(buf[:CHECKSUM_OFF]) + int.from_bytes(buf[CHECKSUM_OFF:CHECKSUM_OFF + 2], "little")) & 0xFFFF == 5


# (name, changes, {offset: expected byte}); expectations derived by hand from docs/radios/psr500/memory-map.md
# and the values saved in the Weather/Advanced experiments.
EDITS = [
    ("wx attenuator channels 1,3,7", dict(wxAttenuation=[True, False, True, False, False, False, True]),
     {0x59E: "45"}),
    ("wx attenuator channel 4 only", dict(wxAttenuation=[False, False, False, True, False, False, False]),
     {0x59E: "08"}),
    ("wx priority channel 3", dict(wxPriorityChannel=3), {0x59F: "03"}),
    ("wx check interval 9 s", dict(wxCheckInterval=90), {0x5A0: "5a"}),
    ("alarm length 101", dict(alarmLength=101), {0x5A1: "65", 0x5A2: "00"}),
    # 256 typed into these fields was saved as 00 01, and 300..303 as 2C 01..2F 01
    ("alarm length 256 is 16-bit", dict(alarmLength=256), {0x5A1: "00", 0x5A2: "01"}),
    ("alarm listen 65535", dict(alarmListen=65535), {0x6F7: "ff", 0x6F8: "ff"}),
    ("max search tunes 256", dict(maxSearchTunesPerScanCycle=256), {0x6C9: "00", 0x6CA: "01"}),
    ("motorola delay 300", dict(motorolaDelayTime=300), {0x6E6: "2c", 0x6E7: "01"}),
    ("hd2 qualify analog 301", dict(hd2QualifyAnalog=301), {0x6DF: "2d", 0x6E0: "01"}),
    ("hd2 qualify digital 302", dict(hd2QualifyDigital=302), {0x6F3: "2e", 0x6F4: "01"}),
    ("hd5 query interval 303", dict(hd5QueryInterval=303), {0x6E3: "2f", 0x6E4: "01"}),
    ("alarm listen 102", dict(alarmListen=102), {0x6F7: "66", 0x6F8: "00"}),
    ("tone detect threshold 103", dict(toneDetectThreshold=103), {0x5A4: "67"}),
    ("tone detect timeout 104", dict(toneDetectTimeout=104), {0x5A3: "68"}),
    ("motorola delay 111", dict(motorolaDelayTime=111), {0x6E6: "6f", 0x6E7: "00"}),
    ("motorola end tone threshold 112", dict(motorolaEndToneThreshold=112), {0x6E8: "70"}),
    ("motorola end tone pattern 1234 hex", dict(motorolaEndTonePattern=0x1234), {0x6F9: "34", 0x6FA: "12"}),
    ("p25 cc hd2 timeout 113", dict(p25CcHd2Timeout=113), {0x6EC: "71"}),
    ("p25 vc sq timeout 114", dict(p25VcSqTimeout=114), {0x6ED: "72"}),
    ("p25 vc vf timeout 115", dict(p25VcVfTimeout=115), {0x6EE: "73"}),
    ("hd2 qualify analog 116", dict(hd2QualifyAnalog=116), {0x6DF: "74", 0x6E0: "00"}),
    ("hd2 qualify digital 117", dict(hd2QualifyDigital=117), {0x6F3: "75", 0x6F4: "00"}),
    ("hd2 mute time 518", dict(hd2MuteTime=518), {0x6DD: "06", 0x6DE: "02"}),
    ("signal bars 191..321", dict(signalBars=[191, 231, 261, 291, 321]),
     {0x4D: "bf", 0x4F: "e7", 0x51: "05", 0x53: "23", 0x55: "41"}),
    ("signal bar 1 at 750", dict(signalBars=[750, 230, 260, 290, 320]), {0x4D: "ee", 0x4E: "02"}),
    ("tune mode text ZeroMatic", dict(tuneModeText=2), {0x6D6: "02"}),
    ("led shows rssi", dict(ledShowsRssi=True), {0x6F0: "aa"}),
    ("edacs gcg unmute delay 118", dict(edacsGcgUnmuteDelay=118), {0x6EA: "76"}),
    ("edacs end tone threshold 119", dict(edacsEndToneThreshold=119), {0x6E9: "77"}),
    ("edacs end tone holdoff 120", dict(edacsEndToneHoldoff=120), {0x6EB: "78"}),
    ("hd5 fade delay 2121", dict(hd5FadeDelay=2121), {0x6DB: "49", 0x6DC: "08"}),
    ("hd5 search delay 522", dict(hd5SearchDelay=522), {0x6E1: "0a", 0x6E2: "02"}),
    ("hd5 query interval 123", dict(hd5QueryInterval=123), {0x6E3: "7b", 0x6E4: "00"}),
    ("squelch timeout same band 124", dict(squelchTimeoutSameBand=124), {0x6C7: "7c"}),
    ("squelch timeout different band 125", dict(squelchTimeoutDifferentBand=125), {0x6C8: "7d"}),
    ("rf fade time 126", dict(rfFadeTime=126), {0x6CB: "7e"}),
    ("digital detect time 127", dict(digitalDetectTime=127), {0x6E5: "7f"}),
    ("noise threshold 128", dict(noiseThreshold=128), {0x6F5: "80"}),
    ("squelch delay scan 129", dict(squelchDelayScan=129), {0x6CC: "81"}),
    ("squelch delay search 1 130", dict(squelchDelaySearch1=130), {0x6CE: "82"}),
    ("squelch delay search 2 131", dict(squelchDelaySearch2=131), {0x6CD: "83"}),
    ("unmute delay am 152", dict(unmuteDelayAm=152), {0x6CF: "98"}),
    ("unmute delay fm 53", dict(unmuteDelayFm=53), {0x6D0: "35"}),
    ("resume delay 132", dict(resumeDelay=132), {0x6D4: "84"}),
    ("max lockouts per range 133", dict(maxLockoutsPerRange=133), {0x6D1: "85"}),
    ("max search tunes 134", dict(maxSearchTunesPerScanCycle=134), {0x6C9: "86", 0x6CA: "00"}),
    # 1023 is saved as FF 03; 1024 is refused
    ("zeromatic 5k in low 1023, the maximum", dict(zeromaticFiveKRanges=[1023, 527, 210, 594]),
     {0x589: "ff", 0x58A: "03"}),
    ("zeromatic 5k ranges 301/602/303/604", dict(zeromaticFiveKRanges=[301, 602, 303, 604]),
     {0x589: "2d", 0x58A: "01", 0x58B: "5a", 0x58D: "2f", 0x58E: "01", 0x58F: "5c"}),
    ("zeromatic other ranges 305/606/307/608", dict(zeromaticOtherRanges=[305, 606, 307, 608]),
     {0x591: "31", 0x592: "01", 0x593: "5e", 0x595: "33", 0x596: "01", 0x597: "60"}),
    ("zeromatic check delay 135", dict(zeromaticCheckDelay=135), {0x599: "87"}),
    ("same entry 1 as edited and saved",
     dict(sameEntries=same(e1=dict(name="TESTNAME", location="012345", event="FFW", enabled=True,
                                   lockedOut=True, alert=3))),
     {0x5A5: "54", 0x5A6: "45", 0x5A7: "53", 0x5A8: "54", 0x5A9: "4e", 0x5AA: "41", 0x5AB: "4d",
      0x5AC: "45", 0x5AD: "00", 0x5B6: "30", 0x5B7: "31", 0x5B8: "32", 0x5B9: "33", 0x5BA: "34",
      0x5BB: "35", 0x5BD: "46", 0x5BE: "46", 0x5BF: "57", 0x5C1: "17"}),
    ("same entry 1 disabled", dict(sameEntries=same(e1=dict(enabled=False))), {0x5C1: "02"}),
    ("same entry 2 enabled", dict(sameEntries=same(e2=dict(enabled=True))), {0x5DE: "12"}),
    ("same entry 3 alert none", dict(sameEntries=same(e3=dict(alert=0))), {0x5FB: "00"}),
    ("same entry 4 locked out", dict(sameEntries=same(e4=dict(lockedOut=True))), {0x618: "03"}),
    ("same entry 10 renamed NWS", dict(sameEntries=same(e10=dict(name="NWS"))),
     {0x6AA: "4e", 0x6AB: "57", 0x6AC: "53", 0x6AD: "00"}),
]

# edits that can be combined into one image: everything except the SAME-entry edits
# that touch the same entries
_COMBINE_SKIP = {"same entry 1 disabled", "wx attenuator channel 4 only", "signal bar 1 at 750"}


def advanced():
    base = advanced_header()
    base_noise = advanced_header(noise_seed=11)

    combined = [e for e in EDITS if e[0] not in _COMBINE_SKIP and not e[0].startswith("same entry")
                or e[0] == "same entry 1 as edited and saved"]
    custom_patch = {}
    custom_changes = {}
    for _name, changes, expect in combined:
        custom_patch.update({off: int(hx, 16) for off, hx in expect.items()})
        custom_changes.update(changes)
    custom = advanced_header(patch=custom_patch)

    decode = [
        dict(name="factory defaults", base="clean", fields=afields()),
        dict(name="every setting different", base="custom", fields=afields(**custom_changes)),
    ]

    edit_vectors = []
    for suffix, bname, hdr in (("", "clean", base), (" (noise base)", "noise", base_noise)):
        for name, changes, expect in EDITS:
            cfg = dataclasses.replace(decode_advanced(hdr), **{snake(k): v for k, v in changes.items()})
            out = encode_advanced(cfg, hdr)
            assert _checksum_holds(out), name
            if not suffix:
                for off, hx in expect.items():
                    assert out[off] == int(hx, 16), (name, hex(off), out[off], hx)
            allowed = {int(o) for o in expect} | {CHECKSUM_OFF, CHECKSUM_OFF + 1}
            if "sameEntries" in changes:
                before = decode_advanced(hdr).same_entries
                for i, e in enumerate(changes["sameEntries"]):
                    if e["name"] != before[i]["name"]:
                        allowed |= set(range(0x5A5 + 29 * i, 0x5A5 + 29 * i + 16))
            moved = {i for i in range(GENERAL_LEN) if out[i] != hdr[i]}
            assert moved <= allowed, (name, sorted(map(hex, moved - allowed)))
            edit_vectors.append(dict(
                name=name + suffix, base=bname, changes=changes,
                expectedDiff={str(i): f"{out[i]:02x}" for i in sorted(moved)},
                expectBytes={str(k): v for k, v in expect.items()},
                allowedChangedOffsets=sorted(allowed)))

    wx = [False] * 7
    invalid = [
        ("wx priority channel 8", dict(wxPriorityChannel=8)),
        ("wx attenuation wrong length", dict(wxAttenuation=[True] * 6)),
        ("one-byte value 256", dict(rfFadeTime=256)),
        ("zeromatic check delay 256", dict(zeromaticCheckDelay=256)),
        ("two-byte value 65536", dict(alarmLength=65536)),
        ("one-byte value negative", dict(noiseThreshold=-1)),
        ("tune mode text 4", dict(tuneModeText=4)),
        ("signal bar 751", dict(signalBars=[751, 230, 260, 290, 320])),
        ("signal bars wrong length", dict(signalBars=[1, 2, 3])),
        ("hd5 fade delay 65536", dict(hd5FadeDelay=65536)),
        ("end tone pattern 65536", dict(motorolaEndTonePattern=0x10000)),
        ("zeromatic range 1024", dict(zeromaticFiveKRanges=[1024, 527, 210, 594])),
        ("zeromatic range wrong length", dict(zeromaticOtherRanges=[1, 2, 3])),
        ("same wrong count", dict(sameEntries=SAME_DEFAULT[:9])),
        ("same name too long", dict(sameEntries=same(e1=dict(name="X" * 17)))),
        ("same name not ascii", dict(sameEntries=same(e1=dict(name="café")))),
        ("same name control character", dict(sameEntries=same(e1=dict(name="a\tb")))),
        ("same location 5 chars", dict(sameEntries=same(e1=dict(location="12345")))),
        ("same location letters", dict(sameEntries=same(e1=dict(location="ABCDEF")))),
        ("same event lowercase", dict(sameEntries=same(e1=dict(event="ffw")))),
        ("same event 2 chars", dict(sameEntries=same(e1=dict(event="FF")))),
        ("same alert 8", dict(sameEntries=same(e1=dict(alert=8)))),
        ("same alert negative", dict(sameEntries=same(e1=dict(alert=-1)))),
    ]
    del wx

    rng = random.Random(20261203)
    fuzz = []
    for _ in range(12):
        h = bytearray(rng.randbytes(GENERAL_LEN))
        h[CHECKSUM_OFF:CHECKSUM_OFF + 2] = general_checksum(h).to_bytes(2, "little")
        fuzz.append(dict(headerHex=bytes(h).hex(), fields=acamel(decode_advanced(bytes(h)))))

    return dict(
        headerLength=GENERAL_LEN, checksumOffset=CHECKSUM_OFF,
        bases=dict(clean=base.hex(), custom=custom.hex(), noise=base_noise.hex()),
        decode=decode, edits=edit_vectors,
        invalid=[dict(name=n, base="clean", changes=c) for n, c in invalid],
        fuzz=fuzz)
