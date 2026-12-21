# SPDX-License-Identifier: GPL-3.0-or-later
"""Trunking systems and talkgroups (docs/radios/psr500/memory-map.md, "Object table and chains").

Same contract as core/src/radios/psr500/trunking.ts. These codecs work on a whole 65,408-byte
image because a trunking system is a chain of objects linked through the table
at 0x980. `decode_trunk_system` reads the chain into one logical byte stream;
`encode_trunk_system` edits that stream in place and writes back only the bytes
that changed. Everything unmapped is preserved, and values are validated only
when they differ from what the image already holds.

Not supported (refused, never guessed): adding or deleting objects, and changing
a system's type across the Motorola/P25 <-> EDACS/LTR boundary, which needs the chain
reallocated.

Talkgroup `scan_lists` is a sorted list of ints (the TypeScript side uses an
array too), unlike Conventional.scan_lists which is a frozenset.
"""
from __future__ import annotations

import dataclasses
from dataclasses import dataclass, field
from typing import List, Optional

IMAGE_SIZE = 65408
TABLE_OFFSET = 0x980
POOL_OFFSET = 0x1800
OBJECT_SIZE = 32
OBJECT_COUNT = (IMAGE_SIZE - POOL_OFFSET) // OBJECT_SIZE   # 1852

KIND_CONVENTIONAL, KIND_TALKGROUP, KIND_SYSTEM, KIND_FREE = 0, 1, 2, 0xF
_HEAD_BIT = 0x0800
_LINK_MASK = 0x07FF
_LINK_END = 0x07FF
_MAX_CHAIN = 64

SYSTEM_TYPES = ("Motorola 800/900", "Motorola VHF/UHF", "P25 Manual", "P25 Auto",
                "EDACS Standard", "EDACS Narrow", "LTR")
MULTI_SITE_MODES = ("Off", "ROAM", "STAT")
TRUNKING_TABLES = ("Normal/Default", "Splinter", "Custom")
FLEET_PRESET_CUSTOM = 17      # 0 Type II, 1..16 = E1P1..E1P16, 17 Custom
TG_OBJECT_TALKGROUP, TG_OBJECT_PRIVATE = 0, 1
LCN_COUNT = 32
FLEET_BLOCKS = 8
FLEET_BLOCK_MAX = 14          # S14, the highest block code
CUSTOM_TABLE_COUNT = 16
FREQ_STEP_HZ = 625
TABLE_STEP_MAX_HZ = 200_000   # the largest custom table step accepted


class TrunkError(ValueError):
    pass


@dataclass
class TrunkSystem:
    tag: str = ""
    system_type: int = 0
    audio_boost: bool = False
    ltr_auto_hr: bool = False
    edacs_narrow_invert: bool = False   # bit 7 of R[1]; applies to EDACS Narrow only
    multi_site_mode: int = 0
    frequencies_hz: List[int] = field(default_factory=lambda: [0] * LCN_COUNT)
    cc_dwell: int = 0
    super_track: bool = True
    digital_agc: bool = True
    lockout: bool = False
    nfm: bool = False
    attenuator: bool = False
    trunking_table: int = 0
    scan_all_control_channels: bool = False
    roam_high: int = 95
    roam_low: int = 75
    fleet_preset: Optional[int] = None
    fleet_custom: Optional[List[int]] = None
    # 16 rows of dicts with the camelCase keys chLo, chHi, stepHz, offset, baseHz (like the SAME
    # entries in advanced.py); None when the system layout has no table area
    custom_tables: Optional[List[dict]] = None


@dataclass
class Talkgroup:
    tag: str = ""
    scan_lists: List[int] = field(default_factory=list)
    favorites: bool = False
    skywarn: bool = False
    priority: bool = False
    lockout: bool = False
    delay_enabled: bool = True
    audio_boost: bool = False
    backlight: int = 0
    object_type: int = 0
    delay_tenths: int = 20
    alarm: int = 0
    led_latch: bool = False
    led_color: int = 0
    led_flash: bool = False
    system_index: int = 0
    talkgroup_id: int = 0
    # A wildcard: the ID bytes +0x1C..+0x1E are FF FF FF and there is no real ID
    wildcard: bool = False


# ------------------------------------------------------------ object table

def _need(image) -> None:
    if len(image) != IMAGE_SIZE:
        raise TrunkError(f"need a {IMAGE_SIZE}-byte image, got {len(image)}")


