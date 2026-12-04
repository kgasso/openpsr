# SPDX-License-Identifier: GPL-3.0-or-later
"""Weather/Advanced Configuration codec (docs/radios/psr500/memory-map.md, "Settings").

Same contract as general.py: `decode_advanced` reads the settings out of an
image (or just its first 0x6FD bytes); `encode_advanced` writes an
`AdvancedConfig` back *over a base image*, touching only the bytes and bits it
owns. Values are validated only when they differ from what `base` already
holds, so an image with out-of-range values still round-trips. The shared
checksum is refreshed if, and only if, the checksummed region changed.

Field widths were settled by saving 255, 256 and 65537 typed into number fields: values are truncated
silently to the stored width (256 in a one-byte box stores 00).

SAME entries are plain dicts with the same camelCase keys the TypeScript codec
uses (name, location, event, enabled, lockedOut, alert).
"""
from __future__ import annotations

import dataclasses
import re
from dataclasses import dataclass, field
from typing import Dict, List

from .general import GENERAL_LEN, refresh_checksum

TUNE_MODE_TEXTS = ("Off", "RSSI", "ZeroMatic", "DSP")
SAME_ENTRIES = 10
WX_CHANNELS = 7
SIGNAL_BARS = 5
SIGNAL_BAR_MAX = 750     # the stated valid range
ZEROMATIC_MAX = 1023     # the largest ZeroMatic range value accepted

# (field, offset, min, max): one byte
_BYTES = (
    ("wx_priority_channel", 0x59F, 0, WX_CHANNELS),
    ("wx_check_interval", 0x5A0, 0, 255),
    ("tone_detect_timeout", 0x5A3, 0, 255),
    ("tone_detect_threshold", 0x5A4, 0, 255),
    ("tune_mode_text", 0x6D6, 0, len(TUNE_MODE_TEXTS) - 1),
    ("squelch_timeout_same_band", 0x6C7, 0, 255),
    ("squelch_timeout_different_band", 0x6C8, 0, 255),
    ("rf_fade_time", 0x6CB, 0, 255),
    ("squelch_delay_scan", 0x6CC, 0, 255),
    ("squelch_delay_search2", 0x6CD, 0, 255),
    ("squelch_delay_search1", 0x6CE, 0, 255),
    ("unmute_delay_am", 0x6CF, 0, 255),
    ("unmute_delay_fm", 0x6D0, 0, 255),
    ("max_lockouts_per_range", 0x6D1, 0, 255),
    ("resume_delay", 0x6D4, 0, 255),
    ("digital_detect_time", 0x6E5, 0, 255),
    ("noise_threshold", 0x6F5, 0, 255),
    ("motorola_end_tone_threshold", 0x6E8, 0, 255),
    ("edacs_end_tone_threshold", 0x6E9, 0, 255),
    ("edacs_gcg_unmute_delay", 0x6EA, 0, 255),
    ("edacs_end_tone_holdoff", 0x6EB, 0, 255),
    ("p25_cc_hd2_timeout", 0x6EC, 0, 255),
    ("p25_vc_sq_timeout", 0x6ED, 0, 255),
    ("p25_vc_vf_timeout", 0x6EE, 0, 255),
    # the one range-checked field: 256 is refused, so 0x059A is not its high byte
    ("zeromatic_check_delay", 0x599, 0, 255),
)

# (field, offset, min, max): little-endian 16-bit
_WORDS = (
    ("hd5_fade_delay", 0x6DB, 0, 0xFFFF),
    ("hd2_mute_time", 0x6DD, 0, 0xFFFF),
    ("hd5_search_delay", 0x6E1, 0, 0xFFFF),
    ("motorola_end_tone_pattern", 0x6F9, 0, 0xFFFF),
    ("alarm_length", 0x5A1, 0, 0xFFFF),
    ("alarm_listen", 0x6F7, 0, 0xFFFF),
    ("max_search_tunes_per_scan_cycle", 0x6C9, 0, 0xFFFF),
    ("hd2_qualify_analog", 0x6DF, 0, 0xFFFF),
    ("hd5_query_interval", 0x6E3, 0, 0xFFFF),
    ("motorola_delay_time", 0x6E6, 0, 0xFFFF),
    ("hd2_qualify_digital", 0x6F3, 0, 0xFFFF),
)

# (field, offset, count, min, max): consecutive LE16 values
_WORD_ARRAYS = (
    ("signal_bars", 0x4D, SIGNAL_BARS, 0, SIGNAL_BAR_MAX),
    ("zeromatic_five_k_ranges", 0x589, 4, 0, ZEROMATIC_MAX),
    ("zeromatic_other_ranges", 0x591, 4, 0, ZEROMATIC_MAX),
)

_WX_ATTEN = 0x59E      # bit0 = channel 1 ... bit6 = channel 7; bit7 is left alone
_LED_RSSI = (0x6F0, 0x08)

