# SPDX-License-Identifier: GPL-3.0-or-later
"""Search and sweeper objects (docs/radios/psr500/memory-map.md, "Search and sweeper objects").

Same contract as core/src/radios/psr500/search.ts. Each object is a chain of two 32-byte objects read as one
64-byte stream R. Table entries are ``kind << 12 | head bit | next link`` (kind 3 = search, 4 =
sweeper). Fields are written over the original bytes and only when they changed, so everything not
understood (hit count, the sweeper's constants, spare bits) survives a decode/encode round trip.

Group and channel lists are sorted lists of enabled bit indices (``enabled``, ``all_bands``,
``public_safety``), like the TypeScript side.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List

from .trunking import (FREQ_STEP_HZ, IMAGE_SIZE, OBJECT_COUNT, OBJECT_SIZE, POOL_OFFSET,
                       set_table_entry, table_entry)

KIND_SEARCH, KIND_SWEEPER = 3, 4
SEARCH_CHAIN = 2
SEARCH_STREAM = SEARCH_CHAIN * OBJECT_SIZE

_HEAD_BIT = 0x0800
_LINK_MASK = 0x07FF
_LINK_END = 0x07FF

SEARCH_MODES = ("AM", "FM", "AUTO")
SERVICE_TYPES = ("Public Safety", "Aircraft", "Amateur Radio", "Citizen's Band", "Marine Radio",
                 "FRS/GMRS/MURS", "Railroad")
SWEEPER_TYPES = ("All Bands", "Public Safety")

_PUBLIC_SAFETY = ("33.4-46.5 MHz", "151-170 MHz", "453-467 MHz", "764-806 MHz", "851-869 MHz")
_MARINE = ([1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, "20a", 21, 22, 23, 24, "24a",
            25, "25a", 26, "26a", 27, "27a", 28, "28a"]
           + [63, 64, "64a", 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 77, 78, 79, 80, 81, 82, 83, 84,
              "84a", 85, "85a", 86, "86a", 87, "87a", 88])
SERVICE_GROUPS = (
    _PUBLIC_SAFETY,
    ("108-118 MHz", "118-137 MHz", "138-150 MHz", "225-400 MHz"),
    ("28-29.7 MHz", "50-54 MHz", "144-148 MHz", "222-225 MHz", "420-450 MHz", "902-928 MHz", "1240-1300 MHz"),
    tuple(f"Ch {i + 1}" for i in range(40)),
    tuple(f"Ch {c}" for c in _MARINE),
    tuple(f"Ch {i + 1}" for i in range(34)),
    (),
)
SWEEPER_ALL_BANDS_GROUPS = ("25-54 MHz", "108-137 MHz", "137-174 MHz", "216-300 MHz", "300-406 MHz",
                            "406-470 MHz", "470-512 MHz", "764-806 MHz", "806-869 MHz", "896-1300 MHz")
SWEEPER_PUBLIC_SAFETY_GROUPS = _PUBLIC_SAFETY


class SearchError(ValueError):
    pass


@dataclass
class SearchCommon:
    tag: str
    scan_lists: List[int]
    favorites: bool
    skywarn: bool
    priority: bool
    zeromatic: bool
    attenuator: bool
    backlight: int
    lockout: bool
    delay_enabled: bool
    delay_tenths: int
    scan_down: bool
    alarm: int
    led_latch: bool
    led_color: int
    led_flash: bool


@dataclass
class LimitSearch(SearchCommon):
    low_hz: int
    high_hz: int
    mode: int
    type: str = "limit"


@dataclass
class ServiceSearch(SearchCommon):
    service_type: int
    mode: int
    enabled: List[int]
    type: str = "service"


@dataclass
class Sweeper(SearchCommon):
    sweeper_type: int
    all_bands: List[int]
    public_safety: List[int]
    special: bool


# -------------------------------------------------------------------- layout

_R_LISTS = 1
_R_TAG = 4
_R_FLAGS = 0x15
_R_ALERT = 0x16
_R_DELAY = 0x17
_R_TYPE = 0x1A
_R_LOW = 0x1B
_R_HIGH = 0x1E
_R_LOW_COPY = 0x21
_R_SERVICE_TYPE = 0x24
_R_SERVICE_MASK = 0x25      # 8 bytes
_R_MODE = 0x2D
_R_SW_ALL = 0x1B            # LE16
_R_SW_PS = 0x1D
_R_SW_SPECIAL = 0x1F
_ALL_BANDS_BITS = 10
_PUBLIC_SAFETY_BITS = 5


def _offset(index: int) -> int:
    return POOL_OFFSET + OBJECT_SIZE * index


def _need(image) -> None:
    if len(image) != IMAGE_SIZE:
        raise SearchError(f"need a {IMAGE_SIZE}-byte image, got {len(image)}")


def _check_int(label: str, v, lo: int, hi_exclusive: int) -> None:
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v < hi_exclusive:
        raise SearchError(f"{label} {v!r} out of range {lo}..{hi_exclusive - 1}")


def _check_tag(label: str, s) -> None:
    if not isinstance(s, str):
        raise SearchError(f"{label} must be text")
    if len(s) > 16:
        raise SearchError(f"{label} {s!r} is longer than 16 characters")
    for ch in s:
        c = ord(ch)
        if c >= 0x80:
            raise SearchError(f"{label} {s!r} must be ASCII")
        if c < 0x20 or c == 0x7F:
            raise SearchError(f"{label} {s!r} contains control characters")


def _tag(r) -> str:
    return "".join(chr(c) if c < 0x80 else "�" for c in r[_R_TAG:_R_TAG + 16]).rstrip(" ")


def _bits(value: int, count: int) -> List[int]:
    return [i for i in range(count) if value >> i & 1]


def _freq24(r, off: int) -> int:
    return int.from_bytes(r[off:off + 3], "little") * FREQ_STEP_HZ


def _put_freq24(r: bytearray, off: int, hz, label: str) -> None:
    if isinstance(hz, bool) or not isinstance(hz, int) or hz % FREQ_STEP_HZ:
        raise SearchError(f"{label} {hz!r} Hz is not a multiple of {FREQ_STEP_HZ} Hz")
    steps = hz // FREQ_STEP_HZ
    if not 0 <= steps < 1 << 24:
        raise SearchError(f"{label} out of range")
    r[off:off + 3] = steps.to_bytes(3, "little")


def _decode_common(r) -> dict:
    w0 = int.from_bytes(r[_R_LISTS:_R_LISTS + 2], "little")
    w1 = r[_R_LISTS + 2]
    fa, al = r[_R_FLAGS], r[_R_ALERT]
    return dict(
        tag=_tag(r),
        scan_lists=[i + 1 for i in _bits(w0, 16)] + [17 + i for i in _bits(w1, 4)],
        favorites=bool(w1 & 0x10),
        skywarn=bool(w1 & 0x20),
        priority=bool(fa & 0x01),
        zeromatic=bool(fa & 0x02),
        attenuator=bool(fa & 0x04),
        backlight=(fa >> 3) & 3,
        lockout=bool(fa & 0x20),
        delay_enabled=bool(fa & 0x40),
        delay_tenths=r[_R_DELAY],
        scan_down=bool(fa & 0x80),
        alarm=al & 7,
        led_latch=bool(al & 0x08),
        led_color=(al >> 4) & 7,
        led_flash=bool(al & 0x80),
    )


def _encode_common(now, before, r: bytearray, label: str) -> None:
    def bit(off, mask, on):
        r[off] = (r[off] | mask) if on else (r[off] & ~mask & 0xFF)

    if now.tag != before.tag:
        _check_tag(f"{label} tag", now.tag)
        r[_R_TAG:_R_TAG + 16] = now.tag.ljust(16).encode("ascii")
    lists = list(now.scan_lists)
    if lists != before.scan_lists or now.favorites != before.favorites or now.skywarn != before.skywarn:
        bad = [n for n in lists if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 20]
        if bad:
            raise SearchError(f"{label}: scan lists out of range 1..20: {sorted(bad, key=repr)}")
        w0 = 0
        w1 = r[_R_LISTS + 2] & 0xC0
        for n in lists:
            if n <= 16:
                w0 |= 1 << (n - 1)
            else:
                w1 |= 1 << (n - 17)
        if now.favorites:
            w1 |= 0x10
        if now.skywarn:
            w1 |= 0x20
        r[_R_LISTS:_R_LISTS + 2] = w0.to_bytes(2, "little")
        r[_R_LISTS + 2] = w1
    for name, off, mask in (("priority", _R_FLAGS, 0x01), ("zeromatic", _R_FLAGS, 0x02),
                            ("attenuator", _R_FLAGS, 0x04), ("lockout", _R_FLAGS, 0x20),
                            ("delay_enabled", _R_FLAGS, 0x40), ("scan_down", _R_FLAGS, 0x80),
                            ("led_latch", _R_ALERT, 0x08), ("led_flash", _R_ALERT, 0x80)):
        if getattr(now, name) != getattr(before, name):
            bit(off, mask, bool(getattr(now, name)))
    if now.backlight != before.backlight:
        _check_int(f"{label} backlight", now.backlight, 0, 3)
        r[_R_FLAGS] = (r[_R_FLAGS] & ~0x18 & 0xFF) | (now.backlight << 3)
    if now.delay_tenths != before.delay_tenths:
        _check_int(f"{label} delay_tenths", now.delay_tenths, 0, 256)
        r[_R_DELAY] = now.delay_tenths
    if now.alarm != before.alarm:
        _check_int(f"{label} alarm", now.alarm, 0, 8)
        r[_R_ALERT] = (r[_R_ALERT] & ~0x07 & 0xFF) | now.alarm
    if now.led_color != before.led_color:
        _check_int(f"{label} led_color", now.led_color, 0, 8)
        r[_R_ALERT] = (r[_R_ALERT] & ~0x70 & 0xFF) | (now.led_color << 4)


def _check_stream(r) -> None:
    if len(r) != SEARCH_STREAM:
        raise SearchError(f"a search object is {SEARCH_STREAM} bytes, got {len(r)}")


# ------------------------------------------------------------ stream codecs

def decode_search_stream(r):
    """Decode a search object's 64 logical bytes."""
    _check_stream(r)
    if r[0] != KIND_SEARCH:
        raise SearchError(f"not a search object (kind byte {r[0]})")
    common = _decode_common(r)
    if r[_R_TYPE] == 0:
        return LimitSearch(**common, low_hz=_freq24(r, _R_LOW), high_hz=_freq24(r, _R_HIGH), mode=r[_R_MODE])
    if r[_R_TYPE] == 1:
        mask = [8 * k + i for k in range(8) for i in _bits(r[_R_SERVICE_MASK + k], 8)]
        return ServiceSearch(**common, service_type=r[_R_SERVICE_TYPE], mode=r[_R_MODE], enabled=mask)
    raise SearchError(f"unknown search type {r[_R_TYPE]}")