def table_entry(image, index: int) -> int:
    o = TABLE_OFFSET + 2 * index
    return image[o] | (image[o + 1] << 8)


def _kind(entry: int) -> int:
    return entry >> 12


def _is_head(entry: int) -> bool:
    return bool(entry & _HEAD_BIT)


def _object_offset(index: int) -> int:
    return POOL_OFFSET + OBJECT_SIZE * index


def _check_index(index: int) -> None:
    if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < OBJECT_COUNT:
        raise TrunkError(f"object index {index!r} out of range 0..{OBJECT_COUNT - 1}")


def list_trunk_systems(image) -> List[int]:
    """Indices of the head object of every trunking system."""
    _need(image)
    return [i for i in range(OBJECT_COUNT)
            if _kind(table_entry(image, i)) == KIND_SYSTEM and _is_head(table_entry(image, i))]


def list_talkgroups(image) -> List[int]:
    """Indices of every trunking talkgroup object."""
    _need(image)
    return [i for i in range(OBJECT_COUNT)
            if _kind(table_entry(image, i)) == KIND_TALKGROUP and _is_head(table_entry(image, i))]


def system_chain(image, head: int) -> List[int]:
    """The object indices of a system, head first, following the table links."""
    _need(image)
    _check_index(head)
    first = table_entry(image, head)
    if _kind(first) != KIND_SYSTEM or not _is_head(first):
        raise TrunkError(f"object {head} is not the head of a trunking system")
    chain = [head]
    seen = {head}
    link = first & _LINK_MASK
    while link != _LINK_END:
        if link >= OBJECT_COUNT:
            raise TrunkError(f"system {head}: link to object {link} is out of range")
        if link in seen:
            raise TrunkError(f"system {head}: object chain loops at {link}")
        e = table_entry(image, link)
        if _kind(e) != KIND_SYSTEM or _is_head(e):
            raise TrunkError(f"system {head}: object {link} is not a continuation of a system")
        chain.append(link)
        seen.add(link)
        if len(chain) > _MAX_CHAIN:
            raise TrunkError(f"system {head}: chain is too long")
        link = e & _LINK_MASK
    return chain


# ----------------------------------------------------------- system layout

_R_TAG = 0x02
_R_LCN = 0x13
_R_DWELL, _R_FLAGS, _R_ROAM_HIGH, _R_ROAM_LOW = 0x73, 0x74, 0x75, 0x76
# the observed ROAM thresholds when a system becomes Motorola/P25 (they are zero for EDACS/LTR)
_ROAM_HIGH_DEFAULT, _ROAM_LOW_DEFAULT = 95, 75
_R_TABLES, _R_TABLE_STRIDE = 0x77, 12    # chLo(2) chHi(2) step(2) ?(1) offset(2) base(3)
_R_FLEET_PRESET, _R_FLEET_CUSTOM = 0x137, 0x138
_R_MIN_LEN, _R_FLEET_LEN = 0x80, 0x140

_T_TYPE_MASK, _T_AUDIO_BOOST, _T_LTR_AUTO_HR, _T_EDACS_NARROW_INVERT = 0x07, 0x08, 0x10, 0x80
_T_MULTI_MASK, _T_MULTI_SHIFT = 0x60, 5
_F_SUPER_TRACK, _F_AGC, _F_LOCKOUT, _F_NFM = 0x80, 0x40, 0x20, 0x10
_F_TABLE_CUSTOM, _F_TABLE_SPLINTER, _F_ATTENUATOR, _F_SCAN_ALL = 0x08, 0x04, 0x01, 0x02


def _type_group(t: int) -> int:
    return 0 if t <= 3 else 1


def _read_stream(image, chain) -> bytearray:
    r = bytearray()
    for idx in chain:
        o = _object_offset(idx)
        r += image[o:o + OBJECT_SIZE]
    return r


def _ascii16(b, off: int) -> str:
    return "".join(chr(c) if c < 0x80 else "�" for c in b[off:off + 16]).rstrip(" ")


def _check_tag(label: str, s) -> None:
    if not isinstance(s, str):
        raise TrunkError(f"{label} {s!r} must be a string")
    try:
        s.encode("ascii")
    except UnicodeEncodeError:
        raise TrunkError(f"{label} {s!r} must be ASCII") from None
    if len(s) > 16:
        raise TrunkError(f"{label} {s!r} is longer than 16 characters")
    if any(ord(c) < 0x20 or ord(c) == 0x7F for c in s):
        raise TrunkError(f"{label} {s!r} contains control characters")


