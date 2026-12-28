# SPDX-License-Identifier: GPL-3.0-or-later
"""Generate the language-neutral test vectors in spec/vectors/.

Known-answer cases are written out by hand from docs/radios/psr500/memory-map.md and
docs/radios/psr500/protocol.md (fields stated explicitly, bytes built by tests/synthetic.py,
which does not use the codec). Only the fuzz section asks the Python codec for
its answer. Every implementation (Python, TypeScript) must reproduce these.

Run from the repo root:  python python/tools/psr500/gen_vectors.py
"""
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(0, str(ROOT / "python" / "tests"))

from openpsr.radios.psr500.conventional import Conventional  # noqa: E402
from openpsr.radios.psr500 import transport  # noqa: E402
from synthetic import SAMPLE_RECORDS, raw_record  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from advanced_vectors import advanced  # noqa: E402
from checks_vectors import checks  # noqa: E402
from csvimport_vectors import csvimport_vectors  # noqa: E402
from csvio_vectors import csvio  # noqa: E402
from editing_vectors import change_cases, problem_cases, scan_list_cases, transfer_cases, welcome_cases  # noqa: E402
from general_vectors import general  # noqa: E402
from gr5_vectors import gr5_cases  # noqa: E402
from objects_vectors import objects  # noqa: E402
from remote_vectors import remote  # noqa: E402
from rules_vectors import rules_vectors  # noqa: E402
from search_vectors import search  # noqa: E402
from tgcsv_vectors import tgcsv_vectors  # noqa: E402
from trunking_vectors import trunking  # noqa: E402
from vscanner_vectors import vscanner  # noqa: E402

OUT = ROOT / "spec" / "vectors" / "psr500"

DEFAULTS = dict(
    tag="", frequencyHz=0, mode=0, superTrack=False, squelchType=0, squelchValue=0,
    scanLists=[], favorites=False, skywarn=False, priority=False, digitalAgc=False,
    attenuator=False, backlight=0, lockout=False, delayEnabled=False, delayTenths=0,
    audioBoost=False, alarm=0, ledLatch=False, ledColor=0, ledFlash=False,
)


def fields(**kw):
    d = dict(DEFAULTS)
    d.update(kw)
    return d


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def camel_fields(rec):
    out = {}
    for name in DEFAULTS:
        v = getattr(rec, snake(name))
        out[name] = sorted(v) if name == "scanLists" else v
    return out


def frames():
    hexs = lambda b: b.hex()  # noqa: E731
    cases = [
        ("get status", "41", "", "02410344"),
        ("get lcd", "4c", "", "024c034f"),
        ("clone C frame", "43", "00", "0243000346"),
        ("P frame, radio sends", "50", "01", "0250010354"),
        ("P frame, radio receives", "50", "03", "0250030356"),
    ]
    out = [dict(name=n, codeHex=c, dataHex=d, expectedHex=e) for n, c, d, e in cases]
    # checksum wraps mod 256
    f = transport.frame(b"\xf0", b"\xff\xff")
    out.append(dict(name="checksum wraps", codeHex="f0", dataHex="ffff", expectedHex=hexs(f)))
    checks = [
        dict(dataHex="00" * 128, check=0xFFFF),
        dict(dataHex="01" + "00" * 127, check=0xFFFE),
        dict(dataHex="ff" * 128, check=0xFFFF - 128 * 255),
        dict(dataHex=bytes(range(128)).hex(), check=0xFFFF - sum(range(128))),
    ]
    return dict(frames=out, blockChecks=checks, imageSize=transport.IMAGE_SIZE,
                blockCount=transport.EXPECTED_BLOCKS)


