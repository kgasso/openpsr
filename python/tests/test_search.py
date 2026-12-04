# SPDX-License-Identifier: GPL-3.0-or-later
"""Search, sweeper and lockout codecs must satisfy spec/vectors/psr500/search.json and replay the saved images."""
import dataclasses
import json

import pytest

from openpsr.radios.psr500.general import general_checksum_ok
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.lockouts import LOCKOUT_CAPACITY, LockoutError, decode_lockouts, encode_lockouts
from openpsr.radios.psr500.objects import (ObjectError, add_conventional, add_search_object, add_sweeper, clear_hit_counts, default_conventional,
                             delete_search_object, delete_sweeper, duplicate_search_object, duplicate_sweeper)
from openpsr.radios.psr500.search import (KIND_SEARCH, KIND_SWEEPER, SearchError, decode_search_object, decode_search_stream,
                            decode_sweeper, decode_sweeper_stream, default_limit_search, default_limit_search_stream,
                            default_service_search, default_service_search_stream, default_sweeper,
                            default_sweeper_stream, encode_search_object, encode_search_stream, encode_sweeper,
                            encode_sweeper_stream, list_search_objects, list_sweepers, search_chain)
from openpsr.radios.psr500.trunking import IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET

from conftest import RESEARCH_IMAGES, ROOT

V = json.loads((ROOT / "spec" / "vectors" / "psr500" / "search.json").read_text(encoding="utf-8"))


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def camel(obj):
    out = {}
    for f in dataclasses.fields(obj):
        parts = f.name.split("_")
        out[parts[0] + "".join(p.title() for p in parts[1:])] = getattr(obj, f.name)
    return out


def dec(kind, raw):
    return decode_sweeper_stream(raw) if kind == "sweeper" else decode_search_stream(raw)


def enc(kind, obj, base):
    return encode_sweeper_stream(obj, base) if kind == "sweeper" else encode_search_stream(obj, base)


def changed(kind, base, changes):
    return dataclasses.replace(dec(kind, base), **{snake(k): v for k, v in changes.items()})


def image(s) -> bytes:
    img = bytearray(IMAGE_SIZE)
    img[TABLE_OFFSET:POOL_OFFSET] = bytes([0xFF]) * (POOL_OFFSET - TABLE_OFFSET)
    for i, hx in s["table"].items():
        img[TABLE_OFFSET + 2 * int(i):TABLE_OFFSET + 2 * int(i) + 2] = bytes.fromhex(hx)
    for i, hx in s["objects"].items():
        img[POOL_OFFSET + 32 * int(i):POOL_OFFSET + 32 * int(i) + 32] = bytes.fromhex(hx)
    return bytes(img)


SCENES = {k: image(v) for k, v in V["scenes"].items()}


def test_defaults():
    assert default_limit_search_stream().hex() == V["defaults"]["limitHex"]
    assert default_service_search_stream().hex() == V["defaults"]["serviceHex"]
    assert default_sweeper_stream().hex() == V["defaults"]["sweeperHex"]


@pytest.mark.parametrize("v", V["decode"], ids=lambda v: v["name"])
def test_decode(v):
    assert camel(dec(v["kind"], bytes.fromhex(v["streamHex"]))) == v["fields"]


@pytest.mark.parametrize("v", V["edits"], ids=lambda v: v["name"])
def test_edit(v):
    base = bytes.fromhex(v["baseHex"])
    out = enc(v["kind"], changed(v["kind"], base, v["changes"]), base)
    assert out.hex() == v["expectedHex"]
    for off, hx in v["expectBytes"].items():
        assert f"{out[int(off)]:02x}" == hx


@pytest.mark.parametrize("v", V["invalid"], ids=lambda v: v["name"])
def test_refuses(v):
    base = bytes.fromhex(v["baseHex"])
    with pytest.raises((SearchError, ValueError)):
        enc(v["kind"], changed(v["kind"], base, v["changes"]), base)


@pytest.mark.parametrize("i", range(len(V["fuzz"])))
def test_unknown_bytes_survive(i):
    v = V["fuzz"][i]
    raw = bytes.fromhex(v["rawHex"])
    obj = dec(v["kind"], raw)
    assert camel(obj) == v["fields"]
    assert enc(v["kind"], obj, raw) == raw


def test_unchanged_object_leaves_every_byte():
    raw = bytes.fromhex(V["decode"][1]["streamHex"])
    assert enc("limit", dec("limit", raw), raw) == raw


def run(img, op, a):
    ch = {snake(k): v for k, v in a.get("changes", {}).items()}
    if op == "addSearchObject":
        base = default_limit_search() if a["type"] == "limit" else default_service_search()
        return add_search_object(img, dataclasses.replace(base, **ch))
    if op == "addSweeper":
        return add_sweeper(img, dataclasses.replace(default_sweeper(), **ch))
    if op == "clearHitCounts":
        return clear_hit_counts(img, a["indices"]), None
    if op == "duplicateSearchObject":
        return duplicate_search_object(img, a["head"])
    if op == "duplicateSweeper":
        return duplicate_sweeper(img, a["head"])
    if op == "deleteSearchObject":
        return delete_search_object(img, a["head"]), None
    if op == "deleteSweeper":
        return delete_sweeper(img, a["head"]), None
    raise AssertionError(op)


