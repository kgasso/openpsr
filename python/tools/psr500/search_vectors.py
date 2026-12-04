# SPDX-License-Identifier: GPL-3.0-or-later
"""Search / sweeper / lockout vectors for spec/vectors/psr500/search.json.

Imported by gen_vectors.py. Streams and scenes are laid out by hand from docs/radios/psr500/memory-map.md (the
helpers below do not use the codec), expected bytes are written out by hand and asserted against
the Python codec, and the saved experiment files are replayed in the real-image tests.
"""
import dataclasses
import random

from openpsr.radios.psr500.lockouts import LOCKOUT_CAPACITY, LockoutError, decode_lockouts, encode_lockouts
from openpsr.radios.psr500.objects import (ObjectError, add_search_object, add_sweeper, clear_hit_counts, delete_search_object, delete_sweeper,
                             duplicate_search_object, duplicate_sweeper)
from openpsr.radios.psr500.search import (SearchError, decode_search_stream, decode_sweeper_stream, default_limit_search,
                            default_limit_search_stream, default_service_search, default_service_search_stream,
                            default_sweeper, default_sweeper_stream, encode_search_stream, encode_sweeper_stream)
from openpsr.radios.psr500.trunking import IMAGE_SIZE, TABLE_OFFSET, table_entry
from synthetic import general_checksum, general_header, scene_image

from trunking_vectors import snake, sparse

# ------------------------------------------------------------- hand-built streams

CSTART = dict(tag="", scanLists=[], favorites=False, skywarn=False, priority=False, zeromatic=False,
              attenuator=False, backlight=0, lockout=False, delayEnabled=False, delayTenths=0,
              scanDown=False, alarm=0, ledLatch=False, ledColor=0, ledFlash=False)


def cf(**kw):
    d = dict(CSTART)
    d.update(kw)
    return d


def hand(kind, tag, *, lists=(0x01, 0x00, 0x00), flags=0x42, alert=0x00, delay=0x14, hits=(0, 0)):
    r = bytearray(64)
    r[0] = kind
    r[1:4] = bytes(lists)
    r[4:20] = tag.ljust(16).encode("ascii")
    r[0x15], r[0x16], r[0x17] = flags, alert, delay
    r[0x18:0x1A] = bytes(hits)
    return r