def _check_int(label: str, v, lo: int, hi: int) -> None:
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise TrunkError(f"{label} {v!r} out of range {lo}..{hi}")


# ------------------------------------------------------------------ system

def decode_trunk_system(image, head: int) -> TrunkSystem:
    chain = system_chain(image, head)
    if len(chain) * OBJECT_SIZE < _R_MIN_LEN:
        raise TrunkError(f"system {head}: chain of {len(chain)} objects is too short")
    r = _read_stream(image, chain)
    t, f = r[1], r[_R_FLAGS]
    has_fleet = len(r) >= _R_FLEET_LEN
    return TrunkSystem(
        tag=_ascii16(r, _R_TAG),
        system_type=t & _T_TYPE_MASK,
        audio_boost=bool(t & _T_AUDIO_BOOST),
        ltr_auto_hr=bool(t & _T_LTR_AUTO_HR),
        edacs_narrow_invert=bool(t & _T_EDACS_NARROW_INVERT),
        multi_site_mode=(t & _T_MULTI_MASK) >> _T_MULTI_SHIFT,
        frequencies_hz=[int.from_bytes(r[_R_LCN + 3 * i:_R_LCN + 3 * i + 3], "little") * FREQ_STEP_HZ
                        for i in range(LCN_COUNT)],
        cc_dwell=r[_R_DWELL],
        super_track=bool(f & _F_SUPER_TRACK),
        digital_agc=bool(f & _F_AGC),
        lockout=bool(f & _F_LOCKOUT),
        nfm=bool(f & _F_NFM),
        attenuator=bool(f & _F_ATTENUATOR),
        trunking_table=2 if f & _F_TABLE_CUSTOM else 1 if f & _F_TABLE_SPLINTER else 0,
        scan_all_control_channels=bool(f & _F_SCAN_ALL),
        roam_high=r[_R_ROAM_HIGH],
        roam_low=r[_R_ROAM_LOW],
        fleet_preset=r[_R_FLEET_PRESET] if has_fleet else None,
        fleet_custom=list(r[_R_FLEET_CUSTOM:_R_FLEET_CUSTOM + FLEET_BLOCKS]) if has_fleet else None,
        custom_tables=[dict(
            chLo=int.from_bytes(r[o:o + 2], "little"),
            chHi=int.from_bytes(r[o + 2:o + 4], "little"),
            stepHz=int.from_bytes(r[o + 4:o + 6], "little") * FREQ_STEP_HZ,
            offset=int.from_bytes(r[o + 7:o + 9], "little"),
            baseHz=int.from_bytes(r[o + 9:o + 12], "little") * FREQ_STEP_HZ,
        ) for o in (_R_TABLES + _R_TABLE_STRIDE * i for i in range(CUSTOM_TABLE_COUNT))] if has_fleet else None,
    )


CHAIN_MOTOROLA, CHAIN_EDACS = 10, 4     # objects in a Motorola/P25 chain and an EDACS/LTR chain
_FREE_ENTRY = 0xFFFF


def free_indices(image) -> List[int]:
    """Free object indices, lowest first (table entry FFFF)."""
    _need(image)
    return [i for i in range(OBJECT_COUNT) if table_entry(image, i) == _FREE_ENTRY]


def set_table_entry(image: bytearray, index: int, entry: int) -> None:
    image[TABLE_OFFSET + 2 * index:TABLE_OFFSET + 2 * index + 2] = entry.to_bytes(2, "little")


def clear_object(image: bytearray, index: int) -> None:
    """Free an object, as observed: table entry FFFF and the 32 bytes zeroed."""
    set_table_entry(image, index, _FREE_ENTRY)
    o = _object_offset(index)
    image[o:o + OBJECT_SIZE] = bytes(OBJECT_SIZE)


def chain_entries(chain: List[int]) -> List[int]:
    """Table entries for a system chain: head (kind 2, head bit) linking down the list, last = end."""
    return [0x2000 | (_HEAD_BIT if k == 0 else 0) | (chain[k + 1] if k + 1 < len(chain) else _LINK_END)
            for k in range(len(chain))]