@pytest.mark.parametrize("v", V["ops"], ids=lambda v: v["name"])
def test_ops(v):
    base = SCENES[v["scene"]]
    out, key = run(base, v["op"], v["args"])
    if v["result"]:
        assert key == v["result"]["head"]
    diff = {str(i): f"{out[i]:02x}" for i in range(len(out)) if out[i] != base[i]}
    assert diff == v["expectedDiff"]
    for off, hx in v["expectBytes"].items():
        assert f"{out[int(off)]:02x}" == hx


@pytest.mark.parametrize("v", V["opInvalid"], ids=lambda v: v["name"])
def test_ops_refuse(v):
    with pytest.raises((ObjectError, SearchError, ValueError)):
        run(SCENES[v["scene"]], v["op"], v["args"])


def test_lists_and_chains():
    img = SCENES["scene"]
    assert list_search_objects(img) == [0, 4]
    assert list_sweepers(img) == [8]
    assert search_chain(img, 4, KIND_SEARCH) == [4, 6]
    assert search_chain(img, 8, KIND_SWEEPER) == [8, 9]
    assert decode_search_object(img, 0).type == "limit"
    assert decode_search_object(img, 4).type == "service"
    assert decode_sweeper(img, 8).tag == "SWP1"


def test_never_changes_its_input():
    base = SCENES["scene"]
    copy = bytes(base)
    for v in V["ops"]:
        run(base, v["op"], v["args"])
    assert base == copy


def test_image_methods():
    data = bytearray(SCENES["empty"])
    data[0], data[1] = 0x01, 0x05
    img = Image(data)
    a = img.add_search_object(default_limit_search())
    b = img.add_sweeper(default_sweeper())
    assert (a, b) == (0, 2)
    c = img.duplicate_search_object(a)
    assert c == 4
    assert img.search_objects() == [0, 4] and img.sweepers() == [2]
    sw = img.get_sweeper(b)
    img.set_sweeper(b, dataclasses.replace(sw, special=True))
    assert img.get_sweeper(b).special is True
    img.delete_search_object(a)
    assert img.search_objects() == [4]
    img.delete_sweeper(b)
    assert img.sweepers() == []


# ---------------------------------------------------------------------- lockouts

LB = {k: bytes.fromhex(v) for k, v in V["lockouts"]["bases"].items()}


@pytest.mark.parametrize("v", V["lockouts"]["decode"], ids=lambda v: v["name"])
def test_lockout_decode(v):
    assert decode_lockouts(LB[v["base"]]) == v["frequenciesHz"]


@pytest.mark.parametrize("v", V["lockouts"]["edits"], ids=lambda v: v["name"])
def test_lockout_edit(v):
    base = LB[v["base"]]
    out = encode_lockouts(v["frequenciesHz"], base)
    diff = {str(i): f"{out[i]:02x}" for i in range(len(out)) if out[i] != base[i]}
    assert diff == v["expectedDiff"]
    for off, hx in v["expectBytes"].items():
        assert f"{out[int(off)]:02x}" == hx
    assert general_checksum_ok(out)


@pytest.mark.parametrize("v", V["lockouts"]["invalid"], ids=lambda v: v["name"])
def test_lockout_refuses(v):
    with pytest.raises(LockoutError):
        encode_lockouts(v["frequenciesHz"], LB[v["base"]])


def test_lockout_capacity_matches_vectors():
    assert V["lockouts"]["capacity"] == LOCKOUT_CAPACITY == 250


def test_unchanged_lockouts_keep_garbage_after_the_terminator():
    base = LB[V["lockouts"]["decode"][2]["base"]]
    assert encode_lockouts(decode_lockouts(base), base) == base


def test_image_lockouts_keep_the_checksum_valid():
    data = bytearray(SCENES["empty"])
    data[0], data[1] = 0x01, 0x05
    data[:0x6FD] = LB["b0"]
    img = Image(data)
    img.set_lockouts([162_412_500, 148_000_000])
    assert img.get_lockouts() == [148_000_000, 162_412_500]
    assert general_checksum_ok(img.tobytes())


# ----------------------------------------------------- saved reference output (local only)

SEARCH_DIR = RESEARCH_IMAGES / "search"
have = (SEARCH_DIR / "37_frag.bin").exists()


def load(n):
    return bytes(Image.load(SEARCH_DIR / f"{n}.bin").data)


