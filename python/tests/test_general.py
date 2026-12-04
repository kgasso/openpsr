# SPDX-License-Identifier: GPL-3.0-or-later
"""The Python General Configuration codec must satisfy spec/vectors/psr500/general.json."""
import dataclasses
import json

import pytest

from openpsr.radios.psr500.general import (CHECKSUM_OFF, GENERAL_LEN, LED_PRESET_DEFAULTS, GeneralError, decode_general,
                             encode_general, general_checksum, general_checksum_ok)
from openpsr.radios.psr500.image import Image

from conftest import ROOT
from synthetic import build_image, general_header

G = json.loads((ROOT / "spec" / "vectors" / "psr500" / "general.json").read_text(encoding="utf-8"))
BASES = {k: bytes.fromhex(v) for k, v in G["bases"].items()}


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
    assert GENERAL_LEN == G["headerLength"] and CHECKSUM_OFF == G["checksumOffset"]


@pytest.mark.parametrize("v", G["checksumCases"], ids=lambda v: v["base"])
def test_checksum(v):
    h = BASES[v["base"]]
    assert general_checksum(h) == v["checksum"]
    assert general_checksum_ok(h)


@pytest.mark.parametrize("v", G["decode"], ids=lambda v: v["name"])
def test_decode(v):
    h = BASES[v["base"]]
    cfg = decode_general(h)
    assert camel(cfg) == v["fields"]
    assert encode_general(cfg, h) == h


@pytest.mark.parametrize("v", G["edits"], ids=lambda v: v["name"])
def test_edits(v):
    base = BASES[v["base"]]
    out = encode_general(apply(decode_general(base), v["changes"]), base)
    diff = {str(i): f"{out[i]:02x}" for i in range(len(out)) if out[i] != base[i]}
    assert diff == v["expectedDiff"]
    assert set(map(int, diff)) <= set(v["allowedChangedOffsets"])
    assert general_checksum_ok(out)


@pytest.mark.parametrize("v", G["invalid"], ids=lambda v: v["name"])
def test_invalid(v):
    base = BASES[v["base"]]
    with pytest.raises(GeneralError):
        encode_general(apply(decode_general(base), v["changes"]), base)


def test_fuzz():
    for v in G["fuzz"]:
        h = bytes.fromhex(v["headerHex"])
        cfg = decode_general(h)
        assert camel(cfg) == v["fields"]
        assert encode_general(cfg, h) == h


def test_bad_checksum_left_alone_without_edits():
    h = bytearray(general_header())
    h[CHECKSUM_OFF] ^= 0xFF
    assert not general_checksum_ok(h)
    assert encode_general(decode_general(bytes(h)), bytes(h)) == bytes(h)
    # an edit repairs it
    cfg = dataclasses.replace(decode_general(bytes(h)), key_beeps=False)
    assert general_checksum_ok(encode_general(cfg, bytes(h)))


def test_too_short():
    with pytest.raises(GeneralError):
        decode_general(b"\x00" * 100)


def test_image_integration():
    data = bytearray(build_image())
    data[:GENERAL_LEN] = general_header(noise_seed=3)
    img = Image(bytes(data))
    cfg = img.get_general()
    img.set_general(dataclasses.replace(cfg, display_contrast=21))
    new = img.tobytes()
    assert new[9] == 21 and general_checksum_ok(new)
    assert new[GENERAL_LEN:] == bytes(data[GENERAL_LEN:])   # nothing after the header moves


def test_led_preset_defaults_match_the_factory_image():
    factory = next(v for v in G["decode"] if v["name"] == "factory defaults")
    assert factory["fields"]["ledPresets"] == [list(p) for p in LED_PRESET_DEFAULTS]
