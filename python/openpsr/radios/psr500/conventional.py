# SPDX-License-Identifier: GPL-3.0-or-later
"""Conventional object record codec (layout: docs/radios/psr500/memory-map.md).

A record is 32 bytes. `Conventional.decode` reads one; `Conventional.encode`
writes the fields back *over a base record*, so every bit and byte that is not
understood (e.g. +0x18..0x19, the terminator at +0x14, spare bits) is
preserved from the original. decode -> encode(base=raw) is byte-identical.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import FrozenSet, Optional

RECORD_SIZE = 32

MODES = ("AM", "FM", "NFM", "AUTO")
ALARMS = ("None", "Chirp", "HiLo", "Alert", "Ring", "2Chirp", "HiLoF", "DTMF")  # values 0..7 in stored order, all confirmed by diff
BACKLIGHT = ("Off", "On", "Flash")
# the delay times a channel or talkgroup is offered, in 0.1 s units: 0.5 to 25 s
DELAY_TENTHS = tuple(range(5, 251, 5))
LED_COLORS = ("Off", "Red", "Yellow", "Green", "Aqua", "Blue", "Magenta", "White")
SQUELCH_TYPES = ("None", "CTCSS", "DCS", "NAC", "Search")

# Index 0 is "Srch". 52 entries, ending 254.1, in stored-index order; the
# whole list has been validated.
CTCSS_TONES = (
    None, 67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4,
    100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3,
    146.2, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9,
    183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7,
    229.1, 233.6, 241.8, 250.3, 254.1,
)
# Index 0 is "Srch", then 112 codes in stored-index order (the list adds 006, 007, 015, 017, 021, 050,
# 141 and 214 to the usual 104). The whole list has been validated; there are
# no inverted codes, which these scanners do not support.
DCS_CODES = (
    None, "006", "007", "015", "017", "021", "023", "025", "026", "031", "032", "036", "043", "047",
    "050", "051", "053", "054", "065", "071", "072", "073", "074", "114", "115", "116", "122",
    "125", "131", "132", "134", "141", "143", "145", "152", "155", "156", "162", "165", "172",
    "174", "205", "212", "214", "223", "225", "226", "243", "244", "245", "246", "251", "252",
    "255", "261", "263", "265", "266", "271", "274", "306", "311", "315", "325", "331", "332",
    "343", "346", "351", "356", "364", "365", "371", "411", "412", "413", "423", "431", "432",
    "445", "446", "452", "454", "455", "462", "464", "465", "466", "503", "506", "516", "523",
    "526", "532", "546", "565", "606", "612", "624", "627", "631", "632", "654", "662", "664",
    "703", "712", "723", "731", "732", "734", "743", "754",
)

# Second scan-list word, bit order (word 1 bit 0..5).
_LIST2 = ("17", "18", "19", "20", "Favorites", "Skywarn")
FREQ_STEP_HZ = 625


@dataclass
class Conventional:
    tag: str = ""
    frequency_hz: int = 0
    mode: int = 3                      # index into MODES
    super_track: bool = False
    squelch_type: int = 0              # index into SQUELCH_TYPES
    squelch_value: int = 0             # CTCSS/DCS table index, or 12-bit NAC
    scan_lists: FrozenSet[int] = frozenset()   # 1..20
    favorites: bool = False
    skywarn: bool = False
    priority: bool = False
    digital_agc: bool = False
    attenuator: bool = False
    backlight: int = 0                 # index into BACKLIGHT
    lockout: bool = False
    delay_enabled: bool = False
    delay_tenths: int = 0              # 0.1 s units, UI range 5..250
    audio_boost: bool = False
    alarm: int = 0                     # index into ALARMS
    led_latch: bool = False
    led_color: int = 0                 # index into LED_COLORS
    led_flash: bool = False

    # ---------------------------------------------------------------- decode
    @classmethod
    def decode(cls, r: bytes) -> "Conventional":
        if len(r) != RECORD_SIZE:
            raise ValueError(f"record must be {RECORD_SIZE} bytes, got {len(r)}")
        # Bytes 1-2 are a little-endian mask of lists 1-16 (byte 1 = lists 1-8, byte 2 =
        # lists 9-16); byte 3 holds lists 17-20, Favorites (0x10), Skywarn (0x20).
        # Byte 0 is the object kind.
        w0 = int.from_bytes(r[1:3], "little")
        w1 = r[3]
        fa, al, mb = r[0x15], r[0x16], r[0x1D]
        lists = {i + 1 for i in range(16) if w0 >> i & 1}
        lists |= {17 + i for i in range(4) if w1 >> i & 1}
        return cls(
            tag=_decode_tag(r),
            frequency_hz=int.from_bytes(r[0x1A:0x1D], "little") * FREQ_STEP_HZ,
            mode=mb & 3,
            super_track=bool(mb & 0x80),
            squelch_type=(mb >> 4) & 7,
            squelch_value=int.from_bytes(r[0x1E:0x20], "little"),
            scan_lists=frozenset(lists),
            favorites=bool(w1 & 0x10),
            skywarn=bool(w1 & 0x20),
            priority=bool(fa & 0x01),
            digital_agc=bool(fa & 0x02),
            attenuator=bool(fa & 0x04),
            backlight=(fa >> 3) & 3,
            lockout=bool(fa & 0x20),
            delay_enabled=bool(fa & 0x40),
            delay_tenths=r[0x17],
            audio_boost=bool(fa & 0x80),
            alarm=al & 7,
            led_latch=bool(al & 0x08),
            led_color=(al >> 4) & 7,
            led_flash=bool(al & 0x80),
        )

    # ---------------------------------------------------------------- encode
    def encode(self, base: bytes) -> bytes:
        """Write this record's fields over `base` and return the new 32 bytes.

        Only the bits this class owns are touched; everything else is copied
        from `base`. Raises ValueError for values that cannot be represented.
        """
        if len(base) != RECORD_SIZE:
            raise ValueError(f"base record must be {RECORD_SIZE} bytes, got {len(base)}")
        self._validate()
        r = bytearray(base)

        # Scan lists: own bytes 1 and 2 and bits 0..5 of byte 3; byte 0 (object kind) and
        # the top two bits of byte 3 are kept as they were.
        w0 = 0
        w1 = r[3] & 0xC0
        for n in self.scan_lists:
            if n <= 16:
                w0 |= 1 << (n - 1)
            else:
                w1 |= 1 << (n - 17)
        if self.favorites:
            w1 |= 0x10
        if self.skywarn:
            w1 |= 0x20
        r[1:3] = w0.to_bytes(2, "little")
        r[3] = w1

        # Tag: only rewrite if it actually changed, so odd padding survives.
        if self.tag != _decode_tag(bytes(r)):
            try:
                tag_bytes = self.tag.ljust(16).encode("ascii")
            except UnicodeEncodeError:
                raise ValueError(f"tag {self.tag!r} must be ASCII") from None
            if any(b < 0x20 or b == 0x7F for b in tag_bytes):
                raise ValueError(f"tag {self.tag!r} contains control characters")
            if len(tag_bytes) > 16:
                raise ValueError(f"tag {self.tag!r} is longer than 16 characters")
            r[4:0x14] = tag_bytes

        # Flags A (+0x15): all 8 bits are owned.
        r[0x15] = (self.priority << 0 | self.digital_agc << 1 | self.attenuator << 2
                   | self.backlight << 3 | self.lockout << 5
                   | self.delay_enabled << 6 | self.audio_boost << 7)
        # Alert (+0x16): bit 3 latch, bits 4-6 color, bit 7 flash, bits 0-2 alarm.
        r[0x16] = (self.alarm | self.led_latch << 3 | self.led_color << 4
                   | self.led_flash << 7)
        r[0x17] = self.delay_tenths
        # +0x18..0x19 hit count, written by the scanner: untouched.
        r[0x1A:0x1D] = (self.frequency_hz // FREQ_STEP_HZ).to_bytes(3, "little")
        # Mode/squelch (+0x1D): bit 2 and bit 3 unowned, keep from base.
        keep = r[0x1D] & 0x0C
        r[0x1D] = (self.mode | keep | self.squelch_type << 4 | self.super_track << 7)
        r[0x1E:0x20] = self.squelch_value.to_bytes(2, "little")
        return bytes(r)

    def _validate(self) -> None:
        if self.frequency_hz % FREQ_STEP_HZ:
            raise ValueError(
                f"frequency {self.frequency_hz} Hz is not a multiple of {FREQ_STEP_HZ} Hz")
        if not 0 <= self.frequency_hz // FREQ_STEP_HZ < 1 << 24:
            raise ValueError("frequency out of range")
        # backlight 3 is not a known setting but is representable in the 2-bit
        # field, so allow it to survive a decode/encode round trip.
        for name, val, size in (("mode", self.mode, len(MODES)),
                                ("alarm", self.alarm, len(ALARMS)),
                                ("backlight", self.backlight, 4),
                                ("led_color", self.led_color, len(LED_COLORS)),
                                ("squelch_type", self.squelch_type, 8)):
            if not 0 <= val < size:
                raise ValueError(f"{name} {val} out of range 0..{size - 1}")
        if not 0 <= self.delay_tenths <= 0xFF:
            raise ValueError("delay out of range")
        if not 0 <= self.squelch_value <= 0xFFFF:
            raise ValueError("squelch value out of range")
        bad = [n for n in self.scan_lists if not 1 <= n <= 20]
        if bad:
            raise ValueError(f"scan lists out of range 1..20: {sorted(bad)}")

    # --------------------------------------------------------------- display
    @property
    def frequency_mhz(self) -> float:
        return self.frequency_hz / 1e6

    @property
    def delay_seconds(self) -> Optional[float]:
        return self.delay_tenths / 10 if self.delay_enabled else None


def _decode_tag(r: bytes) -> str:
    return bytes(r[4:0x14]).decode("ascii", "replace").rstrip(" ")


def describe_squelch(rec: Conventional) -> str:
    """Human text for the squelch fields, e.g. 'CTCSS 146.2', 'NAC 293'."""
    t, v = rec.squelch_type, rec.squelch_value
    if t == 0:
        return "None"
    if t == 1:
        if v == 0:
            return "CTCSS Srch"
        if v < len(CTCSS_TONES):
            return f"CTCSS {CTCSS_TONES[v]}"
        return f"CTCSS #{v}"
    if t == 2:
        if v == 0:
            return "DCS Srch"
        return f"DCS {DCS_CODES[v]}" if v < len(DCS_CODES) else f"DCS #{v}"
    if t == 3:
        return f"NAC {v:03X}"
    if t == 4:
        return "Search"
    return f"?{t}"


def describe_lists(rec: Conventional) -> str:
    names = [f"{n:02d}" for n in sorted(rec.scan_lists)]
    if rec.favorites:
        names.append("Fav")
    if rec.skywarn:
        names.append("Sky")
    return " ".join(names)
