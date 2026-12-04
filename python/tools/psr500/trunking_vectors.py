# SPDX-License-Identifier: GPL-3.0-or-later
"""Trunking vectors for spec/vectors/psr500/trunking.json.

Imported by gen_vectors.py. Scenes are sparse (table entries plus object bytes) and are assembled
byte by byte by tests/synthetic.py:build_trunk_scene, which does not use the codec. Expected bytes
for the edits are written by hand from docs/radios/psr500/memory-map.md and the single-change experiments.
"""
import copy
import dataclasses
import random

from openpsr.radios.psr500.trunking import (IMAGE_SIZE, OBJECT_COUNT, OBJECT_SIZE, POOL_OFFSET, TABLE_OFFSET,
                              TrunkError, decode_talkgroup, decode_trunk_system, encode_talkgroup,
                              encode_trunk_system, list_talkgroups, list_trunk_systems)
from synthetic import TRUNK_SCENE, build_trunk_scene, scene_image

A = TRUNK_SCENE["systems"][0]
B = TRUNK_SCENE["systems"][1]
CHAIN = {s["head"]: s["chain"] for s in TRUNK_SCENE["systems"]}


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def camel(obj):
    out = {}
    for f in dataclasses.fields(obj):
        parts = f.name.split("_")
        out[parts[0] + "".join(p.title() for p in parts[1:])] = getattr(obj, f.name)
    return out


def sys_fields(spec):
    keys = ("tag systemType audioBoost ltrAutoHr edacsNarrowInvert multiSiteMode frequenciesHz ccDwell superTrack "
            "digitalAgc lockout nfm attenuator trunkingTable scanAllControlChannels roamHigh roamLow "
            "fleetPreset fleetCustom customTables").split()
    return {k: copy.deepcopy(spec[k]) for k in keys}


def tg_fields(spec):
    return {k: copy.deepcopy(v) for k, v in spec.items() if k != "index"}