def le24(hz):
    return (hz // 625).to_bytes(3, "little")


def hand_limit(low, high, mode, **kw):
    r = hand(3, kw.pop("tag", "Limit Search"), **kw)
    r[0x1A] = 0
    r[0x1B:0x1E] = le24(low)
    r[0x1E:0x21] = le24(high)
    r[0x21:0x24] = le24(low)
    r[0x24] = r[0x26] = r[0x28] = 0x20
    r[0x2D] = mode
    return bytes(r)


def hand_service(stype, mask, mode, **kw):
    r = hand(3, kw.pop("tag", "Service Search"), **kw)
    r[0x1A] = 1
    r[0x24] = stype
    r[0x25:0x2D] = bytes(mask)
    r[0x2D] = mode
    return bytes(r)


def hand_sweeper(stype, all_mask, ps_mask, special=0, **kw):
    r = hand(4, kw.pop("tag", "Spectrum Sweeper"), **kw)
    r[0x1A] = stype
    r[0x1B:0x1D] = all_mask.to_bytes(2, "little")
    r[0x1D] = ps_mask
    r[0x1E] = 0x02
    r[0x1F] = special
    r[0x20], r[0x22], r[0x24] = 0x6F, 0x64, 0x65
    return bytes(r)


def _merge(specific, kw):
    d = dict(CSTART)
    d.update(specific)
    d.update(kw)
    return d


def lf(**kw):
    return _merge(dict(type="limit", lowHz=25_000_000, highHz=1_300_000_000, mode=2), kw)


def sf(**kw):
    return _merge(dict(type="service", serviceType=0, mode=2, enabled=list(range(64))), kw)


def wf(**kw):
    return _merge(dict(sweeperType=0, allBands=list(range(10)), publicSafety=list(range(5)), special=False), kw)


ALL = bytes([0xFF] * 8)

# ----------------------------------------------------------------------- decode

DECODE = [
    ("default limit search", "limit", hand_limit(25_000_000, 1_300_000_000, 2),
     lf(tag="Limit Search", scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
    ("limit search 146-148 FM with flags", "limit",
     hand_limit(146_000_000, 148_000_000, 1, tag="LIM1", lists=(0x05, 0x80, 0x39), flags=0xFD, alert=0xE5, delay=0x23),
     lf(tag="LIM1", lowHz=146_000_000, highHz=148_000_000, mode=1, scanLists=[1, 3, 16, 17, 20], favorites=True,
        skywarn=True, priority=True, zeromatic=False, attenuator=True, backlight=3, lockout=True, delayEnabled=True,
        delayTenths=35, scanDown=True, alarm=5, ledLatch=False, ledColor=6, ledFlash=True)),
    ("limit search high frequency straddles the second object", "limit",
     hand_limit(30_000_000, 900_000_000, 0, tag="WIDE", flags=0x02, delay=0),
     lf(tag="WIDE", lowHz=30_000_000, highHz=900_000_000, mode=0, zeromatic=True, scanLists=[1])),
    ("default service search", "service", hand_service(0, ALL, 2),
     sf(tag="Service Search", scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
    ("aircraft with groups 0 and 2 only", "service", hand_service(1, [0x05] + [0] * 7, 2, tag="AIR"),
     sf(tag="AIR", serviceType=1, enabled=[0, 2], scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
    ("citizen's band with channels 1, 3 and 9 off", "service",
     hand_service(3, [0xFA, 0xFE] + [0xFF] * 6, 0, tag="CB"),
     sf(tag="CB", serviceType=3, mode=0, enabled=[n for n in range(64) if n not in (0, 2, 8)],
        scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
    ("railroad has no groups", "service", hand_service(6, [0] * 8, 1, tag="RR"),
     sf(tag="RR", serviceType=6, mode=1, enabled=[], scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
    ("default sweeper", "sweeper", hand_sweeper(0, 0x03FF, 0x1F),
     wf(tag="Spectrum Sweeper", scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
    ("public safety sweeper, special, groups 1-3", "sweeper",
     hand_sweeper(1, 0x03FD, 0x0E, special=1, tag="PSW", flags=0xE5, delay=0x23),
     wf(tag="PSW", sweeperType=1, allBands=[0, 2, 3, 4, 5, 6, 7, 8, 9], publicSafety=[1, 2, 3], special=True,
        scanLists=[1], priority=True, lockout=True, attenuator=True, scanDown=True, delayEnabled=True, delayTenths=35)),
    ("sweeper mask bits beyond the groups are ignored", "sweeper",
     hand_sweeper(0, 0xFFFF, 0xFF),
     wf(tag="Spectrum Sweeper", scanLists=[1], delayEnabled=True, delayTenths=20, zeromatic=True)),
]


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


def apply(kind, base, changes):
    obj = dec(kind, base)
    return dataclasses.replace(obj, **{snake(k): v for k, v in changes.items()})


# ------------------------------------------------------------------------ edits

LIM = hand_limit(146_000_000, 148_000_000, 2, tag="LIM1")
SVC = hand_service(0, ALL, 2, tag="SVC1")
SWP = hand_sweeper(0, 0x03FF, 0x1F, tag="SWP1")

# (name, kind, base, changes, {offset: expected byte hex}); expectations derived by hand
EDITS = [
    ("limit: mode AM", "limit", LIM, dict(mode=0), {0x2D: "00"}),
    ("limit: mode FM", "limit", LIM, dict(mode=1), {0x2D: "01"}),
    ("limit: low 30 MHz also rewrites the copy", "limit", LIM, dict(lowHz=30_000_000),
     {0x1B: "80", 0x1C: "bb", 0x1D: "00", 0x21: "80", 0x22: "bb", 0x23: "00", 0x1E: "00", 0x1F: "9d", 0x20: "03"}),
    ("limit: high 900 MHz leaves the copy alone", "limit", LIM, dict(highHz=900_000_000),
     {0x1E: "00", 0x1F: "f9", 0x20: "15", 0x21: "80", 0x22: "90", 0x23: "03", 0x1B: "80"}),
    ("limit: highest and lowest frequencies", "limit", LIM, dict(lowHz=625, highHz=(1 << 24) * 625 - 625),
     {0x1B: "01", 0x1C: "00", 0x1D: "00", 0x1E: "ff", 0x1F: "ff", 0x20: "ff"}),
    ("delay off", "limit", LIM, dict(delayEnabled=False), {0x15: "02"}),
    ("priority", "limit", LIM, dict(priority=True), {0x15: "43"}),
    ("lockout", "limit", LIM, dict(lockout=True), {0x15: "62"}),
    ("attenuator", "limit", LIM, dict(attenuator=True), {0x15: "46"}),
    ("zeromatic off", "limit", LIM, dict(zeromatic=False), {0x15: "40"}),
    ("scan down", "limit", LIM, dict(scanDown=True), {0x15: "c2"}),
    ("backlight flash", "limit", LIM, dict(backlight=2), {0x15: "52"}),
    ("delay 3.5 s", "limit", LIM, dict(delayTenths=35), {0x17: "23"}),
    ("alarm 5, led latch, color 6, flash", "limit", LIM, dict(alarm=5, ledLatch=True, ledColor=6, ledFlash=True),
     {0x16: "ed"}),
    ("lists 1, 9, 16", "limit", LIM, dict(scanLists=[1, 9, 16]), {1: "01", 2: "81", 3: "00"}),
    ("lists 2, 20, sky, fav", "limit", LIM, dict(scanLists=[2, 20], favorites=True, skywarn=True),
     {1: "02", 2: "00", 3: "38"}),
    ("tag", "limit", LIM, dict(tag="NEW NAME"), {4: "4e", 11: "45", 12: "20"}),
    ("service: aircraft resets the mask", "service", hand_service(0, [0xEA] + [0xFF] * 7, 2), dict(serviceType=1),
     {0x24: "01", 0x25: "ff", 0x2C: "ff"}),
    ("service: railroad", "service", SVC, dict(serviceType=6), {0x24: "06"}),
    ("service: type and groups together keep the groups", "service", SVC, dict(serviceType=2, enabled=[0, 6]),
     {0x24: "02", 0x25: "41", 0x26: "00", 0x2C: "00"}),
    ("service: groups 0, 2 and 4 off", "service", SVC, dict(enabled=[n for n in range(64) if n not in (0, 2, 4)]),
     {0x25: "ea", 0x26: "ff"}),
    ("service: channels 1, 3, 9 and 64 off", "service", SVC, dict(enabled=[n for n in range(63) if n not in (0, 2, 8)]),
     {0x25: "fa", 0x26: "fe", 0x2C: "7f"}),
    ("service: marine channel 20 (bit 16) off", "service", SVC, dict(enabled=[n for n in range(64) if n != 16]),
     {0x25: "ff", 0x26: "ff", 0x27: "fe"}),
    ("service: mode AM", "service", SVC, dict(mode=0), {0x2D: "00"}),
    ("sweeper: special", "sweeper", SWP, dict(special=True), {0x1F: "01"}),
    ("sweeper: public safety type", "sweeper", SWP, dict(sweeperType=1), {0x1A: "01", 0x1B: "ff", 0x1C: "03"}),
    ("sweeper: all bands groups 1 and 9 off", "sweeper", SWP, dict(allBands=[0, 2, 3, 4, 5, 6, 7, 8]),
     {0x1B: "fd", 0x1C: "01", 0x1D: "1f"}),
    ("sweeper: public safety group 0 off", "sweeper", SWP, dict(publicSafety=[1, 2, 3, 4]), {0x1D: "1e", 0x1B: "ff"}),
    ("sweeper: every flag", "sweeper", SWP,
     dict(priority=True, lockout=True, attenuator=True, zeromatic=False, scanDown=True), {0x15: "e5"}),
    ("sweeper: delay 3.5 s", "sweeper", SWP, dict(delayTenths=35), {0x17: "23"}),
    ("sweeper: lists and tag", "sweeper", SWP, dict(scanLists=[3], tag="X"), {1: "04", 4: "58", 5: "20"}),
]

INVALID = [
    ("tag too long", "limit", LIM, dict(tag="X" * 17)),
    ("tag not ascii", "limit", LIM, dict(tag="café")),
    ("tag control character", "limit", LIM, dict(tag="a\x01b")),
    ("low not a multiple of 625", "limit", LIM, dict(lowHz=146_000_001)),
    ("high too large", "limit", LIM, dict(highHz=(1 << 24) * 625)),
    ("low negative", "limit", LIM, dict(lowHz=-625)),
    ("search mode out of range", "limit", LIM, dict(mode=3)),
    ("limit cannot become service", "limit", LIM, dict(type="service")),
    ("service cannot become limit", "service", SVC, dict(type="limit")),
    ("service type out of range", "service", SVC, dict(serviceType=7)),
    ("enabled bit 64", "service", SVC, dict(enabled=[64])),
    ("enabled bit -1", "service", SVC, dict(enabled=[-1])),
    ("scan list 21", "limit", LIM, dict(scanLists=[21])),
    ("scan list 0", "limit", LIM, dict(scanLists=[0])),
    ("delay out of range", "limit", LIM, dict(delayTenths=256)),
    ("backlight out of range", "limit", LIM, dict(backlight=3)),
    ("alarm out of range", "limit", LIM, dict(alarm=8)),
    ("led color out of range", "limit", LIM, dict(ledColor=8)),
    ("sweeper type out of range", "sweeper", SWP, dict(sweeperType=2)),
    ("all bands group 10", "sweeper", SWP, dict(allBands=[10])),
    ("public safety group 5", "sweeper", SWP, dict(publicSafety=[5])),
    ("sweeper tag too long", "sweeper", SWP, dict(tag="X" * 17)),
]

# ------------------------------------------------------------------------ scenes


def tbl(i):
    return TABLE_OFFSET + 2 * i


def obj(i, off=0):
    return 0x1800 + 32 * i + off


def halves(stream, a, b):
    return {a: stream[:32], b: stream[32:]}


def search_scene():
    """limit at 0/1, a channel at 2, free 3, service at 4/6, free 5 and 7+, sweeper at 8/9."""
    lim, svc, swp = LIM, SVC, SWP
    table = {0: 0x3801, 1: 0x37FF, 2: 0x0FFF, 4: 0x3806, 6: 0x37FF, 8: 0x4809, 9: 0x47FF}
    objects = {2: bytes(32)}
    objects.update(halves(lim, 0, 1))
    objects.update(halves(svc, 4, 6))
    objects.update(halves(swp, 8, 9))
    return table, objects


def hits_scene():
    """search_scene with known hit counts (R[0x18]) on the limit search and the sweeper."""
    table, objects = search_scene()
    for i, hits in ((0, (0x23, 0x01)), (8, (0x56, 0x04))):
        r = bytearray(objects[i])
        r[0x18:0x1A] = bytes(hits)
        objects[i] = bytes(r)
    return table, objects


def full_scene():
    """Every other slot holds an (all-zero) channel; scene_image zero-fills, so no objects are listed."""
    table, objects = search_scene()
    for i in range(1852):
        table.setdefault(i, 0x0FFF)
    return table, objects


def one_free_scene():
    table, objects = full_scene()
    del table[1000]
    return table, objects


def zero2(a, b):
    return {obj(i, k): "00" for i in (a, b) for k in range(32)}


def free2(a, b):
    return {tbl(i) + k: "ff" for i in (a, b) for k in (0, 1)}


# (name, scene, op, args, result, {offset: expected byte})
OPS = [
    ("add a default limit search to an empty image", "empty", "addSearchObject", dict(type="limit"), dict(head=0),
     {tbl(0): "01", tbl(0) + 1: "38", tbl(1): "ff", tbl(1) + 1: "37", obj(0, 0): "03", obj(0, 1): "01",
      obj(0, 4): "4c", obj(0, 0x15): "42", obj(0, 0x17): "14", obj(0, 0x1B): "40", obj(0, 0x1C): "9c",
      obj(0, 0x1E): "00", obj(0, 0x1F): "bd", obj(1, 0): "1f", obj(1, 1): "40", obj(1, 4): "20", obj(1, 0xD): "02"}),
    ("add a service search takes the two lowest free slots", "scene", "addSearchObject",
     dict(type="service", changes=dict(tag="NEWSVC", serviceType=3)), dict(head=3),
     {tbl(3): "05", tbl(3) + 1: "38", tbl(5): "ff", tbl(5) + 1: "37", obj(3, 0): "03", obj(3, 0x1A): "01",
      obj(5, 4): "03", obj(5, 5): "ff", obj(5, 0xD): "02"}),
    ("add a sweeper takes the two lowest free slots", "scene", "addSweeper", dict(changes=dict(tag="NEWSWP")),
     dict(head=3),
     {tbl(3): "05", tbl(3) + 1: "48", tbl(5): "ff", tbl(5) + 1: "47", obj(3, 0): "04", obj(3, 0x1B): "ff",
      obj(3, 0x1C): "03", obj(3, 0x1D): "1f", obj(3, 0x1E): "02", obj(5, 0): "6f", obj(5, 2): "64", obj(5, 4): "65"}),
    ("add a sweeper to an empty image", "empty", "addSweeper", {}, dict(head=0),
     {tbl(0): "01", tbl(0) + 1: "48", tbl(1): "ff", tbl(1) + 1: "47", obj(0, 0): "04", obj(0, 4): "53",
      obj(0, 5): "70", obj(1, 0): "6f"}),
    ("duplicate a limit search", "scene", "duplicateSearchObject", dict(head=0), dict(head=3),
     {tbl(3): "05", tbl(3) + 1: "38", tbl(5): "ff", tbl(5) + 1: "37", obj(3, 0): "03", obj(3, 4): "4c"}),
    ("duplicate a sweeper", "scene", "duplicateSweeper", dict(head=8), dict(head=3),
     {tbl(3): "05", tbl(3) + 1: "48", tbl(5): "ff", tbl(5) + 1: "47", obj(3, 0): "04", obj(3, 4): "53"}),
    # our own rule, following what duplicating a channel does: a copy starts with no hits
    ("duplicate a limit search with hits: the copy starts at 0", "hits", "duplicateSearchObject", dict(head=0),
     dict(head=3), {obj(3, 0x18): "00", obj(3, 0x19): "00", obj(0, 0x18): "23", obj(0, 0x19): "01"}),
    ("duplicate a sweeper with hits: the copy starts at 0", "hits", "duplicateSweeper", dict(head=8),
     dict(head=3), {obj(3, 0x18): "00", obj(3, 0x19): "00", obj(8, 0x18): "56", obj(8, 0x19): "04"}),
    ("clear the hit counts of a limit search and a sweeper", "hits", "clearHitCounts", dict(indices=[0, 8]), dict(),
     {obj(0, 0x18): "00", obj(0, 0x19): "00", obj(8, 0x18): "00", obj(8, 0x19): "00"}),
    ("delete a service search follows its links", "scene", "deleteSearchObject", dict(head=4), dict(),
     {**free2(4, 6), **zero2(4, 6)}),
    ("delete a sweeper", "scene", "deleteSweeper", dict(head=8), dict(), {**free2(8, 9), **zero2(8, 9)}),
]

OP_INVALID = [
    ("clear the hit count of a continuation object", "scene", "clearHitCounts", dict(indices=[1])),
    ("add a search object with no free slot", "full", "addSearchObject", dict(type="limit")),
    ("add a search object with one free slot", "one", "addSearchObject", dict(type="service")),
    ("add a sweeper with one free slot", "one", "addSweeper", {}),
    ("duplicate with one free slot", "one", "duplicateSearchObject", dict(head=0)),
    ("delete a search at its continuation object", "scene", "deleteSearchObject", dict(head=1)),
    ("delete a channel as a search", "scene", "deleteSearchObject", dict(head=2)),
    ("delete a free object as a sweeper", "scene", "deleteSweeper", dict(head=3)),
    ("delete a sweeper as a search", "scene", "deleteSearchObject", dict(head=8)),
    ("duplicate a search as a sweeper", "scene", "duplicateSweeper", dict(head=0)),
    ("object index out of range", "scene", "deleteSearchObject", dict(head=5000)),
    ("chain of three", "three", "deleteSearchObject", dict(head=0)),
    ("chain that loops", "loop", "deleteSearchObject", dict(head=0)),
    ("chain that ends too early", "short", "deleteSearchObject", dict(head=0)),
    ("chain into another kind", "mixed", "deleteSearchObject", dict(head=0)),
]


def bad_scenes():
    base_t, base_o = search_scene()
    out = {}
    t, o = dict(base_t), dict(base_o)
    t[0], t[1], t[3] = 0x3801, 0x3003, 0x37FF                               # 0 -> 1 -> 3 (three objects)
    o[3] = bytes(32)
    out["three"] = (t, o)
    t, o = dict(base_t), dict(base_o)
    t[1] = 0x3000                                                           # 1 links back to 0
    out["loop"] = (t, o)
    t, o = dict(base_t), dict(base_o)
    t[0] = 0x37FF | 0x0800                                                  # head with no continuation
    out["short"] = (t, o)
    t, o = dict(base_t), dict(base_o)
    t[1] = 0x27FF                                                           # continuation is a system object
    out["mixed"] = (t, o)
    return out


def op_run(img, op, args):
    if op == "addSearchObject":
        base = default_limit_search() if args["type"] == "limit" else default_service_search()
        o = dataclasses.replace(base, **{snake(k): v for k, v in args.get("changes", {}).items()})
        return add_search_object(img, o)
    if op == "addSweeper":
        o = dataclasses.replace(default_sweeper(), **{snake(k): v for k, v in args.get("changes", {}).items()})
        return add_sweeper(img, o)
    if op == "clearHitCounts":
        return clear_hit_counts(img, args["indices"]), None
    if op == "duplicateSearchObject":
        return duplicate_search_object(img, args["head"])
    if op == "duplicateSweeper":
        return duplicate_sweeper(img, args["head"])
    if op == "deleteSearchObject":
        return delete_search_object(img, args["head"]), None
    if op == "deleteSweeper":
        return delete_sweeper(img, args["head"]), None
    raise AssertionError(op)


# --------------------------------------------------------------------- lockouts

LO = 0x29B
LBASE = general_header()


def with_list(base, hz_list, *, garbage=b""):
    img = bytearray(base)
    img[LO:LO + 750] = bytes(750)
    for i, hz in enumerate(sorted(hz_list)):
        img[LO + 3 * i:LO + 3 * i + 3] = (hz // 625).to_bytes(3, "little")
    img[LO + 3 * len(hz_list) + 3:LO + 3 * len(hz_list) + 3 + len(garbage)] = garbage
    cs = general_checksum(img)
    img[0x6FB:0x6FD] = cs.to_bytes(2, "little")
    return bytes(img)


F4 = [148_000_000, 150_000_000, 162_412_500, 1_295_125_000]
L4 = with_list(LBASE, F4)

# (name, base, after list as given, {offset: expected byte}); checksum bytes are computed by hand
# in with_list() from tests/synthetic.py and asserted here
LOCKOUT_EDITS = [
    ("add one frequency", LBASE, [150_000_000], {LO: "80", LO + 1: "a9", LO + 2: "03", LO + 3: "00"}),
    ("a lower frequency sorts first", with_list(LBASE, [150_000_000]), [150_000_000, 148_000_000],
     {LO: "00", LO + 1: "9d", LO + 2: "03", LO + 3: "80", LO + 4: "a9", LO + 5: "03"}),
    ("four frequencies", LBASE, F4,
     {LO + 6: "14", LO + 7: "f7", LO + 8: "03", LO + 9: "88", LO + 10: "9e", LO + 11: "1f"}),
    ("delete the second frequency compacts the list", L4, [148_000_000, 162_412_500, 1_295_125_000],
     {LO: "00", LO + 1: "9d", LO + 2: "03", LO + 3: "14", LO + 6: "88", LO + 9: "00", LO + 11: "00"}),
    ("clear the list", L4, [], {LO: "00", LO + 11: "00"}),
    ("unsorted input is stored sorted", LBASE, [1_295_125_000, 148_000_000], {LO: "00", LO + 3: "88", LO + 5: "1f"}),
    ("an unchanged list is untouched", L4, list(F4), {}),
    ("fill the list", LBASE, [625 * (n + 1) for n in range(LOCKOUT_CAPACITY)], {0x586: "fa", 0x587: "00", 0x588: "00"}),
]

LOCKOUT_INVALID = [
    ("duplicate frequency", LBASE, [150_000_000, 150_000_000]),
    ("zero frequency", LBASE, [0]),
    ("negative frequency", LBASE, [-625]),
    ("not a multiple of 625", LBASE, [150_000_001]),
    ("out of range", LBASE, [(1 << 24) * 625]),
    ("too many frequencies", LBASE, [625 * (n + 1) for n in range(LOCKOUT_CAPACITY + 1)]),
]

LOCKOUT_DECODE = [
    ("empty list", LBASE, []),
    ("four frequencies", L4, F4),
    ("a zero entry ends the list", with_list(LBASE, [148_000_000], garbage=(1_000_000 // 625).to_bytes(3, "little")), [148_000_000]),
]


def search():
    # decode: fields come from the hand tables above, the codec must agree
    decode = []
    for name, kind, raw, fields in DECODE:
        got = camel(dec(kind, raw))
        assert got == fields, (name, got, fields)
        decode.append(dict(name=name, kind=kind, streamHex=raw.hex(), fields=fields))

    edits = []
    for name, kind, base, changes, expect in EDITS:
        out = enc(kind, apply(kind, base, changes), base)
        for off, hx in expect.items():
            assert out[off] == int(hx, 16), (name, hex(off), out[off], hx)
        edits.append(dict(name=name, kind=kind, baseHex=base.hex(), changes=changes, expectedHex=out.hex(),
                          expectBytes={str(k): v for k, v in expect.items()}))

    invalid = []
    for name, kind, base, changes in INVALID:
        try:
            enc(kind, apply(kind, base, changes), base)
        except (SearchError, ValueError):
            invalid.append(dict(name=name, kind=kind, baseHex=base.hex(), changes=changes))
        else:
            raise AssertionError(f"expected an error: {name}")

    # Unknown bytes must survive: arbitrary streams round-trip.
    rng = random.Random(20261202)
    fuzz = []
    for k in range(60):
        kind = ("limit", "service", "sweeper")[k % 3]
        raw = bytearray(rng.randbytes(64))
        raw[0] = 4 if kind == "sweeper" else 3
        if kind != "sweeper":
            raw[0x1A] = 0 if kind == "limit" else 1
        raw = bytes(raw)
        o = dec(kind, raw)
        assert enc(kind, o, raw) == raw
        fuzz.append(dict(kind=kind, rawHex=raw.hex(), fields=camel(o)))

    defaults = dict(limitHex=default_limit_search_stream().hex(), serviceHex=default_service_search_stream().hex(),
                    sweeperHex=default_sweeper_stream().hex())
    assert default_limit_search_stream() == hand_limit(25_000_000, 1_300_000_000, 2)
    assert default_service_search_stream() == hand_service(0, ALL, 2)
    assert default_sweeper_stream() == hand_sweeper(0, 0x03FF, 0x1F)

    # scenes and image operations
    t, o = search_scene()
    scenes_sparse = {"empty": dict(table={}, objects={}), "scene": sparse(t, o)}
    ht, ho = hits_scene()
    scenes_sparse["hits"] = sparse(ht, ho)
    ft, fo = full_scene()
    scenes_sparse["full"] = sparse(ft, fo)
    ot, oo = one_free_scene()
    scenes_sparse["one"] = sparse(ot, oo)
    bad = bad_scenes()
    for k, (bt, bo) in bad.items():
        scenes_sparse[k] = sparse(bt, bo)
    images = {"empty": scene_image({}, {}), "scene": scene_image(t, o), "hits": scene_image(ht, ho), "full": scene_image(ft, fo),
              "one": scene_image(ot, oo), **{k: scene_image(*v) for k, v in bad.items()}}

    ops = []
    for name, scene, op, args, result, expect in OPS:
        base = images[scene]
        out, idx = op_run(base, op, args)
        if result:
            assert idx == result["head"], (name, idx, result)
        for off, hx in expect.items():
            assert out[off] == int(hx, 16), (name, hex(off), out[off], hx)
        moved = {str(i): f"{out[i]:02x}" for i in range(IMAGE_SIZE) if out[i] != base[i]}
        ops.append(dict(name=name, scene=scene, op=op, args=args, result=result, expectedDiff=moved,
                        expectBytes={str(k): v for k, v in expect.items()}))
    op_invalid = []
    for name, scene, op, args in OP_INVALID:
        try:
            op_run(images[scene], op, args)
        except (ObjectError, SearchError, ValueError):
            op_invalid.append(dict(name=name, scene=scene, op=op, args=args))
        else:
            raise AssertionError(f"expected an error: {name}")

    # lockouts
    lock_bases = {}
    lock_decode, lock_edits = [], []

    def base_key(img):
        for k, v in lock_bases.items():
            if v == img.hex():
                return k
        k = f"b{len(lock_bases)}"
        lock_bases[k] = img.hex()
        return k

    for name, base, lst in LOCKOUT_DECODE:
        assert decode_lockouts(base) == lst, name
        lock_decode.append(dict(name=name, base=base_key(base), frequenciesHz=lst))
    for name, base, after, expect in LOCKOUT_EDITS:
        out = encode_lockouts(after, base)
        for off, hx in expect.items():
            assert out[off] == int(hx, 16), (name, hex(off), out[off], hx)
        assert decode_lockouts(out) == sorted(after), name
        cs = int.from_bytes(out[0x6FB:0x6FD], "little")
        assert (sum(out[:0x6FB]) + cs) & 0xFFFF == 5, name      # the checksum still holds
        moved = {str(i): f"{out[i]:02x}" for i in range(len(base)) if out[i] != base[i]}
        lock_edits.append(dict(name=name, base=base_key(base), frequenciesHz=after, expectedDiff=moved,
                               expectBytes={str(k): v for k, v in expect.items()}))
    lock_invalid = []
    for name, base, after in LOCKOUT_INVALID:
        try:
            encode_lockouts(after, base)
        except LockoutError:
            lock_invalid.append(dict(name=name, base=base_key(base), frequenciesHz=after))
        else:
            raise AssertionError(f"expected an error: {name}")

    return dict(defaults=defaults, decode=decode, edits=edits, invalid=invalid, fuzz=fuzz,
                scenes=scenes_sparse, ops=ops, opInvalid=op_invalid,
                lockouts=dict(bases=lock_bases, decode=lock_decode, edits=lock_edits, invalid=lock_invalid,
                              capacity=LOCKOUT_CAPACITY))