def encode_search_stream(obj, base, label: str = "search") -> bytes:
    """Return the 64 bytes with `obj` written over `base`."""
    _check_stream(base)
    before = decode_search_stream(base)
    if obj.type != before.type:
        raise SearchError(f"{label}: a {before.type} search cannot become a {obj.type} search")
    r = bytearray(base)
    _encode_common(obj, before, r, label)
    if obj.mode != base[_R_MODE]:
        _check_int(f"{label} mode", obj.mode, 0, len(SEARCH_MODES))
        r[_R_MODE] = obj.mode
    if obj.type == "limit":
        if obj.low_hz != before.low_hz:
            _put_freq24(r, _R_LOW, obj.low_hz, f"{label} low frequency")
            r[_R_LOW_COPY:_R_LOW_COPY + 3] = r[_R_LOW:_R_LOW + 3]
        if obj.high_hz != before.high_hz:
            _put_freq24(r, _R_HIGH, obj.high_hz, f"{label} high frequency")
    else:
        type_changed = obj.service_type != before.service_type
        if type_changed:
            _check_int(f"{label} service type", obj.service_type, 0, len(SERVICE_TYPES))
            r[_R_SERVICE_TYPE] = obj.service_type
        mask = list(obj.enabled)
        if mask != before.enabled:
            bad = [n for n in mask if isinstance(n, bool) or not isinstance(n, int) or not 0 <= n <= 63]
            if bad:
                raise SearchError(f"{label}: enabled bits out of range 0..63: {sorted(bad, key=repr)}")
            r[_R_SERVICE_MASK:_R_SERVICE_MASK + 8] = bytes(8)
            for n in mask:
                r[_R_SERVICE_MASK + (n >> 3)] |= 1 << (n & 7)
        elif type_changed:
            # Changing the service type re-enables every group.
            r[_R_SERVICE_MASK:_R_SERVICE_MASK + 8] = b"\xff" * 8
    return bytes(r)


