# SPDX-License-Identifier: GPL-3.0-or-later
"""Add / duplicate / delete vectors for spec/vectors/psr500/objects.json.

Scenes are the sparse trunking scenes from tests/synthetic.py (built without the codec). Expected
bytes are written by hand from docs/radios/psr500/memory-map.md and the single-change experiments; the generator
asserts the Python codec reproduces them, and the saved experiment files are checked in the
real-image tests.
"""
import dataclasses

from openpsr.radios.psr500.conventional import Conventional
from openpsr.radios.psr500.objects import (ObjectError, add_conventional, clear_hit_counts, add_talkgroup, add_trunk_system,
                             copy_talkgroups, move_talkgroups, paste_talkgroups, renumber_talkgroups,
                             move_object, swap_objects,
                             default_conventional, default_talkgroup, default_trunk_system,
                             delete_conventional, delete_talkgroup, delete_trunk_system,
                             duplicate_conventional, duplicate_talkgroup, duplicate_trunk_system)
from openpsr.radios.psr500.trunking import (IMAGE_SIZE, TABLE_OFFSET, decode_trunk_system, encode_trunk_system,
                              system_chain, table_entry)
from synthetic import build_trunk_scene, raw_record, scene_image

from trunking_vectors import sparse, snake


def tbl(i):
    return TABLE_OFFSET + 2 * i


def obj(i, off=0):
    return 0x1800 + 32 * i + off


def build_scenes():
    t, o = build_trunk_scene()
    clean = scene_image(t, o)
    # no free slots at all, and exactly nine free
    full = bytearray(clean)
    tight = bytearray(clean)
    for i in range(1852):
        if table_entry(clean, i) == 0xFFFF:
            for img in (full, tight):
                img[tbl(i):tbl(i) + 2] = (0x0FFF).to_bytes(2, "little")
    for i in range(100, 109):
        tight[tbl(i):tbl(i) + 2] = b"\xff\xff"

    def sp(img):
        table = {i: table_entry(img, i) for i in range(1852) if table_entry(img, i) != 0xFFFF}
        # filler entries added to the tight/full scenes have all-zero objects, so skip them
        objects = {i: bytes(img[obj(i):obj(i) + 32]) for i in table
                   if table_entry(clean, i) != 0xFFFF or any(img[obj(i):obj(i) + 32])}
        return sparse(table, objects)

    # known hit counts (+0x18) on talkgroup 6 and channel 7
    hits = bytearray(clean)
    hits[obj(6, 0x18):obj(6, 0x18) + 2] = bytes([0x56, 0x04])
    hits[obj(7, 0x18):obj(7, 0x18) + 2] = bytes([0x23, 0x01])

    # two channels with something in them, for moving one past the other
    pair = bytearray(clean)
    pair[tbl(12):tbl(12) + 2] = (0x0FFF).to_bytes(2, "little")
    pair[obj(7):obj(7) + 32] = raw_record("FIRST", 146_520_000)
    pair[obj(12):obj(12) + 32] = raw_record("SECOND", 147_000_000)

    images = dict(clean=bytes(clean), full=bytes(full), tight=bytes(tight), hits=bytes(hits), pair=bytes(pair))
    return images, {k: sp(v) for k, v in images.items()}


def run(img, op, args):
    if op == "addConventional":
        rec = dataclasses.replace(default_conventional(), **{snake(k): v for k, v in args.get("changes", {}).items()})
        return add_conventional(img, rec)
    if op == "clearHitCounts":
        return clear_hit_counts(img, args["indices"]), None
    if op == "duplicateConventional":
        return duplicate_conventional(img, args["index"])
    if op == "deleteConventional":
        return delete_conventional(img, args["index"]), None
    if op == "addTalkgroup":
        tg = dataclasses.replace(default_talkgroup(img, args["systemIndex"]), **{snake(k): v for k, v in args.get("changes", {}).items()})
        return add_talkgroup(img, tg)
    if op == "duplicateTalkgroup":
        return duplicate_talkgroup(img, args["index"])
    if op == "deleteTalkgroup":
        return delete_talkgroup(img, args["index"]), None
    if op == "copyTalkgroups":
        return copy_talkgroups(img, args["indices"], args["systemIndex"])
    if op == "moveTalkgroups":
        return move_talkgroups(img, args["indices"], args["systemIndex"]), None
    if op == "pasteTalkgroups":
        return paste_talkgroups(img, [bytes.fromhex(h) for h in args["records"]], args["systemIndex"])
    if op == "renumberTalkgroups":
        return renumber_talkgroups(img, args["indices"], args["first"])
    if op == "swapObjects":
        return swap_objects(img, args["a"], args["b"]), None
    if op == "moveObject":
        return move_object(img, args["index"], args["direction"])
    if op == "addTrunkSystem":
        sys = dataclasses.replace(default_trunk_system(), **{snake(k): v for k, v in args.get("changes", {}).items()})
        return add_trunk_system(img, sys)
    if op == "duplicateTrunkSystem":
        return duplicate_trunk_system(img, args["head"])
    if op == "deleteTrunkSystem":
        return delete_trunk_system(img, args["head"]), None
    if op == "setSystemType":
        s = decode_trunk_system(img, args["head"])
        return encode_trunk_system(dataclasses.replace(s, system_type=args["systemType"]), img, args["head"]), None
    raise AssertionError(op)


