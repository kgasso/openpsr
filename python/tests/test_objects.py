# SPDX-License-Identifier: GPL-3.0-or-later
"""The Python add/duplicate/delete functions must satisfy spec/vectors/psr500/objects.json."""
import dataclasses
import json

import pytest

from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.objects import (ObjectError, add_conventional, clear_hit_counts, add_talkgroup, add_trunk_system,
                             copy_talkgroups, move_talkgroups, paste_talkgroups, renumber_talkgroups,
                             move_object, swap_objects,
                             default_conventional, default_talkgroup, default_trunk_system,
                             delete_conventional, delete_talkgroup, delete_trunk_system,
                             duplicate_conventional, duplicate_talkgroup, duplicate_trunk_system)
from openpsr.radios.psr500.trunking import (IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET, decode_trunk_system, table_entry,
                              encode_trunk_system, list_talkgroups, list_trunk_systems, system_chain)

from conftest import RESEARCH_IMAGES, ROOT

V = json.loads((ROOT / "spec" / "vectors" / "psr500" / "objects.json").read_text(encoding="utf-8"))


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def image(s) -> bytes:
    img = bytearray(IMAGE_SIZE)
    img[TABLE_OFFSET:POOL_OFFSET] = bytes([0xFF]) * (POOL_OFFSET - TABLE_OFFSET)
    for i, hx in s["table"].items():
        img[TABLE_OFFSET + 2 * int(i):TABLE_OFFSET + 2 * int(i) + 2] = bytes.fromhex(hx)
    for i, hx in s["objects"].items():
        img[POOL_OFFSET + 32 * int(i):POOL_OFFSET + 32 * int(i) + 32] = bytes.fromhex(hx)
    return bytes(img)


SCENES = {k: image(v) for k, v in V["scenes"].items()}


def run(img, op, a):
    ch = {snake(k): v for k, v in a.get("changes", {}).items()}
    if op == "addConventional":
        return add_conventional(img, dataclasses.replace(default_conventional(), **ch))
    if op == "clearHitCounts":
        return clear_hit_counts(img, a["indices"]), None
    if op == "duplicateConventional":
        return duplicate_conventional(img, a["index"])
    if op == "deleteConventional":
        return delete_conventional(img, a["index"]), None
    if op == "swapObjects":
        return swap_objects(img, a["a"], a["b"]), None
    if op == "moveObject":
        return move_object(img, a["index"], a["direction"])
    if op == "addTalkgroup":
        return add_talkgroup(img, dataclasses.replace(default_talkgroup(img, a["systemIndex"]), **ch))
    if op == "duplicateTalkgroup":
        return duplicate_talkgroup(img, a["index"])
    if op == "deleteTalkgroup":
        return delete_talkgroup(img, a["index"]), None
    if op == "copyTalkgroups":
        return copy_talkgroups(img, a["indices"], a["systemIndex"])
    if op == "moveTalkgroups":
        return move_talkgroups(img, a["indices"], a["systemIndex"]), None
    if op == "pasteTalkgroups":
        return paste_talkgroups(img, [bytes.fromhex(h) for h in a["records"]], a["systemIndex"])
    if op == "renumberTalkgroups":
        return renumber_talkgroups(img, a["indices"], a["first"])
    if op == "addTrunkSystem":
        return add_trunk_system(img, dataclasses.replace(default_trunk_system(), **ch))
    if op == "duplicateTrunkSystem":
        return duplicate_trunk_system(img, a["head"])
    if op == "deleteTrunkSystem":
        return delete_trunk_system(img, a["head"]), None
    if op == "setSystemType":
        s = decode_trunk_system(img, a["head"])
        return encode_trunk_system(dataclasses.replace(s, system_type=a["systemType"]), img, a["head"]), None
    raise AssertionError(op)


@pytest.mark.parametrize("v", V["ops"], ids=lambda v: v["name"])
def test_ops(v):
    base = SCENES[v["scene"]]
    out, key = run(base, v["op"], v["args"])
    if isinstance(key, list):
        assert key == v["result"]["indices"]
    elif key is not None:
        assert key == v["result"].get("head", v["result"].get("index"))
    diff = {str(i): f"{out[i]:02x}" for i in range(len(out)) if out[i] != base[i]}
    assert diff == v["expectedDiff"]
    for off, hx in v["expectBytes"].items():
        assert f"{out[int(off)]:02x}" == hx


@pytest.mark.parametrize("v", V["invalid"], ids=lambda v: v["name"])
def test_refuses(v):
    with pytest.raises((ObjectError, ValueError)):
        run(SCENES[v["scene"]], v["op"], v["args"])


def test_new_system_reads_back():
    out, head = add_trunk_system(SCENES["clean"], dataclasses.replace(default_trunk_system(), tag="NEWSYS"))
    assert len(system_chain(out, head)) == 10 and head in list_trunk_systems(out)
    assert list_talkgroups(out) == list_talkgroups(SCENES["clean"])


# Saved reference output for each operation, replayed from the experiment files (local only).
DIR = ROOT / "research" / "images" / "trunking"
needs_research = pytest.mark.skipif(not (DIR / "45_dup_system.bin").exists(), reason="research images absent")


def load(n):
    return Image.load(DIR / f"{n}.bin").tobytes()