def decode_sweeper_stream(r) -> Sweeper:
    _check_stream(r)
    if r[0] != KIND_SWEEPER:
        raise SearchError(f"not a sweeper (kind byte {r[0]})")
    return Sweeper(
        **_decode_common(r),
        sweeper_type=r[_R_TYPE],
        all_bands=_bits(int.from_bytes(r[_R_SW_ALL:_R_SW_ALL + 2], "little"), _ALL_BANDS_BITS),
        public_safety=_bits(r[_R_SW_PS], _PUBLIC_SAFETY_BITS),
        special=bool(r[_R_SW_SPECIAL] & 1),
    )


def encode_sweeper_stream(sw: Sweeper, base, label: str = "sweeper") -> bytes:
    _check_stream(base)
    before = decode_sweeper_stream(base)
    r = bytearray(base)
    _encode_common(sw, before, r, label)
    if sw.sweeper_type != before.sweeper_type:
        _check_int(f"{label} type", sw.sweeper_type, 0, len(SWEEPER_TYPES))
        r[_R_TYPE] = sw.sweeper_type

    def groups(name, now, old, count, off, wide):
        now = list(now)
        if now == old:
            return
        bad = [n for n in now if isinstance(n, bool) or not isinstance(n, int) or not 0 <= n < count]
        if bad:
            raise SearchError(f"{label} {name} groups out of range 0..{count - 1}: {sorted(bad, key=repr)}")
        mask = 0
        for n in now:
            mask |= 1 << n
        cur = r[off] | (r[off + 1] << 8 if wide else 0)
        v = (cur & ~((1 << count) - 1)) | mask
        r[off] = v & 0xFF
        if wide:
            r[off + 1] = v >> 8

    groups("All Bands", sw.all_bands, before.all_bands, _ALL_BANDS_BITS, _R_SW_ALL, True)
    groups("Public Safety", sw.public_safety, before.public_safety, _PUBLIC_SAFETY_BITS, _R_SW_PS, False)
    if sw.special != before.special:
        r[_R_SW_SPECIAL] = (r[_R_SW_SPECIAL] & ~1 & 0xFF) | (1 if sw.special else 0)
    return bytes(r)