SP = " " * 16


def entries(chain):
    """Hand-built: head kind 2 + head bit, continuation kind 2, link to the next, 7FF at the end."""
    out = {}
    for k, idx in enumerate(chain):
        nxt = chain[k + 1] if k + 1 < len(chain) else 0x7FF
        v = 0x2000 | (0x0800 if k == 0 else 0) | nxt
        out[tbl(idx)] = f"{v & 0xFF:02x}"
        out[tbl(idx) + 1] = f"{v >> 8:02x}"
    return out


def zero(i):
    return {obj(i, k): "00" for k in range(32)}


def free(i):
    return {tbl(i): "ff", tbl(i) + 1: "ff"}


TOP = list(range(1840, 1830, -1))      # the ten highest free indices in the scene
TOP4 = TOP[:4]                         # and the four highest
SYS_HEAD = {obj(1840, 0): "02", obj(1840, 1): "00"}
NEWSYS = "NEWSYS" + " " * 10

# (name, scene, op, args, expected result, {offset: expected byte hex})
OPS = [
    ("add conventional (defaults) takes the lowest free index", "clean", "addConventional", {}, dict(index=0),
     {tbl(0): "ff", tbl(0) + 1: "0f", obj(0, 0): "00", obj(0, 1): "01", obj(0, 4): "20", obj(0, 19): "20",
      obj(0, 0x14): "00", obj(0, 0x15): "42", obj(0, 0x17): "14", obj(0, 0x1D): "83"}),
    ("add conventional with a name and frequency", "clean", "addConventional",
     dict(changes=dict(tag="NEW1", frequencyHz=146_520_000)), dict(index=0),
     {obj(0, 4): "4e", obj(0, 5): "45", obj(0, 6): "57", obj(0, 7): "31", obj(0, 8): "20",
      obj(0, 0x1A): "c0", obj(0, 0x1B): "93", obj(0, 0x1C): "03"}),
    ("duplicate a conventional channel", "clean", "duplicateConventional", dict(index=7), dict(index=0),
     {tbl(0): "ff", tbl(0) + 1: "0f"}),
    # Saved images (research/loose 30 -> 33): Duplicate starts the copy at 0 hits, Copy to another system keeps them
    ("duplicate a channel with hits: the copy starts at 0", "hits", "duplicateConventional", dict(index=7), dict(index=0),
     {obj(0, 0x18): "00", obj(0, 0x19): "00", obj(7, 0x18): "23", obj(7, 0x19): "01"}),
    ("duplicate a talkgroup with hits: the copy starts at 0", "hits", "duplicateTalkgroup", dict(index=6), dict(index=0),
     {obj(0, 0x18): "00", obj(0, 0x19): "00", obj(6, 0x18): "56", obj(6, 0x19): "04"}),
    ("copy a talkgroup with hits keeps them", "hits", "copyTalkgroups", dict(indices=[6], systemIndex=1851),
     dict(indices=[0]), {obj(0, 0x18): "56", obj(0, 0x19): "04"}),
    # Saved images (research/loose 33 -> 35): clearing zeroes +0x18..0x19 and nothing else
    ("clear the hit counts of a channel and a talkgroup", "hits", "clearHitCounts", dict(indices=[7, 6]), dict(),
     {obj(6, 0x18): "00", obj(6, 0x19): "00", obj(7, 0x18): "00", obj(7, 0x19): "00"}),
    ("clear one hit count and leave the other", "hits", "clearHitCounts", dict(indices=[6]), dict(),
     {obj(6, 0x18): "00", obj(7, 0x18): "23", obj(7, 0x19): "01"}),
    ("delete a conventional channel", "clean", "deleteConventional", dict(index=7), dict(),
     {**free(7), **zero(7)}),
    ("add talkgroup takes the lowest free index", "clean", "addTalkgroup",
     dict(systemIndex=1851, changes=dict(tag="NEWTG", talkgroupId=7)), dict(index=0),
     {tbl(0): "ff", tbl(0) + 1: "1f", obj(0, 0): "01", obj(0, 1): "01", obj(0, 4): "4e", obj(0, 5): "45",
      obj(0, 0x15): "40", obj(0, 0x17): "14", obj(0, 0x1A): "3b", obj(0, 0x1B): "07",
      obj(0, 0x1C): "07", obj(0, 0x1D): "00"}),
    # Adding a wildcard to the P25 system: tag WILDCARD, +0x15 0x40, +0x17 0x14, ID bytes FF FF FF 00
    ("add a wildcard talkgroup", "clean", "addTalkgroup",
     dict(systemIndex=1851, changes=dict(tag="WILDCARD", wildcard=True)), dict(index=0),
     {tbl(0): "ff", tbl(0) + 1: "1f", obj(0, 0): "01", obj(0, 1): "01", obj(0, 4): "57", obj(0, 5): "49",
      obj(0, 11): "44", obj(0, 12): "20", obj(0, 19): "20", obj(0, 0x15): "40", obj(0, 0x17): "14",
      obj(0, 0x1A): "3b", obj(0, 0x1B): "07", obj(0, 0x1C): "ff", obj(0, 0x1D): "ff", obj(0, 0x1E): "ff",
      obj(0, 0x1F): "00"}),
    ("add talkgroup to the EDACS system", "clean", "addTalkgroup", dict(systemIndex=1841), dict(index=0),
     {obj(0, 0x1A): "31", obj(0, 0x1B): "07"}),
    ("duplicate a talkgroup", "clean", "duplicateTalkgroup", dict(index=6), dict(index=0),
     {tbl(0): "ff", tbl(0) + 1: "1f"}),
    ("delete a talkgroup", "clean", "deleteTalkgroup", dict(index=5), dict(), {**free(5), **zero(5)}),
    # Saved images (research/images/ranges 05 -> 07): copying two talkgroups to another system made two objects in
    # the lowest free slots, identical but for the system link at +0x1A
    ("copy two talkgroups to another system", "clean", "copyTalkgroups",
     dict(indices=[5, 6], systemIndex=1851), dict(indices=[0, 1]),
     {tbl(0): "ff", tbl(0) + 1: "1f", tbl(1): "ff", tbl(1) + 1: "1f", obj(0, 0): "01", obj(1, 0): "01",
      obj(0, 0x1A): "3b", obj(0, 0x1B): "07", obj(1, 0x1A): "3b", obj(1, 0x1B): "07",
      obj(0, 0x1C): "d2", obj(0, 0x1D): "04", obj(1, 0x1C): "ff", obj(1, 0x1D): "ff"}),
    # pasting a copied record: every byte kept (including the hit count at +0x18) except the system link
    ("paste a copied talkgroup record", "clean", "pasteTalkgroups",
     dict(records=["010100005041535445442020202020202020202000420028e8002c07e7030000"], systemIndex=1841), dict(indices=[0]),
     {tbl(0): "ff", tbl(0) + 1: "1f", obj(0, 0): "01", obj(0, 4): "50", obj(0, 0x15): "42", obj(0, 0x18): "e8",
      obj(0, 0x19): "00", obj(0, 0x1A): "31", obj(0, 0x1B): "07", obj(0, 0x1C): "e7", obj(0, 0x1D): "03"}),
    # research/images/ranges 07 -> 08: moving only rewrote the link (0x072C -> 0x073A there)
    ("move a talkgroup to another system", "clean", "moveTalkgroups",
     dict(indices=[5], systemIndex=1841), dict(),
     {obj(5, 0x1A): "31", obj(5, 0x1B): "07"}),
    # research/images/ranges 05 -> 06: renumbering moved the bytes, zeroed the old slots and freed their entries
    ("renumber two talkgroups", "clean", "renumberTalkgroups",
     dict(indices=[5, 6], first=1000), dict(indices=[1000, 1001]),
     {**free(5), **free(6), **zero(5), **zero(6), tbl(1000): "ff", tbl(1000) + 1: "1f",
      tbl(1001): "ff", tbl(1001) + 1: "1f", obj(1000, 0): "01", obj(1000, 0x1C): "d2", obj(1000, 0x1D): "04",
      obj(1001, 0): "01", obj(1001, 0x1C): "ff", obj(1001, 0x1D): "ff"}),
    # moving up or down is our own reading of object order: two records trade places, every byte kept
    ("move a talkgroup up past one of another system", "clean", "moveObject", dict(index=900, direction=-1),
     dict(index=5), {obj(5, 0x1C): "ff", obj(5, 0x1D): "ff", obj(900, 0x1C): "d2", obj(900, 0x1D): "04"}),
    ("move a talkgroup down", "clean", "moveObject", dict(index=5, direction=1), dict(index=900),
     {obj(5, 0x1C): "ff", obj(900, 0x1C): "d2", obj(900, 0x1D): "04"}),
    ("move a channel down", "pair", "moveObject", dict(index=7, direction=1), dict(index=12),
     {obj(7, 4): "53", obj(12, 4): "46", tbl(7) + 1: "0f", tbl(12) + 1: "0f"}),
    ("swap two channels", "pair", "swapObjects", dict(a=12, b=7), dict(), {obj(7, 4): "53", obj(12, 4): "46"}),
    ("add system takes the ten highest free indices", "clean", "addTrunkSystem",
     dict(changes=dict(tag="NEWSYS")), dict(head=1840),
     {**entries(TOP), **SYS_HEAD, obj(1840, 2): "4e", obj(1840, 3): "45", obj(1840, 4): "57",
      obj(1840, 5): "53", obj(1840, 6): "59", obj(1840, 7): "53", obj(1840, 8): "20",
      # R[0x74..0x76] = C0 5F 4B sits in the fourth object of the chain, index 1837, offset 0x14
      obj(1837, 0x14): "c0", obj(1837, 0x15): "5f", obj(1837, 0x16): "4b"}),
    ("duplicate a system copies its objects, not its talkgroups", "clean", "duplicateTrunkSystem", dict(head=1851),
     dict(head=1840), {**entries(TOP)}),
    # an EDACS/LTR system is four objects, taken from the top like any other (saved images 44_edacs, 45_edacs_dupe)
    ("duplicate an EDACS system takes the four highest free indices", "clean", "duplicateTrunkSystem", dict(head=1841),
     dict(head=1840), {**entries(TOP4), obj(1840, 0): "02", obj(1840, 1): "0c"}),   # R[1]: EDACS Standard + audio boost, copied
    ("add an EDACS system takes four objects and zeroes the ROAM thresholds", "clean", "addTrunkSystem",
     dict(changes=dict(tag="NEWED", systemType=4)), dict(head=1840),
     {**entries(TOP4), obj(1840, 0): "02", obj(1840, 1): "04", obj(1840, 2): "4e", obj(1839, 0x14): "00",
      # R[0x74..0x76] sit in the fourth object (R[0x60..0x7F]), here index 1837, offsets 0x14..0x16
      obj(1837, 0x14): "c0", obj(1837, 0x15): "00", obj(1837, 0x16): "00"}),
    ("add an LTR system is also four objects", "clean", "addTrunkSystem",
     dict(changes=dict(tag="NEWLTR", systemType=6)), dict(head=1840), {**entries(TOP4), obj(1840, 1): "06"}),
    ("delete a system deletes its talkgroups too", "clean", "deleteTrunkSystem", dict(head=1841), dict(),
     {**free(1841), **free(2), **free(3), **free(4), **free(6), **zero(1841), **zero(2), **zero(3),
      **zero(4), **zero(6)}),
    # type change across families resizes the chain: head stays, continuation from the lowest free
    ("system to EDACS frees the top objects and takes the lowest free", "clean", "setSystemType",
     dict(head=1851, systemType=4), dict(),
     {**entries([1851, 0, 1, 8]), **{k: v for i in range(1842, 1851) for k, v in {**free(i), **zero(i)}.items()}}),
    ("system to Motorola grows from EDACS using the lowest free after freeing", "clean", "setSystemType",
     dict(head=1841, systemType=0), dict(),
     # R[0x75], R[0x76] sit in the fourth object (index 2) at 0x15, 0x16: saved images show 95/75 (5F 4B) when an
     # EDACS system (thresholds 0) became P25 Auto (research/images/narrow/02 -> 03); on the way to EDACS it zeroes them
     {**entries([1841, 0, 1, 2, 3, 4, 8, 9, 10, 11]), obj(2, 0x15): "5f", obj(2, 0x16): "4b"}),
    ("system within a family keeps its chain", "clean", "setSystemType", dict(head=1851, systemType=1), dict(),
     {obj(1851, 1): "21"}),
]