@pytest.mark.skipif(not have, reason="research/images/search not present")
class TestAgainstSavedImages:
    def edit_search(self, prev, head=0, **kw):
        img = load(prev)
        return encode_search_object(dataclasses.replace(decode_search_object(img, head), **kw), img, head)

    def edit_sweeper(self, prev, **kw):
        img = load(prev)
        return encode_sweeper(dataclasses.replace(decode_sweeper(img, 4), **kw), img, 4)

    def test_limit_search(self):
        lim = dataclasses.replace(default_limit_search(), tag="LIM1", low_hz=146_000_000, high_hz=148_000_000)
        assert add_search_object(load("00_default"), lim)[0] == load("01_limit")
        steps = [("01_limit", "02_mode_am", dict(mode=0)), ("02_mode_am", "03_mode_fm", dict(mode=1)),
                 ("03_mode_fm", "04_delay_off", dict(delay_enabled=False)),
                 ("04_delay_off", "05_priority", dict(priority=True)), ("05_priority", "06_lockout", dict(lockout=True)),
                 ("06_lockout", "07_attenuator", dict(attenuator=True)),
                 ("07_attenuator", "08_zeromatic_off", dict(zeromatic=False)),
                 ("08_zeromatic_off", "09_scandown", dict(scan_down=True)),
                 ("09_scandown", "10_low30", dict(low_hz=30_000_000)),
                 ("10_low30", "11_high900", dict(high_hz=900_000_000))]
        for prev, name, kw in steps:
            assert self.edit_search(prev, **kw) == load(name), name

    def test_service_search(self):
        out, head = add_search_object(load("12_alert_lists"), dataclasses.replace(default_service_search(), tag="SVC1"))
        assert (out, head) == (load("13_service"), 2)
        off = [0]
        prev = "13_service"
        for name, bit in (("14_group0_off", 0), ("15_group2_off", 2), ("16_group4_off", 4)):
            off.append(bit)
            got = self.edit_search(prev, head=2, enabled=[n for n in range(64) if n not in off[1:]])
            assert got == load(name), name
            prev = name
        for k, name in enumerate(["17_type_aircraft", "18_type_amateur", "19_type_cb", "20_type_marine",
                                  "21_type_frs", "22_type_railroad"]):
            assert self.edit_search(prev, head=2, service_type=k + 1) == load(name), name
            prev = name

    def test_sweeper(self):
        out, head = add_sweeper(load("22_type_railroad"), default_sweeper())
        assert (out, head) == (load("23_sweeper"), 4)
        assert self.edit_sweeper("23_sweeper", special=True) == load("24_sweeper_special")
        assert self.edit_sweeper("24_sweeper_special", sweeper_type=1) == load("25_sweeper_pubsafety")
        assert self.edit_sweeper("26_sweeper_ps_g0_off", sweeper_type=0, all_bands=[0, 2, 3, 4, 5, 6, 7, 8]) \
            == load("27_sweeper_ab_g1_g9_off")
        assert self.edit_sweeper("27_sweeper_ab_g1_g9_off", sweeper_type=1, public_safety=[1, 2, 3, 4]) \
            == load("28_sweeper_ps_g0_g4_off")
        assert self.edit_sweeper("28_sweeper_ps_g0_g4_off", priority=True, lockout=True, attenuator=True,
                                 zeromatic=False, scan_down=True) == load("29_sweeper_flags")
        assert self.edit_sweeper("29_sweeper_flags", delay_tenths=35) == load("30_sweeper_delay")

    def test_lockouts_including_the_checksum(self):
        a = encode_lockouts([150_000_000], load("30_sweeper_delay"))
        assert a == load("31_lockout1")
        b = encode_lockouts([150_000_000, 148_000_000], a)
        assert b == load("32_lockout2")
        c = encode_lockouts([148_000_000, 150_000_000, 162_412_500, 1_295_125_000], b)
        assert c == load("33_lockout4")
        assert encode_lockouts([148_000_000, 162_412_500, 1_295_125_000], c) == load("34_lockout_del150")

    def test_service_masks(self):
        cb = self.edit_search("34_lockout_del150", head=2, service_type=3,
                              enabled=[n for n in range(64) if n not in (0, 2, 8)])
        assert cb == load("35_cb_ch1_3_9_off")
        marine = self.edit_search("35_cb_ch1_3_9_off", head=2, service_type=4,
                                  enabled=[n for n in range(64) if n != 16])
        assert marine == load("36_marine_toggle")

    def test_fragmented_allocation(self):
        img = delete_search_object(load("36_marine_toggle"), 2)
        img, idx = add_conventional(img, dataclasses.replace(default_conventional(), tag="FRAG", frequency_hz=147_000_000))
        assert idx == 2
        img, head = add_sweeper(img, default_sweeper())
        assert head == 3                      # head: lowest free; continuation: the next lowest (6)
        assert img == load("37_frag")
        assert search_chain(img, 3, KIND_SWEEPER) == [3, 6]

    def test_every_alarm_type(self):
        prev = "37_frag"
        for k, name in enumerate(["38_alarm_1", "39_alarm_2", "40_alarm_3", "41_alarm_4", "42_alarm_5", "43_alarm_6"]):
            img = Image(load(prev))
            img.set_conventional(2, dataclasses.replace(img.get_conventional(2), alarm=k + 1))
            assert img.tobytes() == load(name), name
            prev = name