_SAME_BASE = 0x5A5
_SAME_STRIDE = 29
_S_NAME, _S_LOCATION, _S_EVENT, _S_FLAGS = 0, 0x11, 0x18, 0x1C
_F_LOCKED, _F_ALERT_SHIFT, _F_ALERT_MASK, _F_ENABLED = 0x01, 1, 0x0E, 0x10

_LOCATION_RE = re.compile(r"[0-9*]{6}")
_EVENT_RE = re.compile(r"[A-Z0-9*]{3}")


class AdvancedError(ValueError):
    pass


def _default_same() -> List[Dict]:
    return [dict(name=f"SAME {i + 1:02d}", location="******", event="***",
                 enabled=(i == 0), lockedOut=False, alert=1) for i in range(SAME_ENTRIES)]


@dataclass
class AdvancedConfig:
    wx_attenuation: List[bool] = field(default_factory=lambda: [False] * WX_CHANNELS)
    wx_priority_channel: int = 0
    wx_check_interval: int = 60          # 0.1 s units
    alarm_length: int = 0
    alarm_listen: int = 90
    tone_detect_threshold: int = 20      # 0.01 s units
    tone_detect_timeout: int = 5

    motorola_delay_time: int = 150
    motorola_end_tone_threshold: int = 80
    motorola_end_tone_pattern: int = 0x2B2B
    p25_cc_hd2_timeout: int = 30
    p25_vc_sq_timeout: int = 50
    p25_vc_vf_timeout: int = 100
    hd2_qualify_analog: int = 75
    hd2_qualify_digital: int = 100
    hd2_mute_time: int = 500
    signal_bars: List[int] = field(default_factory=lambda: [190, 230, 260, 290, 320])
    tune_mode_text: int = 0
    led_shows_rssi: bool = False
    edacs_gcg_unmute_delay: int = 18
    edacs_end_tone_threshold: int = 10
    edacs_end_tone_holdoff: int = 35
    hd5_fade_delay: int = 2000
    hd5_search_delay: int = 500
    hd5_query_interval: int = 100

    squelch_timeout_same_band: int = 10
    squelch_timeout_different_band: int = 15
    rf_fade_time: int = 10
    digital_detect_time: int = 60
    noise_threshold: int = 20

    squelch_delay_scan: int = 5
    squelch_delay_search1: int = 10
    squelch_delay_search2: int = 5
    unmute_delay_am: int = 150
    unmute_delay_fm: int = 50
    resume_delay: int = 20
    max_lockouts_per_range: int = 5
    max_search_tunes_per_scan_cycle: int = 20

    zeromatic_five_k_ranges: List[int] = field(default_factory=lambda: [252, 527, 210, 594])
    zeromatic_other_ranges: List[int] = field(default_factory=lambda: [210, 558, 174, 633])
    zeromatic_check_delay: int = 5

    same_entries: List[Dict] = field(default_factory=_default_same)


def _need(image) -> None:
    if len(image) < GENERAL_LEN:
        raise AdvancedError(f"need at least {GENERAL_LEN} bytes, got {len(image)}")


def _u16(b, o: int) -> int:
    return b[o] | (b[o + 1] << 8)


def _ascii(image, off: int, n: int, stop_at_nul: bool) -> str:
    s = ""
    for c in image[off:off + n]:
        if stop_at_nul and c == 0:
            break
        s += chr(c) if c < 0x80 else "�"
    return s


# ----------------------------------------------------------------- decode

def decode_advanced(image) -> AdvancedConfig:
    _need(image)
    a = AdvancedConfig()
    a.wx_attenuation = [bool(image[_WX_ATTEN] & (1 << i)) for i in range(WX_CHANNELS)]
    for name, off, _lo, _hi in _BYTES:
        setattr(a, name, image[off])
    for name, off, _lo, _hi in _WORDS:
        setattr(a, name, _u16(image, off))
    for name, off, count, _lo, _hi in _WORD_ARRAYS:
        setattr(a, name, [_u16(image, off + 2 * i) for i in range(count)])
    a.led_shows_rssi = bool(image[_LED_RSSI[0]] & _LED_RSSI[1])
    entries = []
    for i in range(SAME_ENTRIES):
        o = _SAME_BASE + _SAME_STRIDE * i
        f = image[o + _S_FLAGS]
        entries.append(dict(
            name=_ascii(image, o + _S_NAME, 16, True).rstrip(" "),
            location=_ascii(image, o + _S_LOCATION, 6, False),
            event=_ascii(image, o + _S_EVENT, 3, False),
            enabled=bool(f & _F_ENABLED),
            lockedOut=bool(f & _F_LOCKED),
            alert=(f & _F_ALERT_MASK) >> _F_ALERT_SHIFT))
    a.same_entries = entries
    return a


# ----------------------------------------------------------------- encode

def _check_len(label: str, seq, n: int) -> None:
    if len(seq) != n:
        raise AdvancedError(f"{label} needs {n} entries, got {len(seq)}")