INVALID = [
    ("add conventional with no free slot", "full", "addConventional", {}),
    ("add talkgroup with no free slot", "full", "addTalkgroup", dict(systemIndex=1851)),
    ("add system with only nine free slots", "tight", "addTrunkSystem", {}),
    ("duplicate system with only nine free slots", "tight", "duplicateTrunkSystem", dict(head=1851)),
    ("add talkgroup to a missing system", "clean", "addTalkgroup", dict(systemIndex=500)),
    ("add talkgroup to a continuation object", "clean", "addTalkgroup", dict(systemIndex=1850)),
    ("delete a conventional channel that is a talkgroup", "clean", "deleteConventional", dict(index=5)),
    ("delete a free object as a talkgroup", "clean", "deleteTalkgroup", dict(index=100)),
    ("copy nothing", "clean", "copyTalkgroups", dict(indices=[], systemIndex=1851)),
    ("paste nothing", "clean", "pasteTalkgroups", dict(records=[], systemIndex=1851)),
    ("paste a short record", "clean", "pasteTalkgroups", dict(records=["0101"], systemIndex=1851)),
    ("paste a conventional record as a talkgroup", "clean", "pasteTalkgroups", dict(records=["00" * 32], systemIndex=1851)),
    ("paste into a missing system", "clean", "pasteTalkgroups", dict(records=["010100005041535445442020202020202020202000420028e8002c07e7030000"], systemIndex=500)),
    ("paste with no free slot", "full", "pasteTalkgroups", dict(records=["010100005041535445442020202020202020202000420028e8002c07e7030000"], systemIndex=1851)),
    ("copy a talkgroup twice", "clean", "copyTalkgroups", dict(indices=[5, 5], systemIndex=1851)),
    ("copy a conventional channel as a talkgroup", "clean", "copyTalkgroups", dict(indices=[7], systemIndex=1851)),
    ("copy to a missing system", "clean", "copyTalkgroups", dict(indices=[5], systemIndex=500)),
    ("copy with no free slot", "full", "copyTalkgroups", dict(indices=[5], systemIndex=1841)),
    ("move to the system it is already in", "clean", "moveTalkgroups", dict(indices=[5], systemIndex=1851)),
    ("move to a continuation object", "clean", "moveTalkgroups", dict(indices=[5], systemIndex=1850)),
    ("renumber onto an occupied slot", "clean", "renumberTalkgroups", dict(indices=[5], first=6)),
    ("renumber past the last object", "clean", "renumberTalkgroups", dict(indices=[5, 6], first=1851)),
    ("duplicate a free object", "clean", "duplicateConventional", dict(index=100)),
    ("clear the hit count of a trunking system", "clean", "clearHitCounts", dict(indices=[1851])),
    ("clear the hit count of a free object", "clean", "clearHitCounts", dict(indices=[100])),
    ("clear no hit counts", "clean", "clearHitCounts", dict(indices=[])),
    ("delete a system at a continuation object", "clean", "deleteTrunkSystem", dict(head=1850)),
    ("swap a channel with a talkgroup", "clean", "swapObjects", dict(a=7, b=5)),
    ("swap an object with itself", "clean", "swapObjects", dict(a=7, b=7)),
    ("move a trunking system", "clean", "moveObject", dict(index=1851, direction=1)),
    ("move a free object", "clean", "moveObject", dict(index=100, direction=1)),
    ("object index out of range", "clean", "deleteConventional", dict(index=5000)),
    ("system type change with too few free slots", "full", "setSystemType", dict(head=1841, systemType=0)),
]


