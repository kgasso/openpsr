# SPDX-License-Identifier: GPL-3.0-or-later
"""The Python implementation must satisfy the shared vectors in spec/vectors/."""
import dataclasses
import json

import pytest

from openpsr.radios.psr500 import transport
from openpsr.radios.psr500.conventional import Conventional

from conftest import ROOT

VEC = ROOT / "spec" / "vectors" / "psr500"


def load(name):
    return json.loads((VEC / f"{name}.json").read_text(encoding="utf-8"))


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def to_kwargs(changes):
    return {snake(k): (frozenset(v) if k == "scanLists" else v) for k, v in changes.items()}


def camel_fields(rec):
    out = {}
    for f in dataclasses.fields(rec):
        v = getattr(rec, f.name)
        parts = f.name.split("_")
        name = parts[0] + "".join(p.title() for p in parts[1:])
        out[name] = sorted(v) if name == "scanLists" else v
    return out


T = load("transport")
C = load("conventional")


def test_constants():
    assert transport.IMAGE_SIZE == T["imageSize"]
    assert transport.EXPECTED_BLOCKS == T["blockCount"]


@pytest.mark.parametrize("v", T["frames"], ids=lambda v: v["name"])
def test_frames(v):
    assert transport.frame(bytes.fromhex(v["codeHex"]), bytes.fromhex(v["dataHex"])).hex() == v["expectedHex"]


@pytest.mark.parametrize("v", T["blockChecks"], ids=lambda v: v["dataHex"][:6])
def test_block_check(v):
    assert transport.block_check(bytes.fromhex(v["dataHex"])) == v["check"]


@pytest.mark.parametrize("v", C["decode"], ids=lambda v: v["name"])
def test_decode_known(v):
    raw = bytes.fromhex(v["rawHex"])
    rec = Conventional.decode(raw)
    assert camel_fields(rec) == v["fields"]
    assert rec.encode(raw) == raw


@pytest.mark.parametrize("v", C["edits"], ids=lambda v: v["name"])
def test_edits(v):
    base = bytes.fromhex(v["baseHex"])
    rec = dataclasses.replace(Conventional.decode(base), **to_kwargs(v["changes"]))
    assert rec.encode(base).hex() == v["expectedHex"]


@pytest.mark.parametrize("v", C["invalid"], ids=lambda v: v["name"])
def test_invalid(v):
    base = bytes.fromhex(v["baseHex"])
    rec = dataclasses.replace(Conventional.decode(base), **to_kwargs(v["changes"]))
    with pytest.raises(ValueError):
        rec.encode(base)


def test_fuzz():
    for v in C["fuzz"]:
        raw = bytes.fromhex(v["rawHex"])
        rec = Conventional.decode(raw)
        assert camel_fields(rec) == v["fields"]
        assert rec.encode(raw) == raw
