# SPDX-License-Identifier: GPL-3.0-or-later
"""The Python trunking codec must satisfy spec/vectors/psr500/trunking.json."""
import dataclasses
import json

import pytest

from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.trunking import (IMAGE_SIZE, OBJECT_COUNT, POOL_OFFSET, TABLE_OFFSET, TrunkError,
                              decode_talkgroup, decode_trunk_system, encode_talkgroup,
                              encode_trunk_system, list_talkgroups, list_trunk_systems, system_chain)

from conftest import ROOT
from synthetic import build_image

V = json.loads((ROOT / "spec" / "vectors" / "psr500" / "trunking.json").read_text(encoding="utf-8"))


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


def image(s) -> bytes:
    """Expand a sparse scene: free table, zeroed pool, then the stated entries and objects."""
    img = bytearray(IMAGE_SIZE)
    img[TABLE_OFFSET:POOL_OFFSET] = bytes([0xFF]) * (POOL_OFFSET - TABLE_OFFSET)
    for i, hx in s["table"].items():
        img[TABLE_OFFSET + 2 * int(i):TABLE_OFFSET + 2 * int(i) + 2] = bytes.fromhex(hx)
    for i, hx in s["objects"].items():
        img[POOL_OFFSET + 32 * int(i):POOL_OFFSET + 32 * int(i) + 32] = bytes.fromhex(hx)
    return bytes(img)


def scene(name):
    return image(V["damagedScenes"][name[8:]] if name.startswith("damaged:") else V["scenes"][name])


def decode_any(img, kind, target):
    return decode_trunk_system(img, target) if kind == "system" else decode_talkgroup(img, target)


def encode_any(cfg, img, kind, target):
    return encode_trunk_system(cfg, img, target) if kind == "system" else encode_talkgroup(cfg, img, target)


def test_constants():
    assert (IMAGE_SIZE, TABLE_OFFSET, POOL_OFFSET, OBJECT_COUNT) == (
        V["imageSize"], V["tableOffset"], V["poolOffset"], V["objectCount"])


@pytest.mark.parametrize("v", V["decode"], ids=lambda v: v["name"])
def test_decode(v):
    img = scene(v["scene"])
    assert list_trunk_systems(img) == v["listSystems"]
    assert list_talkgroups(img) == v["listTalkgroups"]
    for head, fields in v["systems"].items():
        assert system_chain(img, int(head)) == v["chains"][head]
        cfg = decode_trunk_system(img, int(head))
        assert camel(cfg) == fields
        assert encode_trunk_system(cfg, img, int(head)) == img
    for idx, fields in v["talkgroups"].items():
        tg = decode_talkgroup(img, int(idx))
        assert camel(tg) == fields
        assert encode_talkgroup(tg, img, int(idx)) == img


@pytest.mark.parametrize("v", V["edits"], ids=lambda v: v["name"])
def test_edits(v):
    base = scene(v["scene"])
    out = encode_any(apply(decode_any(base, v["kind"], v["target"]), v["changes"]), base, v["kind"], v["target"])
    diff = {str(i): f"{out[i]:02x}" for i in range(len(out)) if out[i] != base[i]}
    assert diff == v["expectedDiff"]
    assert set(map(int, diff)) <= set(v["allowedChangedOffsets"])
    if v["scene"] == "clean":     # the noise base carries random unmapped bits
        for off, hx in v["expectBytes"].items():
            assert f"{out[int(off)]:02x}" == hx


@pytest.mark.parametrize("v", V["invalid"], ids=lambda v: v["name"])
def test_invalid(v):
    base = scene(v["scene"])
    with pytest.raises(TrunkError):
        encode_any(apply(decode_any(base, v["kind"], v["target"]), v["changes"]), base, v["kind"], v["target"])


@pytest.mark.parametrize("v", V["structure"], ids=lambda v: v["name"])
def test_structure(v):
    img = scene(v["scene"])
    with pytest.raises(TrunkError):
        decode_any(img, v["kind"], v["target"])


def test_fuzz():
    assert V["fuzz"]
    for f in V["fuzz"]:
        img = image(f["scene"])
        for head, fields in f["systems"].items():
            cfg = decode_trunk_system(img, int(head))
            assert camel(cfg) == fields
            assert encode_trunk_system(cfg, img, int(head)) == img
        for idx, fields in f["talkgroups"].items():
            tg = decode_talkgroup(img, int(idx))
            assert camel(tg) == fields
            assert encode_talkgroup(tg, img, int(idx)) == img


def test_wrong_size():
    with pytest.raises(TrunkError):
        list_trunk_systems(b"\x00" * 100)


def test_table_and_other_objects_untouched():
    base = scene("noise")
    out = encode_trunk_system(dataclasses.replace(decode_trunk_system(base, 1851), cc_dwell=9), base, 1851)
    assert out[:POOL_OFFSET] == base[:POOL_OFFSET]


def test_image_integration():
    data = bytearray(build_image())
    sc = scene("clean")
    data[TABLE_OFFSET + 2:POOL_OFFSET] = sc[TABLE_OFFSET + 2:POOL_OFFSET]
    data[POOL_OFFSET + 32:] = sc[POOL_OFFSET + 32:]
    img = Image(bytes(data))
    assert img.trunk_systems() == [1841, 1851] and img.talkgroups() == [5, 6, 900]
    img.set_trunk_system(1851, dataclasses.replace(img.get_trunk_system(1851), tag="RENAMED"))
    img.set_talkgroup(5, dataclasses.replace(img.get_talkgroup(5), talkgroup_id=99))
    assert img.get_trunk_system(1851).tag == "RENAMED"
    assert img.get_talkgroup(5).talkgroup_id == 99
    assert img.get_trunk_system(1841).tag == "TSYS B"


def test_flag_bit_04_is_not_part_of_the_talkgroup_type():
    # Seen set after only the talkgroup's LED color was touched (0x40 -> 0x44)
    img = bytearray(scene("clean"))
    at = POOL_OFFSET + 32 * 5 + 0x15
    img[at] = 0x44
    tg = decode_talkgroup(bytes(img), 5)
    assert tg.object_type == 0
    priv = encode_talkgroup(dataclasses.replace(tg, object_type=1), bytes(img), 5)
    assert priv[at] == 0x46 and decode_talkgroup(priv, 5).object_type == 1
    assert encode_talkgroup(dataclasses.replace(decode_talkgroup(priv, 5), object_type=0), priv, 5)[at] == 0x44


def test_custom_table_step_is_16_bit_and_a_smaller_step_clears_the_high_byte():
    img = bytes(scene("clean"))
    system = decode_trunk_system(img, 1851)

    def with_step(base, hz):
        rows = [dict(r) for r in base.custom_tables]
        rows[0]["stepHz"] = hz
        return dataclasses.replace(base, custom_tables=rows)

    big = encode_trunk_system(with_step(system, 200_000), img, 1851)
    assert decode_trunk_system(big, 1851).custom_tables[0]["stepHz"] == 200_000
    small = encode_trunk_system(with_step(decode_trunk_system(big, 1851), 25_000), big, 1851)
    assert decode_trunk_system(small, 1851).custom_tables[0]["stepHz"] == 25_000
