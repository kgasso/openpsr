# SPDX-License-Identifier: GPL-3.0-or-later
"""The Python Weather/Advanced codec must satisfy spec/vectors/psr500/advanced.json."""
import dataclasses
import json

import pytest

from openpsr.radios.psr500.advanced import AdvancedConfig, AdvancedError, decode_advanced, encode_advanced
from openpsr.radios.psr500.general import (CHECKSUM_OFF, GENERAL_LEN, decode_general, encode_general,
                             general_checksum_ok)
from openpsr.radios.psr500.image import Image

from conftest import ROOT
from synthetic import advanced_header, build_image

A = json.loads((ROOT / "spec" / "vectors" / "psr500" / "advanced.json").read_text(encoding="utf-8"))
BASES = {k: bytes.fromhex(v) for k, v in A["bases"].items()}


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def camel(cfg):
    out = {}
    for f in dataclasses.fields(cfg):
        parts = f.name.split("_")
        out[parts[0] + "".join(p.title() for p in parts[1:])] = getattr(cfg, f.name)
    return out


def apply(cfg, changes):
    return dataclasses.replace(cfg, **{snake(k): v for k, v in changes.items()})


def test_constants():
    assert GENERAL_LEN == A["headerLength"] and CHECKSUM_OFF == A["checksumOffset"]


@pytest.mark.parametrize("v", A["decode"], ids=lambda v: v["name"])
def test_decode(v):
    h = BASES[v["base"]]
    cfg = decode_advanced(h)
    assert camel(cfg) == v["fields"]
    assert encode_advanced(cfg, h) == h


@pytest.mark.parametrize("v", A["edits"], ids=lambda v: v["name"])
def test_edits(v):
    base = BASES[v["base"]]
    out = encode_advanced(apply(decode_advanced(base), v["changes"]), base)
    diff = {str(i): f"{out[i]:02x}" for i in range(len(out)) if out[i] != base[i]}
    assert diff == v["expectedDiff"]
    assert set(map(int, diff)) <= set(v["allowedChangedOffsets"])
    assert general_checksum_ok(out)


@pytest.mark.parametrize("v", A["invalid"], ids=lambda v: v["name"])
def test_invalid(v):
    base = BASES[v["base"]]
    with pytest.raises(AdvancedError):
        encode_advanced(apply(decode_advanced(base), v["changes"]), base)


def test_fuzz():
    for v in A["fuzz"]:
        h = bytes.fromhex(v["headerHex"])
        cfg = decode_advanced(h)
        assert camel(cfg) == v["fields"]
        assert encode_advanced(cfg, h) == h


def test_too_short():
    with pytest.raises(AdvancedError):
        decode_advanced(b"\x00" * 100)


def test_factory_defaults_match_dataclass_defaults():
    assert decode_advanced(advanced_header()) == AdvancedConfig()


def test_composes_with_general_codec():
    base = BASES["noise"]
    g0 = decode_general(base)
    a1 = encode_advanced(dataclasses.replace(decode_advanced(base), led_shows_rssi=True, alarm_length=9), base)
    assert decode_general(a1) == g0
    g1 = encode_general(dataclasses.replace(decode_general(a1), key_beeps=not g0.key_beeps), a1)
    assert decode_advanced(g1).led_shows_rssi and decode_advanced(g1).alarm_length == 9
    assert general_checksum_ok(g1)


def test_sixteen_bit_timers_use_both_bytes():
    h = bytearray(BASES["noise"])
    h[0x6DF:0x6E1] = b"-"
    assert decode_advanced(bytes(h)).hd2_qualify_analog == 301
    out = encode_advanced(dataclasses.replace(decode_advanced(bytes(h)), hd2_qualify_analog=200), bytes(h))
    assert out[0x6DF:0x6E1] == bytes([200, 0])


def test_same_name_stops_at_nul():
    h = bytearray(BASES["clean"])
    h[0x5A5:0x5A9] = b"AB\x00Z"
    assert decode_advanced(bytes(h)).same_entries[0]["name"] == "AB"


def test_image_integration():
    data = bytearray(build_image())
    data[:GENERAL_LEN] = advanced_header(noise_seed=3)
    img = Image(bytes(data))
    img.set_advanced(dataclasses.replace(img.get_advanced(), wx_priority_channel=5))
    new = img.tobytes()
    assert new[0x59F] == 5 and general_checksum_ok(new)
    assert new[GENERAL_LEN:] == bytes(data[GENERAL_LEN:])
