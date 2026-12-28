# SPDX-License-Identifier: GPL-3.0-or-later
"""Image fault vectors for spec/vectors/psr500/checks.json.

Imported by gen_vectors.py. Scenes and the expected faults are written out by hand from
docs/radios/psr500/memory-map.md, and asserted against the Python implementation.

A table entry is: bits 12-15 the kind (1 talkgroup, 2 trunking system, 3 search, 4 sweeper),
0x0800 the head of a chain, bits 0-10 the next object (0x7FF the end).
"""
from openpsr.radios.psr500.checks import image_faults
from synthetic import CHECKSUM_OFF, TRUNK_SCENE, build_trunk_scene, general_checksum, scene_image

from trunking_vectors import sparse


def talkgroup(tag, system):
    r = bytearray(32)
    r[0] = 1
    r[4:20] = tag.ljust(16).encode("ascii")
    r[0x1A:0x1C] = system.to_bytes(2, "little")
    return bytes(r)


def kind_byte(kind, search_type=0):
    r = bytearray(32)
    r[0] = kind
    r[0x1A] = search_type
    return bytes(r)


def case(name, table, objects, faults, header=b"\x01\x05", checksum=None):
    image = bytearray(scene_image(table, objects))
    image[:2] = header
    if checksum is None:
        checksum = general_checksum(image).to_bytes(2, "little")
    image[CHECKSUM_OFF:CHECKSUM_OFF + 2] = checksum
    got = [(f.area, f.message) for f in image_faults(image)]
    assert got == faults, (name, got)
    return dict(name=name, header=header.hex(), checksum=checksum.hex(), **sparse(table, objects),
                faults=[dict(area=a, message=m) for a, m in faults])


ORPHAN = ("trunking", 'Talkgroup "LOST" (object 5) belongs to system 1500, which does not exist.')
SHORT = ("trunking", "System at object 10: system 10: chain of 1 objects is too short")


STALE = ("general", "The settings checksum is wrong, so a setting may be damaged. Look over the General, Scan lists, "
                    "Weather and Advanced settings and the search lockouts, then repair the checksum.")


def checks():
    sound = build_trunk_scene(TRUNK_SCENE)
    cases = [
        case("empty memory", {}, {}, []),
        case("sound systems and talkgroups", *sound, []),
        # 01 05 and zeros sum to 6, so the right checksum is 5 - 6 = FFFF
        case("wrong settings checksum", {}, {}, [STALE], checksum=b"\xfe\xff"),
        case("a wrong settings checksum comes before faulty objects", {5: 0x1FFF}, {5: talkgroup("LOST", 1500)},
             [STALE, ORPHAN], checksum=b"\x00\x00"),
        case("unrecognized header", {5: 0x1FFF}, {5: talkgroup("LOST", 1500)},
             [("general", "Image check: header 00 00 does not match the PSR-500-family signature 01 05")],
             header=b"\x00\x00"),
        case("talkgroup whose system does not exist", {5: 0x1FFF}, {5: talkgroup("LOST", 1500)}, [ORPHAN]),
        case("talkgroup that belongs to no system is not a fault", {5: 0x1FFF}, {5: talkgroup("LOST", 0xFFFF)}, []),
        case("system of one object", {10: 0x2FFF}, {10: kind_byte(2)}, [SHORT]),
        case("system linking past the last object", {10: 0x2F6C}, {10: kind_byte(2)},
             [("trunking", "System at object 10: system 10: link to object 1900 is out of range")]),
        case("search object of one object", {20: 0x3FFF}, {20: kind_byte(3)},
             [("search", "Search object at 20: search object 20: expected 2 objects, found 1")]),
        case("search object of an unknown type", {20: 0x3815, 21: 0x37FF}, {20: kind_byte(3, 7)},
             [("search", "Search object at 20: unknown search type 7")]),
        case("sweeper holding another kind", {30: 0x481F, 31: 0x47FF}, {},
             [("sweepers", "Sweeper at 30: not a sweeper (kind byte 0)")]),
        case("several faults, listed by kind", {5: 0x1FFF, 10: 0x2FFF, 21: 0x4FFF},
             {5: talkgroup("LOST", 1500), 10: kind_byte(2)},
             [SHORT, ORPHAN, ("sweepers", "Sweeper at 21: sweeper 21: expected 2 objects, found 1")]),
    ]
    return dict(cases=cases)