def conventional():
    known = [
        ("simplex, delay on, agc on", SAMPLE_RECORDS[0], fields(
            tag="SIMPLEX 2M", frequencyHz=146_520_000, mode=3, superTrack=True,
            scanLists=[1], digitalAgc=True, delayEnabled=True, delayTenths=20)),
        ("FM, CTCSS 100.0, priority, backlight on", SAMPLE_RECORDS[1], fields(
            tag="TEST REPEATER", frequencyHz=147_300_000, mode=1, squelchType=1,
            squelchValue=13, scanLists=[1, 2], priority=True, digitalAgc=True,
            backlight=1, delayEnabled=True, delayTenths=20)),
        ("NFM, DCS index 6", SAMPLE_RECORDS[2], fields(
            tag="DCS TEST", frequencyHz=154_445_000, mode=2, squelchType=2,
            squelchValue=6, scanLists=[1], digitalAgc=True, delayEnabled=True,
            delayTenths=20)),
        ("P25 NAC 293, every flag, DTMF alarm", SAMPLE_RECORDS[3], fields(
            tag="P25 TEST", frequencyHz=851_012_500, mode=3, superTrack=True,
            squelchType=3, squelchValue=0x293, scanLists=[1, 20], favorites=True,
            skywarn=True, priority=True, digitalAgc=True, attenuator=True, backlight=3,
            lockout=True, delayEnabled=True, delayTenths=250, audioBoost=True,
            alarm=7, ledLatch=True, ledColor=5, ledFlash=True)),
    ]
    decode = [dict(name=n, rawHex=r.hex(), fields=f) for n, r, f in known]

    base = raw_record(flags_a=0x42, alert=0, mode_sq=0x03 | 0x80)
    # (name, changes, {offset: expected byte hex}) - from single-setting changes; see docs/radios/psr500/memory-map.md
    edits = [
        ("mode AM", dict(mode=0), {0x1D: "80"}),
        ("mode NFM", dict(mode=2), {0x1D: "82"}),
        ("priority", dict(priority=True), {0x15: "43"}),
        ("lockout", dict(lockout=True), {0x15: "62"}),
        ("super track off", dict(superTrack=False), {0x1D: "03"}),
        ("audio boost", dict(audioBoost=True), {0x15: "c2"}),
        ("digital agc off", dict(digitalAgc=False), {0x15: "40"}),
        ("attenuator", dict(attenuator=True), {0x15: "46"}),
        ("backlight flash", dict(backlight=2), {0x15: "52"}),
        ("backlight on", dict(backlight=1), {0x15: "4a"}),
        ("alarm DTMF", dict(alarm=7), {0x16: "07"}),
        ("led color 5", dict(ledColor=5), {0x16: "50"}),
        ("led latch", dict(ledLatch=True), {0x16: "08"}),
        ("led flash", dict(ledFlash=True), {0x16: "80"}),
        ("delay 25.0 s", dict(delayTenths=250), {0x17: "fa"}),
        ("delay off", dict(delayEnabled=False), {0x15: "02"}),
        ("ctcss 100.0", dict(squelchType=1, squelchValue=13), {0x1D: "93", 0x1E: "0d", 0x1F: "00"}),
        ("dcs index 6", dict(squelchType=2, squelchValue=6), {0x1D: "a3", 0x1E: "06"}),
        ("nac 293", dict(squelchType=3, squelchValue=0x293), {0x1D: "b3", 0x1E: "93", 0x1F: "02"}),
        ("lists 2, 20, sky, fav", dict(scanLists=[2, 20], favorites=True, skywarn=True),
         {0: "00", 1: "02", 2: "00", 3: "38"}),
        ("list 20 only", dict(scanLists=[20]), {0: "00", 1: "00", 2: "00", 3: "08"}),
        # lists 9-16 live in byte 2 (not byte 0); found by adding a conventional object with
        # lists 01, 09 and 16 as saved: bytes 00 01 81 00
        ("lists 1, 9, 16", dict(scanLists=[1, 9, 16]), {0: "00", 1: "01", 2: "81", 3: "00"}),
        ("list 12 only", dict(scanLists=[12]), {0: "00", 1: "00", 2: "08", 3: "00"}),
        ("frequency 147.300", dict(frequencyHz=147_300_000), {0x1A: "a0", 0x1B: "98", 0x1C: "03"}),
        ("tag", dict(tag="NEW NAME"), {4: hex(ord("N"))[2:]}),
    ]
    edit_vectors = []
    for name, changes, expect in edits:
        rec = Conventional.decode(base)
        import dataclasses
        kw = {snake(k): (frozenset(v) if k == "scanLists" else v) for k, v in changes.items()}
        expected = dataclasses.replace(rec, **kw).encode(base)
        for off, hx in expect.items():
            assert expected[off] == int(hx, 16), (name, off, expected[off], hx)
        edit_vectors.append(dict(
            name=name, baseHex=base.hex(), changes=changes, expectedHex=expected.hex(),
            expectBytes={str(k): v for k, v in expect.items()}))

    invalid = [
        ("tag too long", dict(tag="X" * 17)),
        ("tag not ascii", dict(tag="café")),
        ("tag with a tab", dict(tag="A\tB")),
        ("tag with a delete character", dict(tag="A\x7f")),
        ("frequency not multiple of 625", dict(frequencyHz=146_520_001)),
        ("mode out of range", dict(mode=4)),
        ("scan list 21", dict(scanLists=[21])),
        ("scan list 0", dict(scanLists=[0])),
        ("led color out of range", dict(ledColor=8)),
        ("delay out of range", dict(delayTenths=256)),
        ("backlight out of range", dict(backlight=4)),
    ]

    # Unknown bytes/bits must survive, so an arbitrary 32 bytes round-trips.
    rng = random.Random(20261201)
    fuzz = []
    for _ in range(60):
        raw = rng.randbytes(32)
        fuzz.append(dict(rawHex=raw.hex(), fields=camel_fields(Conventional.decode(raw))))

    return dict(decode=decode, edits=edit_vectors,
                invalid=[dict(name=n, baseHex=base.hex(), changes=c) for n, c in invalid],
                fuzz=fuzz)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in (("transport", frames()), ("conventional", conventional()),
                       ("general", general()), ("advanced", advanced()),
                       ("trunking", trunking()), ("objects", objects()),
                       ("search", search()), ("checks", checks()), ("problems", problem_cases()), ("scanlists", scan_list_cases()), ("welcome", welcome_cases()), ("changes", change_cases()), ("transfer", transfer_cases()), ("gr5", gr5_cases()), ("csvio", csvio()), ("csvimport", csvimport_vectors()), ("rules", rules_vectors()), ("tgcsv", tgcsv_vectors()), ("remote", remote()),
                       ("vscanner", vscanner())):
        (OUT / f"{name}.json").write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")
        print("wrote", OUT / f"{name}.json")


if __name__ == "__main__":
    main()