@needs_research
def test_matches_saved_images_for_conventional():
    rec = dataclasses.replace(default_conventional(), tag="NEW1", frequency_hz=147_000_000)
    assert add_conventional(load("40_after_delete"), rec)[0] == load("41_add_conv")
    assert delete_conventional(load("41_add_conv"), 1) == load("42_del_conv1")
    rec2 = dataclasses.replace(rec, tag="NEW2", frequency_hz=147_500_000)
    assert add_conventional(load("42_del_conv1"), rec2)[0] == load("43_add_conv2")
    assert duplicate_conventional(load("43_add_conv2"), 11)[0] == load("44_dup_conv")


@needs_research
def test_matches_saved_images_for_trunking():
    a, _ = add_trunk_system(load("00_default"), dataclasses.replace(default_trunk_system(), tag="TSYSA"))
    assert a == load("01_tsys_added")
    b, head = add_trunk_system(a, dataclasses.replace(default_trunk_system(), tag="TSYSB"))
    assert b == load("02_tsys_b")
    tg = dataclasses.replace(default_talkgroup(b, head), tag="TGONE", talkgroup_id=1234)
    assert add_talkgroup(b, tg)[0] == load("03_tgrp")
    dup, h = duplicate_trunk_system(load("44_dup_conv"), 1841)
    named = encode_trunk_system(dataclasses.replace(decode_trunk_system(dup, h), tag="TSYSC"), dup, h)
    assert named == load("45_dup_system")
    assert delete_trunk_system(load("39_before_delete"), 1851) == load("40_after_delete")


@needs_research
def test_matches_saved_images_for_a_family_change():
    a = load("24_type_p25auto")
    cfg = dataclasses.replace(decode_trunk_system(a, 1841), system_type=4, roam_high=0, roam_low=0)
    assert encode_trunk_system(cfg, a, 1841) == load("25_type_edacs")


def test_image_methods_edit_in_place():
    data = bytearray(SCENES["clean"])
    data[0:2] = b"\x01\x05"
    img = Image(bytes(data))
    n = img.add_conventional(default_conventional())
    assert n == 0 and img.duplicate_conventional(n) == 1
    d = img.duplicate_trunk_system(1851)
    assert d == 1840 and sorted(img.trunk_systems()) == [1840, 1841, 1851]
    tg = img.default_talkgroup(d)
    assert tg.system_index == d and img.add_talkgroup(tg) == 8
    img.delete_trunk_system(1841)
    assert sorted(img.trunk_systems()) == [1840, 1851]
    assert 6 not in img.talkgroups()          # its talkgroup went with it
    img.delete_conventional(0)
    assert 0 not in [i for i, _ in img.conventional_objects()]


def test_new_system_created_as_edacs_takes_the_four_highest_slots():
    out, head = add_trunk_system(SCENES["clean"], dataclasses.replace(default_trunk_system(), system_type=4, tag="ED"))
    assert head == 1840 and system_chain(out, head) == [1840, 1839, 1838, 1837]
    s = decode_trunk_system(out, head)
    assert (s.system_type, s.fleet_preset, s.tag, s.roam_high, s.roam_low) == (4, None, "ED", 0, 0)
    for idx in range(1831, 1837):                                           # nothing else was taken
        assert table_entry(out, idx) == 0xFFFF


def test_duplicate_of_an_edacs_system_is_an_exact_copy_in_the_four_highest_slots():
    out, head = duplicate_trunk_system(SCENES["clean"], 1841)
    assert system_chain(out, head) == [1840, 1839, 1838, 1837]
    assert decode_trunk_system(out, head) == decode_trunk_system(SCENES["clean"], 1841)


SEARCH_DIR = RESEARCH_IMAGES / "search"


@pytest.mark.skipif(not (SEARCH_DIR / "45_edacs_dupe.bin").exists(), reason="research/images/search not present")
def test_matches_saved_images_for_edacs_add_and_duplicate():
    def sload(n):
        return bytes(Image.load(SEARCH_DIR / f"{n}.bin").data)
    a, head = add_trunk_system(sload("43_alarm_6"), dataclasses.replace(default_trunk_system(), system_type=4, tag="EDX"))
    assert head == 1851 and a == sload("44_edacs")
    d, h = duplicate_trunk_system(sload("44_edacs"), 1851)
    assert h == 1847 and d == sload("45_edacs_dupe")


# Talkgroup list commands replayed from saved images of Renumber, Copy and Move (local only).
RDIR = ROOT / "research" / "images" / "ranges"
needs_ranges = pytest.mark.skipif(not (RDIR / "08_move.bin").exists(), reason="research images absent")


@needs_ranges
def test_talkgroup_commands_match_saved_images():
    load_r = lambda n: Image.load(RDIR / f"{n}.bin").tobytes()
    renumbered, made = renumber_talkgroups(load_r("05_tg_base"), [18, 19, 20], 1018)
    assert made == [1018, 1019, 1020] and renumbered == load_r("06_renumber")
    copied, made = copy_talkgroups(renumbered, [17, 21], 1851)
    assert made == [18, 19] and copied == load_r("07_copy")
    assert move_talkgroups(copied, [22, 23], 1850) == load_r("08_move")