def addr(head, r_off):
    """Image offset of byte `r_off` of the system's logical stream (hand-derived: object k of the chain)."""
    chain = CHAIN[head]
    return POOL_OFFSET + OBJECT_SIZE * chain[r_off // OBJECT_SIZE] + r_off % OBJECT_SIZE


def gaddr(index, off):
    return POOL_OFFSET + OBJECT_SIZE * index + off


def tables(spec, **rows):
    """The spec's custom tables with row N (keyword rN) updated."""
    out = [dict(r) for r in spec["customTables"]]
    for key, upd in rows.items():
        out[int(key[1:])].update(upd)
    return out


def sparse(table, objects):
    return dict(table={str(i): e.to_bytes(2, "little").hex() for i, e in sorted(table.items())},
                objects={str(i): o.hex() for i, o in sorted(objects.items())})


def freqs(spec, **by_lcn):
    out = list(spec["frequenciesHz"])
    for k, hz in by_lcn.items():
        out[int(k[1:]) - 1] = hz
    return out


# (name, head, changes, {R offset: expected byte}); expectations come from the memory map.
# Base A: R[1] = 0x23 (P25 Auto, ROAM), R[0x74] = 0xC4 (Super Track, AGC, Splinter).
SYSTEM_EDITS = [
    ("tag", A["head"], dict(tag="NEWSYS"),
     {2: "4e", 3: "45", 4: "57", 5: "53", 6: "59", 7: "53", 8: "20"}),
    ("type VHF/UHF", A["head"], dict(systemType=1), {1: "21"}),
    ("audio boost", A["head"], dict(audioBoost=True), {1: "2b"}),
    ("ltr auto-hr bit", A["head"], dict(ltrAutoHr=True), {1: "33"}),
    ("multi site STAT", A["head"], dict(multiSiteMode=2), {1: "43"}),
    ("multi site Off", A["head"], dict(multiSiteMode=0), {1: "03"}),
    ("lcn 1 = 851.025", A["head"], dict(frequenciesHz=freqs(A, l1=851_025_000)),
     {0x13: "e8", 0x14: "c6", 0x15: "14"}),
    # LCN 5 straddles object 0 (last byte) and object 1 (first two bytes): 851.0625 = 14C724
    ("lcn 5 straddles two objects", A["head"], dict(frequenciesHz=freqs(A, l5=851_062_500)),
     {0x1F: "24", 0x20: "c7", 0x21: "14"}),
    ("lcn 32 = 851.0125", A["head"], dict(frequenciesHz=freqs(A, l32=851_012_500)),
     {0x70: "d4", 0x71: "c6", 0x72: "14"}),
    ("lcn 32 cleared", A["head"], dict(frequenciesHz=freqs(A, l32=0)), {0x70: "00", 0x71: "00", 0x72: "00"}),
    ("cc dwell 7", A["head"], dict(ccDwell=7), {0x73: "07"}),
    ("super track off", A["head"], dict(superTrack=False), {0x74: "44"}),
    ("digital agc off", A["head"], dict(digitalAgc=False), {0x74: "84"}),
    ("lockout", A["head"], dict(lockout=True), {0x74: "e4"}),
    ("nfm", A["head"], dict(nfm=True), {0x74: "d4"}),
    ("attenuator", A["head"], dict(attenuator=True), {0x74: "c5"}),
    ("trunking table custom", A["head"], dict(trunkingTable=2), {0x74: "c8"}),
    ("trunking table normal", A["head"], dict(trunkingTable=0), {0x74: "c0"}),
    ("scan all control channels", A["head"], dict(scanAllControlChannels=True), {0x74: "c6"}),
    ("scan all + custom table", A["head"], dict(scanAllControlChannels=True, trunkingTable=2), {0x74: "ca"}),
    ("roam high 100", A["head"], dict(roamHigh=100), {0x75: "64"}),
    ("roam low 60", A["head"], dict(roamLow=60), {0x76: "3c"}),
    ("fleet preset E1P5", A["head"], dict(fleetPreset=5), {0x137: "05"}),
    ("fleet custom blocks", A["head"], dict(fleetCustom=[8, 7, 6, 5, 4, 3, 2, 1]),
     {0x138 + i: f"{v:02x}" for i, v in enumerate([8, 7, 6, 5, 4, 3, 2, 1])}),
    # custom tables: rows are 12 bytes from R[0x77]: chLo(2) chHi(2) step(2) ?(1) offset(2) base(3).
    # Row 2 is what was saved for 1 / 2 / offset 300 / 6.25 kHz / 100 MHz; row 0 step 25 kHz = 0x28
    ("table row 2 as saved", A["head"],
     dict(customTables=tables(A, r2=dict(chLo=1, chHi=2, offset=300, stepHz=6_250, baseHz=100_000_000))),
     {0x8F: "01", 0x91: "02", 0x93: "0a", 0x96: "2c", 0x97: "01", 0x99: "71", 0x9A: "02"}),
    ("table row 0 step 25 kHz", A["head"], dict(customTables=tables(A, r0=dict(stepHz=25_000))), {0x7B: "28"}),
    # 160 kHz is saved as 00 01 and 200 kHz (the maximum) as 40 01
    ("table row 0 step 160 kHz is 16-bit", A["head"], dict(customTables=tables(A, r0=dict(stepHz=160_000))),
     {0x7B: "00", 0x7C: "01"}),
    ("table row 1 step 200 kHz", A["head"], dict(customTables=tables(A, r1=dict(stepHz=200_000))),
     {0x87: "40", 0x88: "01"}),
    ("table row 3 channels", A["head"], dict(customTables=tables(A, r3=dict(chLo=3, chHi=4))),
     {0x9B: "03", 0x9D: "04"}),
    ("table row 4 offset 300", A["head"], dict(customTables=tables(A, r4=dict(offset=300))),
     {0xAE: "2c", 0xAF: "01"}),   # row 4 starts at 0x77 + 48 = 0xA7, offset at +7
    ("table row 15 base 851.0125", A["head"], dict(customTables=tables(A, r15=dict(baseHz=851_012_500))),
     {0x134: "d4", 0x135: "c6", 0x136: "14"}),
    # B (EDACS Standard, 4 objects): R[1] = 0x04 | 0x08 audio boost = 0x0C, R[0x74] = 0x50 (AGC, NFM)
    ("B edacs narrow", B["head"], dict(systemType=5), {1: "0d"}),
    # Saved images: checking "EDACS Narrow Invert" on a new EDACS Narrow system changed R[1] 0x05 -> 0x85 only
    ("B narrow invert bit", B["head"], dict(edacsNarrowInvert=True), {1: "8c"}),
    ("B narrow + invert", B["head"], dict(systemType=5, edacsNarrowInvert=True), {1: "8d"}),
    ("B lcn 3", B["head"], dict(frequenciesHz=freqs(B, l3=851_050_000)), {0x19: "10", 0x1A: "c7", 0x1B: "14"}),
    ("B cc dwell 2", B["head"], dict(ccDwell=2), {0x73: "02"}),
    ("B super track on", B["head"], dict(superTrack=True), {0x74: "d0"}),
    ("B audio boost off", B["head"], dict(audioBoost=False), {1: "04"}),
]

# (name, index, changes, {offset in the object: expected byte}); base TG 5 has flags 0x40, lists byte 01
TG_EDITS = [
    ("tg tag", 5, dict(tag="HELLO"), {4: "48", 5: "45", 6: "4c", 7: "4c", 8: "4f", 9: "20"}),
    ("tg priority", 5, dict(priority=True), {0x15: "41"}),
    ("tg lockout", 5, dict(lockout=True), {0x15: "60"}),
    ("tg audio boost", 5, dict(audioBoost=True), {0x15: "c0"}),
    ("tg backlight flash", 5, dict(backlight=2), {0x15: "50"}),
    ("tg delay off", 5, dict(delayEnabled=False), {0x15: "00"}),
    ("tg private", 5, dict(objectType=1), {0x15: "42"}),
    ("tg flags as saved", 5, dict(priority=True, lockout=True, audioBoost=True, backlight=2),
     {0x15: "f1"}),
    ("tg flags + private", 5, dict(priority=True, lockout=True, audioBoost=True, backlight=2, objectType=1),
     {0x15: "f3"}),
    ("tg delay 4.0 s", 5, dict(delayTenths=40), {0x17: "28"}),
    ("tg alert as saved", 5, dict(alarm=3, ledLatch=True, ledColor=3, ledFlash=True), {0x16: "bb"}),
    ("tg id 4321", 5, dict(talkgroupId=4321), {0x1C: "e1", 0x1D: "10"}),
    # A saved wildcard has FF FF FF 00 in the ID bytes
    ("tg wildcard on", 5, dict(wildcard=True), {0x1C: "ff", 0x1D: "ff", 0x1E: "ff"}),
    ("tg wildcard off with an id", 900, dict(wildcard=False, talkgroupId=77), {0x1C: "4d", 0x1D: "00", 0x1E: "00"}),
    ("tg system index 1841", 5, dict(systemIndex=1841), {0x1A: "31", 0x1B: "07"}),
    ("tg lists 1,5,9,16,17,20 + fav + sky", 5,
     dict(scanLists=[1, 5, 9, 16, 17, 20], favorites=True, skywarn=True),
     {1: "11", 2: "81", 3: "39"}),
    ("tg lists cleared", 5, dict(scanLists=[]), {1: "00"}),
    ("tg 6 lists 2,12,20 -> 3", 6, dict(scanLists=[3], favorites=False), {1: "04", 2: "00", 3: "00"}),
    # TG 6: priority 01 + private 02 + backlight On 08 + audio boost 80 = 8b; not private -> 89
    ("tg 6 not private", 6, dict(objectType=0), {0x15: "89"}),
]


def corrupt(table, objects, fn):
    t = dict(table)
    fn(t)
    return t, objects


def trunking():
    table, objects = build_trunk_scene()
    table_n, objects_n = build_trunk_scene(noise_seed=21)
    scenes = dict(clean=sparse(table, objects), noise=sparse(table_n, objects_n))
    images = dict(clean=scene_image(table, objects), noise=scene_image(table_n, objects_n))

    # structural damage the chain walker must refuse; each is a table change on the clean scene
    def loop(t):
        t[1842] = 0x2000 | 1851       # last continuation points back at the head
    def off_chain(t):
        t[1846] = 0x0FFF              # a continuation turned into a conventional object
    def head_as_cont(t):
        t[1847] = 0x2800 | 1846       # a continuation flagged as a head
    def range_link(t):
        t[1851] = 0x2800 | 1900       # link beyond the pool
    damaged = {}
    for name, fn in (("loop", loop), ("continuation of another kind", off_chain),
                     ("head flag inside a chain", head_as_cont), ("link out of range", range_link)):
        t, o = corrupt(table, objects, fn)
        damaged[name] = sparse(t, o)

    decode = []
    for sname in ("clean", "noise"):
        decode.append(dict(
            name=f"scene ({sname})", scene=sname,
            systems={str(s["head"]): sys_fields(s) for s in TRUNK_SCENE["systems"]},
            talkgroups={str(g["index"]): tg_fields(g) for g in TRUNK_SCENE["talkgroups"]},
            listSystems=[B["head"], A["head"]], listTalkgroups=[5, 6, 900],
            chains={str(s["head"]): s["chain"] for s in TRUNK_SCENE["systems"]}))

    edit_vectors = []
    for suffix, sname in (("", "clean"), (" (noise base)", "noise")):
        img = images[sname]
        for name, head, changes, expect in SYSTEM_EDITS:
            cfg = dataclasses.replace(decode_trunk_system(img, head), **{snake(k): v for k, v in changes.items()})
            out = encode_trunk_system(cfg, img, head)
            if not suffix:
                for roff, hx in expect.items():
                    assert out[addr(head, roff)] == int(hx, 16), (name, hex(roff), out[addr(head, roff)], hx)
            allowed = {addr(head, int(o)) for o in expect}
            if "tag" in changes:
                allowed |= {addr(head, 2 + i) for i in range(16)}
            moved = {i for i in range(IMAGE_SIZE) if out[i] != img[i]}
            assert moved <= allowed, (name, sorted(map(hex, moved - allowed)))
            edit_vectors.append(dict(
                name=name + suffix, scene=sname, kind="system", target=head, changes=changes,
                expectedDiff={str(i): f"{out[i]:02x}" for i in sorted(moved)},
                expectBytes={str(addr(head, o)): v for o, v in expect.items()},
                allowedChangedOffsets=sorted(allowed)))
        for name, index, changes, expect in TG_EDITS:
            cfg = dataclasses.replace(decode_talkgroup(img, index), **{snake(k): v for k, v in changes.items()})
            out = encode_talkgroup(cfg, img, index)
            if not suffix:
                for off, hx in expect.items():
                    assert out[gaddr(index, off)] == int(hx, 16), (name, hex(off), out[gaddr(index, off)], hx)
            allowed = {gaddr(index, int(o)) for o in expect}
            if "tag" in changes:
                allowed |= {gaddr(index, 4 + i) for i in range(16)}
            moved = {i for i in range(IMAGE_SIZE) if out[i] != img[i]}
            assert moved <= allowed, (name, sorted(map(hex, moved - allowed)))
            edit_vectors.append(dict(
                name=name + suffix, scene=sname, kind="talkgroup", target=index, changes=changes,
                expectedDiff={str(i): f"{out[i]:02x}" for i in sorted(moved)},
                expectBytes={str(gaddr(index, o)): v for o, v in expect.items()},
                allowedChangedOffsets=sorted(allowed)))

    bad_freqs = list(A["frequenciesHz"])
    bad_freqs[0] = 851_000_001
    invalid = [
        ("system: type 7", "system", A["head"], dict(systemType=7)),
        ("system: multi site mode 3", "system", A["head"], dict(multiSiteMode=3)),
        ("system: tag too long", "system", A["head"], dict(tag="X" * 17)),
        ("system: tag not ascii", "system", A["head"], dict(tag="café")),
        ("system: frequency not a multiple of 625", "system", A["head"], dict(frequenciesHz=bad_freqs)),
        ("system: 31 frequencies", "system", A["head"], dict(frequenciesHz=A["frequenciesHz"][:31])),
        ("system: cc dwell 256", "system", A["head"], dict(ccDwell=256)),
        ("system: trunking table 3", "system", A["head"], dict(trunkingTable=3)),
        ("system: roam high 256", "system", A["head"], dict(roamHigh=256)),
        ("system: fleet preset 18", "system", A["head"], dict(fleetPreset=18)),
        ("system: fleet custom 7 entries", "system", A["head"], dict(fleetCustom=[1] * 7)),
        ("system: fleet custom value 15", "system", A["head"], dict(fleetCustom=[15] + [0] * 7)),
        ("system: custom tables 15 rows", "system", A["head"], dict(customTables=tables(A)[:15])),
        ("system: table step not a multiple of 625", "system", A["head"],
         dict(customTables=tables(A, r0=dict(stepHz=12_501)))),
        ("system: table step above 200 kHz", "system", A["head"],
         dict(customTables=tables(A, r0=dict(stepHz=200_625)))),
        ("system: table offset 65536", "system", A["head"], dict(customTables=tables(A, r0=dict(offset=65536)))),
        ("system: table offset negative", "system", A["head"], dict(customTables=tables(A, r0=dict(offset=-1)))),
        ("system: table channel 65536", "system", A["head"], dict(customTables=tables(A, r0=dict(chLo=65536)))),
        ("system: table base not a multiple of 625", "system", A["head"],
         dict(customTables=tables(A, r0=dict(baseHz=851_000_001)))),
        ("system: custom tables on a 4-object system", "system", B["head"],
         dict(customTables=tables(A))),
        ("system: fleet preset on a 4-object system", "system", B["head"], dict(fleetPreset=3)),
        ("system: fleet custom on a 4-object system", "system", B["head"], dict(fleetCustom=[0] * 8)),
        ("tg: tag too long", "talkgroup", 5, dict(tag="X" * 17)),
        ("tg: list 21", "talkgroup", 5, dict(scanLists=[21])),
        ("tg: list 0", "talkgroup", 5, dict(scanLists=[0])),
        ("tg: backlight 4", "talkgroup", 5, dict(backlight=4)),
        ("tg: object type 2", "talkgroup", 5, dict(objectType=2)),
        ("tg: delay 256", "talkgroup", 5, dict(delayTenths=256)),
        ("tg: alarm 8", "talkgroup", 5, dict(alarm=8)),
        ("tg: led color 8", "talkgroup", 5, dict(ledColor=8)),
        ("tg: id 65536", "talkgroup", 5, dict(talkgroupId=65536)),
        ("tg: id on a wildcard", "talkgroup", 900, dict(talkgroupId=5)),
        ("tg: wildcard off with an id out of range", "talkgroup", 900, dict(wildcard=False, talkgroupId=70000)),
        ("tg: system index 1852", "talkgroup", 5, dict(systemIndex=OBJECT_COUNT)),
    ]

    # structure errors: (name, scene, call, target) -> must raise
    structure = [dict(name=f"chain: {n}", scene=f"damaged:{n}", kind="system", target=A["head"])
                 for n in damaged]
    structure += [dict(name="system decode on a talkgroup object", scene="clean", kind="system", target=5),
                  dict(name="talkgroup decode on a system head", scene="clean", kind="talkgroup", target=1851),
                  dict(name="system decode on a continuation object", scene="clean", kind="system", target=1850),
                  dict(name="system decode on a free object", scene="clean", kind="system", target=100),
                  dict(name="object index out of range", scene="clean", kind="talkgroup", target=OBJECT_COUNT)]

    # random object contents behind a valid table: decode must match, round trip must be identical
    rng = random.Random(20261204)
    fuzz = []
    for _ in range(8):
        t = dict(table)
        o = {i: rng.randbytes(32) for i in objects}
        # keep the object kinds the table promises (byte 0 is the kind)
        for s in TRUNK_SCENE["systems"]:
            for i in s["chain"]:
                o[i] = bytes([2]) + o[i][1:]
        for g in TRUNK_SCENE["talkgroups"]:
            o[g["index"]] = bytes([1]) + o[g["index"]][1:]
        img = scene_image(t, o)
        fuzz.append(dict(
            scene=sparse(t, o),
            systems={str(h): camel(decode_trunk_system(img, h)) for h in list_trunk_systems(img)},
            talkgroups={str(i): camel(decode_talkgroup(img, i)) for i in list_talkgroups(img)}))

    return dict(
        imageSize=IMAGE_SIZE, tableOffset=TABLE_OFFSET, poolOffset=POOL_OFFSET, objectCount=OBJECT_COUNT,
        scenes=scenes, damagedScenes=damaged, decode=decode, edits=edit_vectors,
        invalid=[dict(name=n, scene="clean", kind=k, target=t, changes=c) for n, k, t, c in invalid],
        structure=structure, fuzz=fuzz)