def _check_int(label: str, v, lo: int, hi: int) -> None:
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise AdvancedError(f"{label} {v!r} out of range {lo}..{hi}")


def _check_name(label: str, s: str) -> None:
    try:
        s.encode("ascii")
    except UnicodeEncodeError:
        raise AdvancedError(f"{label} {s!r} must be ASCII") from None
    if len(s) > 16:
        raise AdvancedError(f"{label} {s!r} is longer than 16 characters")
    if any(ord(c) < 0x20 or ord(c) == 0x7F for c in s):
        raise AdvancedError(f"{label} {s!r} contains control characters")


def encode_advanced(cfg: AdvancedConfig, base: bytes) -> bytes:
    """Return `base` with `cfg` written over it (same length as `base`)."""
    _need(base)
    before = decode_advanced(base)
    out = bytearray(base)

    _check_len("wx_attenuation", cfg.wx_attenuation, WX_CHANNELS)
    _check_len("same_entries", cfg.same_entries, SAME_ENTRIES)
    for name, _off, count, _lo, _hi in _WORD_ARRAYS:
        _check_len(name, getattr(cfg, name), count)

    for i in range(WX_CHANNELS):
        if cfg.wx_attenuation[i] != before.wx_attenuation[i]:
            bit = 1 << i
            out[_WX_ATTEN] = (out[_WX_ATTEN] | bit) if cfg.wx_attenuation[i] else (out[_WX_ATTEN] & ~bit & 0xFF)

    for name, off, lo, hi in _BYTES:
        new = getattr(cfg, name)
        if new != getattr(before, name):
            _check_int(name, new, lo, hi)
            out[off] = new
    for name, off, lo, hi in _WORDS:
        new = getattr(cfg, name)
        if new != getattr(before, name):
            _check_int(name, new, lo, hi)
            out[off:off + 2] = new.to_bytes(2, "little")
    for name, off, count, lo, hi in _WORD_ARRAYS:
        new, old = getattr(cfg, name), getattr(before, name)
        for i in range(count):
            if new[i] != old[i]:
                _check_int(f"{name}[{i}]", new[i], lo, hi)
                out[off + 2 * i:off + 2 * i + 2] = new[i].to_bytes(2, "little")
    if cfg.led_shows_rssi != before.led_shows_rssi:
        off, mask = _LED_RSSI
        out[off] = (out[off] | mask) if cfg.led_shows_rssi else (out[off] & ~mask & 0xFF)

    for i in range(SAME_ENTRIES):
        now, old = cfg.same_entries[i], before.same_entries[i]
        o = _SAME_BASE + _SAME_STRIDE * i
        label = f"SAME entry {i + 1}"
        if now["name"] != old["name"]:
            _check_name(f"{label} name", now["name"])
            # text, a NUL if it is shorter than the field, then spaces (the observed padding)
            raw = now["name"].encode("ascii")
            field_bytes = raw + (b"\x00" + b" " * (15 - len(raw)) if len(raw) < 16 else b"")
            out[o + _S_NAME:o + _S_NAME + 16] = field_bytes
        if now["location"] != old["location"]:
            if not isinstance(now["location"], str) or not _LOCATION_RE.fullmatch(now["location"]):
                raise AdvancedError(f"{label} location {now['location']!r} must be 6 digits or *")
            out[o + _S_LOCATION:o + _S_LOCATION + 6] = now["location"].encode("ascii")
        if now["event"] != old["event"]:
            if not isinstance(now["event"], str) or not _EVENT_RE.fullmatch(now["event"]):
                raise AdvancedError(f"{label} event {now['event']!r} must be 3 characters A-Z, 0-9 or *")
            out[o + _S_EVENT:o + _S_EVENT + 3] = now["event"].encode("ascii")
        if now["enabled"] != old["enabled"]:
            out[o + _S_FLAGS] = (out[o + _S_FLAGS] | _F_ENABLED) if now["enabled"] else (out[o + _S_FLAGS] & ~_F_ENABLED & 0xFF)
        if now["lockedOut"] != old["lockedOut"]:
            out[o + _S_FLAGS] = (out[o + _S_FLAGS] | _F_LOCKED) if now["lockedOut"] else (out[o + _S_FLAGS] & ~_F_LOCKED & 0xFF)
        if now["alert"] != old["alert"]:
            _check_int(f"{label} alert", now["alert"], 0, _F_ALERT_MASK >> _F_ALERT_SHIFT)
            out[o + _S_FLAGS] = (out[o + _S_FLAGS] & ~_F_ALERT_MASK & 0xFF) | (now["alert"] << _F_ALERT_SHIFT)

    refresh_checksum(out, base)
    return bytes(out)


def replace(cfg: AdvancedConfig, **changes) -> AdvancedConfig:
    return dataclasses.replace(cfg, **changes)