# ------------------------------------------------------------------- defaults

def _new_stream(kind: int, tag: str) -> bytearray:
    r = bytearray(SEARCH_STREAM)
    r[0] = kind
    r[_R_LISTS] = 0x01
    r[_R_TAG:_R_TAG + 16] = tag.ljust(16).encode("ascii")
    r[_R_FLAGS] = 0x42      # delay on, Zeromatic on
    r[_R_DELAY] = 0x14      # 2.0 s
    return r


def default_limit_search_stream() -> bytes:
    """A new limit search, as observed (low 25.0, high 1300.0 MHz, AUTO)."""
    r = _new_stream(KIND_SEARCH, "Limit Search")
    _put_freq24(r, _R_LOW, 25_000_000, "low")
    _put_freq24(r, _R_HIGH, 1_300_000_000, "high")
    r[_R_LOW_COPY:_R_LOW_COPY + 3] = r[_R_LOW:_R_LOW + 3]
    r[0x24] = r[0x26] = r[0x28] = 0x20
    r[_R_MODE] = 2
    return bytes(r)


def default_service_search_stream() -> bytes:
    """A new service search, as observed (Public Safety, every group on, AUTO)."""
    r = _new_stream(KIND_SEARCH, "Service Search")
    r[_R_TYPE] = 1
    r[_R_SERVICE_MASK:_R_SERVICE_MASK + 8] = b"\xff" * 8
    r[_R_MODE] = 2
    return bytes(r)


def default_sweeper_stream() -> bytes:
    """A new sweeper, as observed (All Bands, every group on)."""
    r = _new_stream(KIND_SWEEPER, "Spectrum Sweeper")
    r[_R_SW_ALL], r[_R_SW_ALL + 1] = 0xFF, 0x03
    r[_R_SW_PS] = 0x1F
    r[0x1E] = 0x02
    r[0x20], r[0x22], r[0x24] = 0x6F, 0x64, 0x65
    return bytes(r)