def write_system(image: bytearray, chain: List[int], stream: bytes) -> None:
    """Write a logical stream across a chain of objects and set its table entries."""
    for k, (idx, entry) in enumerate(zip(chain, chain_entries(chain))):
        set_table_entry(image, idx, entry)
        o = _object_offset(idx)
        image[o:o + OBJECT_SIZE] = stream[k * OBJECT_SIZE:(k + 1) * OBJECT_SIZE]


def reallocate_system(image, head: int, new_len: int) -> bytes:
    """Resize a system's chain as observed on a type change across families: the head
    stays, the other objects are freed, and the new continuation objects come from the lowest free
    indices. The logical stream is kept (cut short when shrinking, zero-filled when growing)."""
    chain = system_chain(image, head)
    if len(chain) == new_len:
        return bytes(image)
    old = bytes(_read_stream(image, chain))
    out = bytearray(image)
    for idx in chain[1:]:
        clear_object(out, idx)
    free = free_indices(out)
    if len(free) < new_len - 1:
        raise TrunkError(f"system {head}: not enough free object slots ({len(free)} free, {new_len - 1} needed)")
    stream = bytearray(new_len * OBJECT_SIZE)
    stream[:min(len(old), len(stream))] = old[:len(stream)]
    write_system(out, [head] + free[:new_len - 1], bytes(stream))
    return bytes(out)