def objects():
    images, scenes = build_scenes()
    ops = []
    for name, scene, op, args, result, expect in OPS:
        base = images[scene]
        out, key = run(base, op, args)
        if op in ("copyTalkgroups", "pasteTalkgroups", "renumberTalkgroups"):
            assert key == result["indices"], (name, key, result)
        if op.startswith("add") or op.startswith("duplicate") or op == "moveObject":
            idx = key
            want = result.get("head", result.get("index"))
            assert idx == want, (name, idx, want)
        for off, hx in expect.items():
            assert out[off] == int(hx, 16), (name, hex(off), out[off], hx)
        moved = {i: f"{out[i]:02x}" for i in range(IMAGE_SIZE) if out[i] != base[i]}
        ops.append(dict(name=name, scene=scene, op=op, args=args, result=result, expectedDiff={str(k): v for k, v in moved.items()},
                        expectBytes={str(k): v for k, v in expect.items()}))
    # shape checks done by hand above; also make sure a created system reads back
    out, h = run(images["clean"], "addTrunkSystem", dict(changes=dict(tag="NEWSYS")))
    assert system_chain(out, h) == TOP

    invalid = []
    for name, scene, op, args in INVALID:
        try:
            run(images[scene], op, args)
        except (ObjectError, ValueError):
            invalid.append(dict(name=name, scene=scene, op=op, args=args))
        else:
            raise AssertionError(f"expected an error: {name}")
    return dict(scenes=scenes, ops=ops, invalid=invalid)