def default_limit_search() -> LimitSearch:
    return decode_search_stream(default_limit_search_stream())


def default_service_search() -> ServiceSearch:
    return decode_search_stream(default_service_search_stream())


def default_sweeper() -> Sweeper:
    return decode_sweeper_stream(default_sweeper_stream())


# --------------------------------------------------------------- on an image

def _heads(image, kind: int) -> List[int]:
    _need(image)
    return [i for i in range(OBJECT_COUNT)
            if table_entry(image, i) >> 12 == kind and table_entry(image, i) & _HEAD_BIT]


def list_search_objects(image) -> List[int]:
    return _heads(image, KIND_SEARCH)


def list_sweepers(image) -> List[int]:
    return _heads(image, KIND_SWEEPER)


def search_chain(image, head: int, kind: int) -> List[int]:
    """The object indices of a search object or sweeper, head first, following the table links."""
    _need(image)
    if isinstance(head, bool) or not isinstance(head, int) or not 0 <= head < OBJECT_COUNT:
        raise SearchError(f"object index {head!r} out of range 0..{OBJECT_COUNT - 1}")
    first = table_entry(image, head)
    what = "sweeper" if kind == KIND_SWEEPER else "search object"
    if first >> 12 != kind or not first & _HEAD_BIT:
        raise SearchError(f"object {head} is not the head of a {what}")
    chain = [head]
    link = first & _LINK_MASK
    while link != _LINK_END:
        if link >= OBJECT_COUNT or link in chain:
            raise SearchError(f"{what} {head}: bad link to object {link}")
        e = table_entry(image, link)
        if e >> 12 != kind or e & _HEAD_BIT:
            raise SearchError(f"{what} {head}: object {link} is not its continuation")
        chain.append(link)
        if len(chain) > SEARCH_CHAIN:
            break
        link = e & _LINK_MASK
    if len(chain) != SEARCH_CHAIN:
        raise SearchError(f"{what} {head}: expected {SEARCH_CHAIN} objects, "
                          f"found {'more' if len(chain) > SEARCH_CHAIN else len(chain)}")
    return chain


def read_search_stream(image, chain) -> bytes:
    return b"".join(bytes(image[_offset(i):_offset(i) + OBJECT_SIZE]) for i in chain)


def search_entries(kind: int, chain) -> List[int]:
    return [(kind << 12) | (_HEAD_BIT if k == 0 else 0) | (chain[k + 1] if k + 1 < len(chain) else _LINK_END)
            for k in range(len(chain))]


def write_search_chain(image: bytearray, kind: int, chain, stream) -> None:
    for k, (idx, entry) in enumerate(zip(chain, search_entries(kind, chain))):
        set_table_entry(image, idx, entry)
        image[_offset(idx):_offset(idx) + OBJECT_SIZE] = stream[k * OBJECT_SIZE:(k + 1) * OBJECT_SIZE]


def decode_search_object(image, head: int):
    return decode_search_stream(read_search_stream(image, search_chain(image, head, KIND_SEARCH)))


def decode_sweeper(image, head: int) -> Sweeper:
    return decode_sweeper_stream(read_search_stream(image, search_chain(image, head, KIND_SWEEPER)))


def _write_changed(image, chain, before, after) -> bytes:
    out = bytearray(image)
    for k, idx in enumerate(chain):
        for i in range(OBJECT_SIZE):
            v = after[k * OBJECT_SIZE + i]
            if v != before[k * OBJECT_SIZE + i]:
                out[_offset(idx) + i] = v
    return bytes(out)


def encode_search_object(obj, image, head: int) -> bytes:
    chain = search_chain(image, head, KIND_SEARCH)
    before = read_search_stream(image, chain)
    return _write_changed(image, chain, before, encode_search_stream(obj, before, f"search {head}"))


def encode_sweeper(sw: Sweeper, image, head: int) -> bytes:
    chain = search_chain(image, head, KIND_SWEEPER)
    before = read_search_stream(image, chain)
    return _write_changed(image, chain, before, encode_sweeper_stream(sw, before, f"sweeper {head}"))