def encode_trunk_system(cfg: TrunkSystem, image, head: int) -> bytes:
    """Return `image` with `cfg` written over the system whose head object is `head`."""
    # A type change across the Motorola/P25 <-> EDACS/LTR boundary resizes the chain first.
    start = decode_trunk_system(image, head)
    if (cfg.system_type != start.system_type and isinstance(cfg.system_type, int)
            and not isinstance(cfg.system_type, bool) and 0 <= cfg.system_type < len(SYSTEM_TYPES)
            and _type_group(cfg.system_type) != _type_group(start.system_type)):
        grow = _type_group(cfg.system_type) == 0
        image = reallocate_system(image, head, CHAIN_MOTOROLA if grow else CHAIN_EDACS)
        after = decode_trunk_system(image, head)
        # Such a change rewrites the ROAM thresholds; values the caller set itself are kept.
        roam_high = cfg.roam_high if cfg.roam_high != start.roam_high else (_ROAM_HIGH_DEFAULT if grow else 0)
        roam_low = cfg.roam_low if cfg.roam_low != start.roam_low else (_ROAM_LOW_DEFAULT if grow else 0)
        if grow:
            cfg = dataclasses.replace(
                cfg,
                roam_high=roam_high,
                roam_low=roam_low,
                fleet_preset=after.fleet_preset if cfg.fleet_preset is None else cfg.fleet_preset,
                fleet_custom=after.fleet_custom if cfg.fleet_custom is None else cfg.fleet_custom,
                custom_tables=after.custom_tables if cfg.custom_tables is None else cfg.custom_tables)
        else:
            cfg = dataclasses.replace(cfg, roam_high=roam_high, roam_low=roam_low,
                                      fleet_preset=None, fleet_custom=None, custom_tables=None)
    chain = system_chain(image, head)
    before = decode_trunk_system(image, head)
    r = _read_stream(image, chain)
    orig = bytes(r)
    label = f"system {head}"

    if len(cfg.frequencies_hz) != LCN_COUNT:
        raise TrunkError(f"{label}: frequencies_hz needs {LCN_COUNT} entries")

    def set_bit(off, mask, on):
        r[off] = (r[off] | mask) if on else (r[off] & ~mask & 0xFF)

    if cfg.tag != before.tag:
        _check_tag(f"{label} tag", cfg.tag)
        r[_R_TAG:_R_TAG + 16] = cfg.tag.ljust(16).encode("ascii")

    if cfg.system_type != before.system_type:
        _check_int(f"{label} system_type", cfg.system_type, 0, len(SYSTEM_TYPES) - 1)
        r[1] = (r[1] & ~_T_TYPE_MASK & 0xFF) | cfg.system_type
    if cfg.audio_boost != before.audio_boost:
        set_bit(1, _T_AUDIO_BOOST, cfg.audio_boost)
    if cfg.ltr_auto_hr != before.ltr_auto_hr:
        set_bit(1, _T_LTR_AUTO_HR, cfg.ltr_auto_hr)
    if cfg.edacs_narrow_invert != before.edacs_narrow_invert:
        set_bit(1, _T_EDACS_NARROW_INVERT, cfg.edacs_narrow_invert)
    if cfg.multi_site_mode != before.multi_site_mode:
        _check_int(f"{label} multi_site_mode", cfg.multi_site_mode, 0, len(MULTI_SITE_MODES) - 1)
        r[1] = (r[1] & ~_T_MULTI_MASK & 0xFF) | (cfg.multi_site_mode << _T_MULTI_SHIFT)

    for i in range(LCN_COUNT):
        hz = cfg.frequencies_hz[i]
        if hz == before.frequencies_hz[i]:
            continue
        if isinstance(hz, bool) or not isinstance(hz, int) or hz < 0 or hz % FREQ_STEP_HZ:
            raise TrunkError(f"{label} LCN {i + 1} frequency {hz!r} must be a multiple of {FREQ_STEP_HZ} Hz")
        raw = hz // FREQ_STEP_HZ
        if raw > 0xFFFFFF:
            raise TrunkError(f"{label} LCN {i + 1} frequency {hz} is too large")
        r[_R_LCN + 3 * i:_R_LCN + 3 * i + 3] = raw.to_bytes(3, "little")

    if cfg.cc_dwell != before.cc_dwell:
        _check_int(f"{label} cc_dwell", cfg.cc_dwell, 0, 255)
        r[_R_DWELL] = cfg.cc_dwell
    for name, mask in (("super_track", _F_SUPER_TRACK), ("digital_agc", _F_AGC), ("lockout", _F_LOCKOUT),
                       ("nfm", _F_NFM), ("attenuator", _F_ATTENUATOR)):
        if getattr(cfg, name) != getattr(before, name):
            set_bit(_R_FLAGS, mask, getattr(cfg, name))
    if cfg.scan_all_control_channels != before.scan_all_control_channels:
        set_bit(_R_FLAGS, _F_SCAN_ALL, cfg.scan_all_control_channels)
    if cfg.trunking_table != before.trunking_table:
        _check_int(f"{label} trunking_table", cfg.trunking_table, 0, len(TRUNKING_TABLES) - 1)
        set_bit(_R_FLAGS, _F_TABLE_SPLINTER, cfg.trunking_table == 1)
        set_bit(_R_FLAGS, _F_TABLE_CUSTOM, cfg.trunking_table == 2)
    if cfg.roam_high != before.roam_high:
        _check_int(f"{label} roam_high", cfg.roam_high, 0, 255)
        r[_R_ROAM_HIGH] = cfg.roam_high
    if cfg.roam_low != before.roam_low:
        _check_int(f"{label} roam_low", cfg.roam_low, 0, 255)
        r[_R_ROAM_LOW] = cfg.roam_low

    if cfg.fleet_preset != before.fleet_preset:
        if before.fleet_preset is None:
            raise TrunkError(f"{label} has no fleet map in this layout")
        _check_int(f"{label} fleet_preset", cfg.fleet_preset, 0, FLEET_PRESET_CUSTOM)
        r[_R_FLEET_PRESET] = cfg.fleet_preset
    bc = before.fleet_custom
    cc = None if cfg.fleet_custom is None else list(cfg.fleet_custom)
    if cc != bc:
        if bc is None:
            raise TrunkError(f"{label} has no fleet map in this layout")
        if cc is None or len(cc) != FLEET_BLOCKS:
            raise TrunkError(f"{label} fleet_custom needs {FLEET_BLOCKS} entries")
        for i, v in enumerate(cc):
            if v != bc[i]:
                _check_int(f"{label} fleet_custom[{i}]", v, 0, FLEET_BLOCK_MAX)
                r[_R_FLEET_CUSTOM + i] = v

    bt = before.custom_tables
    ct = None if cfg.custom_tables is None else [dict(row) for row in cfg.custom_tables]
    if ct != bt:
        if bt is None:
            raise TrunkError(f"{label} has no custom table area in this layout")
        if ct is None or len(ct) != CUSTOM_TABLE_COUNT:
            raise TrunkError(f"{label} custom_tables needs {CUSTOM_TABLE_COUNT} entries")
        for i, (row, old) in enumerate(zip(ct, bt)):
            o = _R_TABLES + _R_TABLE_STRIDE * i
            name = f"{label} custom_tables[{i}]"
            if row["chLo"] != old["chLo"]:
                _check_int(f"{name}.chLo", row["chLo"], 0, 0xFFFF)
                r[o:o + 2] = row["chLo"].to_bytes(2, "little")
            if row["chHi"] != old["chHi"]:
                _check_int(f"{name}.chHi", row["chHi"], 0, 0xFFFF)
                r[o + 2:o + 4] = row["chHi"].to_bytes(2, "little")
            if row["stepHz"] != old["stepHz"]:
                v = row["stepHz"]
                if isinstance(v, bool) or not isinstance(v, int) or v < 0 or v % FREQ_STEP_HZ or v > TABLE_STEP_MAX_HZ:
                    raise TrunkError(f"{name}.stepHz {v!r} must be a multiple of {FREQ_STEP_HZ} Hz up to "
                                     f"{TABLE_STEP_MAX_HZ}")
                r[o + 4:o + 6] = (v // FREQ_STEP_HZ).to_bytes(2, "little")
            if row["offset"] != old["offset"]:
                _check_int(f"{name}.offset", row["offset"], 0, 0xFFFF)
                r[o + 7:o + 9] = row["offset"].to_bytes(2, "little")
            if row["baseHz"] != old["baseHz"]:
                v = row["baseHz"]
                if isinstance(v, bool) or not isinstance(v, int) or v < 0 or v % FREQ_STEP_HZ or v // FREQ_STEP_HZ > 0xFFFFFF:
                    raise TrunkError(f"{name}.baseHz {v!r} must be a multiple of {FREQ_STEP_HZ} Hz")
                r[o + 9:o + 12] = (v // FREQ_STEP_HZ).to_bytes(3, "little")

    out = bytearray(image)
    for k, idx in enumerate(chain):
        for i in range(OBJECT_SIZE):
            if r[k * OBJECT_SIZE + i] != orig[k * OBJECT_SIZE + i]:
                out[_object_offset(idx) + i] = r[k * OBJECT_SIZE + i]
    return bytes(out)


# --------------------------------------------------------------- talkgroup

_G_LISTS, _G_TAG, _G_FLAGS, _G_ALERT, _G_DELAY, _G_SYSTEM, _G_ID = 1, 4, 0x15, 0x16, 0x17, 0x1A, 0x1C

# The system index of a talkgroup that belongs to no system: the scanner writes it for a talkgroup ID added from its
# front panel (a wildcard named "ID: Wildcard"). It is not an object, so no system has it.
NO_SYSTEM = 0xFFFF


def _talkgroup_bytes(image, index: int) -> bytes:
    _need(image)
    _check_index(index)
    e = table_entry(image, index)
    if _kind(e) != KIND_TALKGROUP or not _is_head(e):
        raise TrunkError(f"object {index} is not a trunking talkgroup")
    o = _object_offset(index)
    return bytes(image[o:o + OBJECT_SIZE])


def decode_talkgroup(image, index: int) -> Talkgroup:
    r = _talkgroup_bytes(image, index)
    w0 = int.from_bytes(r[_G_LISTS:_G_LISTS + 2], "little")
    w1 = r[_G_LISTS + 2]
    fa, al = r[_G_FLAGS], r[_G_ALERT]
    lists = [i + 1 for i in range(16) if w0 >> i & 1] + [17 + i for i in range(4) if w1 >> i & 1]
    return Talkgroup(
        tag=_ascii16(r, _G_TAG),
        scan_lists=lists,
        favorites=bool(w1 & 0x10),
        skywarn=bool(w1 & 0x20),
        priority=bool(fa & 0x01),
        lockout=bool(fa & 0x20),
        delay_enabled=bool(fa & 0x40),
        audio_boost=bool(fa & 0x80),
        backlight=(fa >> 3) & 3,
        object_type=(fa >> 1) & 1,
        delay_tenths=r[_G_DELAY],
        alarm=al & 7,
        led_latch=bool(al & 0x08),
        led_color=(al >> 4) & 7,
        led_flash=bool(al & 0x80),
        system_index=int.from_bytes(r[_G_SYSTEM:_G_SYSTEM + 2], "little"),
        talkgroup_id=int.from_bytes(r[_G_ID:_G_ID + 2], "little"),
        wildcard=bytes(r[_G_ID:_G_ID + 3]) == b"\xff\xff\xff",
    )


def encode_talkgroup(tg: Talkgroup, image, index: int) -> bytes:
    """Return `image` with `tg` written over talkgroup object `index`."""
    base = _talkgroup_bytes(image, index)
    before = decode_talkgroup(image, index)
    r = bytearray(base)
    label = f"talkgroup {index}"

    def bit(off, mask, on):
        r[off] = (r[off] | mask) if on else (r[off] & ~mask & 0xFF)

    if tg.tag != before.tag:
        _check_tag(f"{label} tag", tg.tag)
        r[_G_TAG:_G_TAG + 16] = tg.tag.ljust(16).encode("ascii")

    lists = list(tg.scan_lists)
    if lists != before.scan_lists or tg.favorites != before.favorites or tg.skywarn != before.skywarn:
        bad = [n for n in lists if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 20]
        if bad:
            raise TrunkError(f"{label}: scan lists out of range 1..20: {sorted(bad, key=repr)}")
        w0 = 0
        w1 = base[_G_LISTS + 2] & 0xC0
        for n in lists:
            if n <= 16:
                w0 |= 1 << (n - 1)
            else:
                w1 |= 1 << (n - 17)
        if tg.favorites:
            w1 |= 0x10
        if tg.skywarn:
            w1 |= 0x20
        r[_G_LISTS:_G_LISTS + 2] = w0.to_bytes(2, "little")
        r[_G_LISTS + 2] = w1

    for name, off, mask in (("priority", _G_FLAGS, 0x01), ("lockout", _G_FLAGS, 0x20),
                            ("delay_enabled", _G_FLAGS, 0x40), ("audio_boost", _G_FLAGS, 0x80),
                            ("led_latch", _G_ALERT, 0x08), ("led_flash", _G_ALERT, 0x80)):
        if getattr(tg, name) != getattr(before, name):
            bit(off, mask, getattr(tg, name))
    if tg.backlight != before.backlight:
        _check_int(f"{label} backlight", tg.backlight, 0, 3)
        r[_G_FLAGS] = (r[_G_FLAGS] & ~0x18 & 0xFF) | (tg.backlight << 3)
    if tg.object_type != before.object_type:
        _check_int(f"{label} object_type", tg.object_type, 0, 1)
        # bit 0x04 is not part of the type (seen set in a save after only the LED color was touched); kept
        r[_G_FLAGS] = (r[_G_FLAGS] & ~0x02 & 0xFF) | (tg.object_type << 1)
    if tg.delay_tenths != before.delay_tenths:
        _check_int(f"{label} delay_tenths", tg.delay_tenths, 0, 255)
        r[_G_DELAY] = tg.delay_tenths
    if tg.alarm != before.alarm:
        _check_int(f"{label} alarm", tg.alarm, 0, 7)
        r[_G_ALERT] = (r[_G_ALERT] & ~0x07 & 0xFF) | tg.alarm
    if tg.led_color != before.led_color:
        _check_int(f"{label} led_color", tg.led_color, 0, 7)
        r[_G_ALERT] = (r[_G_ALERT] & ~0x70 & 0xFF) | (tg.led_color << 4)
    if tg.system_index != before.system_index:
        _check_int(f"{label} system_index", tg.system_index, 0, OBJECT_COUNT - 1)
        r[_G_SYSTEM:_G_SYSTEM + 2] = tg.system_index.to_bytes(2, "little")
    if tg.wildcard != before.wildcard:
        if tg.wildcard:
            r[_G_ID:_G_ID + 3] = b"\xff\xff\xff"
        else:
            _check_int(f"{label} talkgroup_id", tg.talkgroup_id, 0, 0xFFFF)
            r[_G_ID:_G_ID + 2] = tg.talkgroup_id.to_bytes(2, "little")
            r[_G_ID + 2] = 0
    elif tg.talkgroup_id != before.talkgroup_id:
        if tg.wildcard:
            raise TrunkError(f"{label}: a wildcard has no ID to change")
        _check_int(f"{label} talkgroup_id", tg.talkgroup_id, 0, 0xFFFF)
        r[_G_ID:_G_ID + 2] = tg.talkgroup_id.to_bytes(2, "little")

    out = bytearray(image)
    out[_object_offset(index):_object_offset(index) + OBJECT_SIZE] = r
    return bytes(out)


def replace(cfg, **changes):
    return dataclasses.replace(cfg, **changes)
