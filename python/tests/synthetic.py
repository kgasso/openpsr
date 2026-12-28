# SPDX-License-Identifier: GPL-3.0-or-later
"""Synthetic scanner images for tests.

Records are assembled byte-by-byte straight from the layout table in
docs/radios/psr500/memory-map.md, deliberately *not* via openpsr.conventional, so the
codec is tested against an independent statement of the format. None of this
is real programming: tags and frequencies are invented.
"""
from __future__ import annotations

import random

IMAGE_SIZE = 65408
HEADER = bytes.fromhex("01 05 3f 00 00 00 00 10 05 10")
IN_USE_TABLE = 0x980
OBJECT_BASE = 0x1800


def raw_record(tag="TEST", freq_hz=146_520_000, *, lists_lo=0x0001, lists_hi=0x0000,
               flags_a=0x42, alert=0x00, delay=0x14, unknown_18=b"\x00\x00",
               mode_sq=0x03 | 0x80, sq_val=0, terminator=0x00,
               ) -> bytes:
    assert freq_hz % 625 == 0
    r = bytearray(32)
    r[0:2] = lists_lo.to_bytes(2, "big")
    r[2:4] = lists_hi.to_bytes(2, "big")
    r[4:0x14] = tag.ljust(16).encode("ascii")
    r[0x14] = terminator
    r[0x15] = flags_a
    r[0x16] = alert
    r[0x17] = delay
    r[0x18:0x1A] = unknown_18
    r[0x1A:0x1D] = (freq_hz // 625).to_bytes(3, "little")
    r[0x1D] = mode_sq
    r[0x1E:0x20] = sq_val.to_bytes(2, "little")
    return bytes(r)


# A small, varied set exercising every field.
SAMPLE_RECORDS = [
    raw_record("SIMPLEX 2M", 146_520_000),
    raw_record("TEST REPEATER", 147_300_000, mode_sq=0x01 | 0x10, sq_val=13,      # FM, CTCSS idx 13
               lists_lo=0x0003, flags_a=0x42 | 0x01 | 0x08),                        # priority, backlight On
    raw_record("DCS TEST", 154_445_000, mode_sq=0x02 | 0x20, sq_val=6),            # NFM, DCS idx 6
    raw_record("P25 TEST", 851_012_500, mode_sq=0x03 | 0x30 | 0x80, sq_val=0x293,  # AUTO, NAC 293
               lists_hi=0x0038, alert=0x07 | 0x08 | (5 << 4) | 0x80,               # DTMF, latch, blue, flash
               flags_a=0xFF, delay=0xFA),
]


def build_image(records=None, *, noise_seed=1) -> bytes:
    """A 65,408-byte image: header, FF FF table with `records` marked in use
    at indices 0..n-1, records at 0x1800, and seeded filler elsewhere so
    'unknown bytes' really are non-trivial. The settings checksum is right."""
    records = SAMPLE_RECORDS if records is None else records
    rng = random.Random(noise_seed)
    img = bytearray(rng.randbytes(IMAGE_SIZE))
    img[:len(HEADER)] = HEADER
    for n in range(0x740):
        img[IN_USE_TABLE + 2 * n:IN_USE_TABLE + 2 * n + 2] = b"\xff\xff"
    for n, rec in enumerate(records):
        img[IN_USE_TABLE + 2 * n:IN_USE_TABLE + 2 * n + 2] = b"\xff\x0f"
        img[OBJECT_BASE + 32 * n:OBJECT_BASE + 32 * n + 32] = rec
    img[CHECKSUM_OFF:CHECKSUM_OFF + 2] = general_checksum(img).to_bytes(2, "little")
    return bytes(img)


# --------------------------------------------------------------------------
# General Configuration area (docs/radios/psr500/memory-map.md "Header / general area").
# Assembled byte by byte from the documented layout, NOT via openpsr.radios.psr500.general.

GENERAL_LEN = 0x6FD          # bytes 0x0000..0x06FC, including the checksum
CHECKSUM_OFF = 0x6FB


def general_checksum(buf) -> int:
    """(5 - sum(buf[0:0x6FB])) mod 65536, from the memory-map notes."""
    return (5 - sum(buf[:CHECKSUM_OFF])) & 0xFFFF


def general_header(*, noise_seed=None, patch=None) -> bytes:
    """A 0x6FD-byte header with factory-default values.

    noise_seed fills bytes that are not mapped (so tests can prove they are
    preserved). patch is {offset: byte} applied before the checksum is set.
    """
    h = bytearray(GENERAL_LEN)
    if noise_seed is not None:
        h[:] = random.Random(noise_seed).randbytes(GENERAL_LEN)
    h[0:2] = b"\x01\x05"
    h[2] = 0x2F                      # Digital AGC, Key Repeat, SuperTrack + unmapped bits
    h[6] = 0                         # backlight mode Normal
    h[7] = 0x10                      # area Both, level Bright, Dim LED = Dim
    h[8] = 5                         # backlight timeout
    h[9] = 16                        # contrast
    for i, line in enumerate((" - Welcome To - ", "Object Oriented ",
                              "Digital Trunking", "   RADIOSHACK   ")):
        h[0x0A + 16 * i:0x1A + 16 * i] = line.encode("ascii")
    h[0x4B] = 0                      # alerts Both
    h[0x4C] = 0x04                   # sound On, key beeps on
    for i, v in enumerate((190, 230, 260, 290, 320)):
        h[0x4D + 2 * i:0x4F + 2 * i] = v.to_bytes(2, "little")
    h[0x57] = 1                      # Alkaline
    for i, v in enumerate((511, 502, 497, 484, 471, 462, 444, 430, 502, 493, 480, 466)):
        h[0x58 + 2 * i:0x5A + 2 * i] = v.to_bytes(2, "little")
    for i, s in enumerate(("Fire $", "Police $", "Sheriff $", "City $", "County $",
                           "State $", "Qtxt 7 $", "Qtxt 8 $", "Qtxt 9 $", "Qtxt 0 $")):
        h[0x70 + 17 * i:0x81 + 17 * i] = s.ljust(16).encode("ascii") + b"\x00"
    for i, rgb in enumerate(((0, 0, 0), (255, 0, 0), (255, 255, 0), (0, 255, 0),
                             (0, 255, 255), (0, 0, 255), (255, 0, 255), (255, 255, 255))):
        h[0x11A + 3 * i:0x11D + 3 * i] = bytes(rgb)
    for i in range(20):
        base = 0x132 + 18 * i
        h[base:base + 16] = f"Scan List {i + 1:02d}".ljust(16).encode("ascii")
        h[base + 16] = 0
        h[base + 17] = 1 if i == 0 else 0
    h[0x29A] = 1                     # default scan list
    h[0x6D5] = 0x03                  # bit0 always set; bit1 set = hit counts disabled
    h[0x6D7], h[0x6D8], h[0x6D9], h[0x6DA] = 50, 150, 5, 50   # LCD on/off, LED on/off
    h[0x6EF] = 99                    # charge time
    h[0x6F0] = 0xA2                  # wildcard, dupe check, priority interrupts TG
    h[0x6F1] = 0                     # channels per check
    h[0x6F2] = 20                    # check interval
    h[0x6F6] = 30                    # low battery alert
    for off, val in (patch or {}).items():
        h[off] = val
    h[CHECKSUM_OFF:CHECKSUM_OFF + 2] = general_checksum(h).to_bytes(2, "little")
    return bytes(h)


def advanced_header(*, noise_seed=None, patch=None) -> bytes:
    """general_header() plus the Weather/Advanced factory defaults (0x4D signal bars
    and 0x0589-0x06FA), assembled byte-by-byte from docs/radios/psr500/memory-map.md.

    With noise_seed the bytes nothing maps (0x59A-0x59D, 0x5A2, 0x6CA, 0x6D2-0x6D3,
    the high bytes of the values handled as one byte, WX bit 7, ...) stay random, so
    tests can prove they are preserved; without it they get their factory values.
    patch is {offset: byte} applied before the checksum is set.
    """
    h = bytearray(general_header(noise_seed=noise_seed))

    def le16(off, v):
        h[off:off + 2] = v.to_bytes(2, "little")

    for off, v in zip(range(0x589, 0x599, 2), (252, 527, 210, 594, 210, 558, 174, 633)):
        le16(off, v)                 # ZeroMatic: 5K in/out low/high, then other
    h[0x599] = 5                     # ZeroMatic check delay
    h[0x59E] &= 0x80                 # no WX attenuator on (bit 7 is not ours)
    h[0x59F] = 0                     # priority channel disabled
    h[0x5A0] = 60                    # priority check interval, 0.1 s
    h[0x5A1] = 0                     # alarm length
    h[0x5A3], h[0x5A4] = 5, 20       # tone detect timeout, threshold
    for i in range(10):
        o = 0x5A5 + 29 * i
        h[o:o + 16] = f"SAME {i + 1:02d}".ljust(16).encode("ascii")
        h[o + 0x10] = 0
        h[o + 0x11:o + 0x17] = b"******"
        h[o + 0x17] = 0
        h[o + 0x18:o + 0x1B] = b"***"
        h[o + 0x1B] = 0
        h[o + 0x1C] = 0x12 if i == 0 else 0x02
    h[0x6C7:0x6CA] = bytes((10, 15, 20))     # squelch timeouts, max search tunes
    h[0x6CB:0x6D2] = bytes((10, 5, 5, 10, 150, 50, 5))
    h[0x6D4] = 20                    # resume delay
    h[0x6D6] = 0                     # tune mode text Off
    le16(0x6DB, 2000)                # HD5 fade delay
    le16(0x6DD, 500)                 # HD2 mute time
    h[0x6DF] = 75                    # HD2 qualify analog
    le16(0x6E1, 500)                 # HD5 search delay
    h[0x6E3] = 100                   # HD5 query interval
    h[0x6E5] = 60                    # digital detect time
    h[0x6E6] = 150                   # Motorola delay time
    h[0x6E8:0x6EF] = bytes((80, 10, 18, 35, 30, 50, 100))   # Mot thr, EDACS thr/GCG/holdoff, P25 x3
    h[0x6F0] &= ~0x08 & 0xFF         # LED Shows RSSI off
    h[0x6F3] = 100                   # HD2 qualify digital
    h[0x6F5] = 20                    # noise threshold
    h[0x6F7] = 90                    # alarm listen
    le16(0x6F9, 0x2B2B)              # Motorola end tone pattern
    if noise_seed is None:
        h[0x59A:0x59E] = bytes((0x00, 0x20, 0x00, 0x30))   # unmapped constants, 0x59A-0x59D
        h[0x5A2] = 0
        h[0x6CA] = 0
        h[0x6D2] = h[0x6D3] = 0
        for off in (0x6E0, 0x6E4, 0x6E7, 0x6F4):
            h[off] = 0               # high bytes of the one-byte-handled values
    for off, val in (patch or {}).items():
        h[off] = val
    h[CHECKSUM_OFF:CHECKSUM_OFF + 2] = general_checksum(h).to_bytes(2, "little")
    return bytes(h)


# ------------------------------------------------------------------- trunking

def _freqs(**by_lcn):
    out = [0] * 32
    for k, hz in by_lcn.items():
        out[int(k[1:]) - 1] = hz
    return out


def _custom_tables(rows):
    out = [dict(chLo=0, chHi=0, stepHz=0, offset=0, baseHz=0) for _ in range(16)]
    for i, (lo, hi, step, off, base) in rows.items():
        out[i] = dict(chLo=lo, chHi=hi, stepHz=step, offset=off, baseHz=base)
    return out


TRUNK_SCENE = dict(
    systems=[
        # Motorola/P25 family: 10 objects, head at the top of the pool, chain pointing at index-1
        dict(head=1851, chain=list(range(1851, 1841, -1)), tag="TSYS A", systemType=3,
             audioBoost=False, ltrAutoHr=False, edacsNarrowInvert=False, multiSiteMode=1,
             frequenciesHz=_freqs(l1=851_012_500, l32=866_987_500), ccDwell=3,
             superTrack=True, digitalAgc=True, lockout=False, nfm=False, attenuator=False,
             trunkingTable=1, scanAllControlChannels=False, roamHigh=93, roamLow=78, fleetPreset=17,
             fleetCustom=[1, 2, 3, 4, 5, 6, 7, 8],
             customTables=_custom_tables({0: (100, 200, 12_500, 7, 851_012_500),
                                          1: (1000, 1023, 25_000, 100, 860_500_000),
                                          4: (10, 20, 50_000, 40000, 450_500_000)})),
        # EDACS family: 4 objects, head at the top, continuation objects at the bottom of the pool
        dict(head=1841, chain=[1841, 2, 3, 4], tag="TSYS B", systemType=4,
             audioBoost=True, ltrAutoHr=False, edacsNarrowInvert=False, multiSiteMode=0,
             frequenciesHz=_freqs(l1=851_025_000, l2=851_037_500, l5=851_075_000), ccDwell=5,
             superTrack=False, digitalAgc=True, lockout=False, nfm=True, attenuator=False,
             trunkingTable=0, scanAllControlChannels=False, roamHigh=0, roamLow=0, fleetPreset=None,
             fleetCustom=None, customTables=None),
    ],
    talkgroups=[
        dict(index=5, tag="TG ONE", scanLists=[1], favorites=False, skywarn=False, priority=False,
             lockout=False, delayEnabled=True, audioBoost=False, backlight=0, objectType=0,
             delayTenths=20, alarm=0, ledLatch=False, ledColor=0, ledFlash=False,
             systemIndex=1851, talkgroupId=1234, wildcard=False),
        dict(index=6, tag="PRIVATE", scanLists=[2, 12, 20], favorites=True, skywarn=False, priority=True,
             lockout=False, delayEnabled=False, audioBoost=True, backlight=1, objectType=1,
             delayTenths=0, alarm=7, ledLatch=True, ledColor=5, ledFlash=True,
             systemIndex=1841, talkgroupId=65535, wildcard=False),
        dict(index=900, tag="WILDCARD", scanLists=[1], favorites=False, skywarn=False, priority=False,
             lockout=False, delayEnabled=True, audioBoost=False, backlight=0, objectType=0,
             delayTenths=20, alarm=0, ledLatch=False, ledColor=0, ledFlash=False,
             systemIndex=1851, talkgroupId=65535, wildcard=True),
    ],
    conventional=[7],    # a decoy: table entry 0FFF only
)


def build_trunk_scene(scene=TRUNK_SCENE, noise_seed=None):
    """Return ({index: table entry}, {index: 32 bytes}) assembled byte by byte from the memory map.

    With noise_seed every byte the codec does not own is random (WX-style proof that unmapped
    bytes survive). No codec code is used.
    """
    rng = random.Random(noise_seed) if noise_seed is not None else None

    def noise(n):
        return rng.randbytes(n) if rng else bytes(n)

    table, objects = {}, {}
    for s in scene["systems"]:
        chain = s["chain"]
        r = bytearray(noise(32 * len(chain)))
        r[0] = 2
        r[1] = (0x80 if s["edacsNarrowInvert"] else 0) | s["systemType"] | (0x08 if s["audioBoost"] else 0) |             (0x10 if s["ltrAutoHr"] else 0) | (s["multiSiteMode"] << 5)
        r[2:18] = s["tag"].ljust(16).encode("ascii")
        for i, hz in enumerate(s["frequenciesHz"]):
            r[0x13 + 3 * i:0x16 + 3 * i] = (hz // 625).to_bytes(3, "little")
        r[0x73] = s["ccDwell"]
        flags = (0x80 if s["superTrack"] else 0) | (0x40 if s["digitalAgc"] else 0) |             (0x20 if s["lockout"] else 0) | (0x10 if s["nfm"] else 0) | (0x01 if s["attenuator"] else 0) |             {0: 0, 1: 0x04, 2: 0x08}[s["trunkingTable"]]
        r[0x74] = flags | (0x02 if s["scanAllControlChannels"] else 0)
        r[0x75], r[0x76] = s["roamHigh"], s["roamLow"]
        if s["fleetPreset"] is not None:
            r[0x137] = s["fleetPreset"]
            r[0x138:0x140] = bytes(s["fleetCustom"])
            for i, row in enumerate(s["customTables"]):
                o = 0x77 + 12 * i          # chLo(2) chHi(2) step(2) ?(1) offset(2) base(3); ? stays noise
                r[o:o + 2] = row["chLo"].to_bytes(2, "little")
                r[o + 2:o + 4] = row["chHi"].to_bytes(2, "little")
                r[o + 4:o + 6] = (row["stepHz"] // 625).to_bytes(2, "little")
                r[o + 7:o + 9] = row["offset"].to_bytes(2, "little")
                r[o + 9:o + 12] = (row["baseHz"] // 625).to_bytes(3, "little")
        for k, idx in enumerate(chain):
            objects[idx] = bytes(r[32 * k:32 * k + 32])
            nxt = chain[k + 1] if k + 1 < len(chain) else 0x7FF
            table[idx] = 0x2000 | (0x0800 if k == 0 else 0) | nxt
    for g in scene["talkgroups"]:
        r = bytearray(noise(32))
        r[0] = 1
        lists = g["scanLists"]
        m16 = sum(1 << (n - 1) for n in lists if n <= 16)
        r[1], r[2] = m16 & 0xFF, m16 >> 8
        r[3] = (r[3] & 0xC0) | sum(1 << (n - 17) for n in lists if n > 16) |             (0x10 if g["favorites"] else 0) | (0x20 if g["skywarn"] else 0)
        r[4:20] = g["tag"].ljust(16).encode("ascii")
        r[0x15] = (0x01 if g["priority"] else 0) | (g["objectType"] << 1) | (g["backlight"] << 3) |             (0x20 if g["lockout"] else 0) | (0x40 if g["delayEnabled"] else 0) | (0x80 if g["audioBoost"] else 0)
        r[0x16] = g["alarm"] | (0x08 if g["ledLatch"] else 0) | (g["ledColor"] << 4) | (0x80 if g["ledFlash"] else 0)
        r[0x17] = g["delayTenths"]
        r[0x1A:0x1C] = g["systemIndex"].to_bytes(2, "little")
        r[0x1C:0x1E] = g["talkgroupId"].to_bytes(2, "little")
        r[0x1E] = 0xFF if g["wildcard"] else 0x00      # real IDs never use this byte
        objects[g["index"]] = bytes(r)
        table[g["index"]] = 0x1FFF
    for idx in scene["conventional"]:
        objects[idx] = bytes(noise(32))
        table[idx] = 0x0FFF
    return table, objects


def scene_image(table, objects) -> bytes:
    """Expand a sparse scene into a full 65,408-byte image (free table, zeroed pool)."""
    img = bytearray(IMAGE_SIZE)
    img[IN_USE_TABLE:OBJECT_BASE] = bytes([0xFF]) * (OBJECT_BASE - IN_USE_TABLE)
    for idx, e in table.items():
        img[IN_USE_TABLE + 2 * idx:IN_USE_TABLE + 2 * idx + 2] = e.to_bytes(2, "little")
    for idx, obj in objects.items():
        img[OBJECT_BASE + 32 * idx:OBJECT_BASE + 32 * idx + 32] = obj
    return bytes(img)
