# SPDX-License-Identifier: GPL-3.0-or-later
"""General Configuration codec (docs/radios/psr500/memory-map.md, "Header / general area").

`decode_general` reads the settings out of an image (or just its first 0x6FD
bytes). `encode_general` writes a `GeneralConfig` back *over a base image*:
only the bits and bytes the class owns are touched, everything else is kept,
and the 16-bit checksum at 0x6FB is recomputed if (and only if) anything
changed. decode -> encode(base) is byte-identical.

Values are validated only when they differ from what `base` already holds, so
an image containing out-of-range values still round-trips.
"""
from __future__ import annotations

import dataclasses
from dataclasses import dataclass, field
from typing import List

GENERAL_LEN = 0x6FD          # bytes 0x0000..0x06FC, including the checksum
CHECKSUM_OFF = 0x6FB
CHECKSUM_TARGET = 5

SOUND_MODES = ("On", "Stealth")
ALERTS = ("Both", "Audio", "Visual", "Off")
BACKLIGHT_MODES = ("Normal", "Key Press", "Ignore", "Always On", "Stealth")
BACKLIGHT_AREAS = ("Both", "LCD Only", "Keypad Only")
BACKLIGHT_LEVELS = ("Bright", "Dim", "Off")
DIM_LED = ("Bright", "Dim")
BATTERY_TYPES = ("NiMH", "Alkaline", "NiCad")
# The eight LED color presets of a factory image (RGB), in LED color order:
# Off, Red, Yellow, Green, Aqua, Blue, Magenta, White.
LED_PRESET_DEFAULTS = ((0, 0, 0), (255, 0, 0), (255, 255, 0), (0, 255, 0), (0, 255, 255), (0, 0, 255),
                       (255, 0, 255), (255, 255, 255))

# (field, offset, mask, inverted): a checkbox stored as one bit
_FLAGS = (
    ("digital_agc", 0x02, 0x02, False),
    ("key_repeat", 0x02, 0x04, False),
    ("super_track", 0x02, 0x20, False),
    ("key_beeps", 0x4C, 0x04, False),
    ("priority_on_when_scanning", 0x6F0, 0x01, False),
    ("priority_interrupts_talkgroup", 0x6F0, 0x02, False),
    ("ignore_tone_settings", 0x6F0, 0x04, False),
    ("temp_lockout_requires_func", 0x6F0, 0x10, False),
    ("dupe_check_checks_tone", 0x6F0, 0x20, False),
    ("show_cc_information", 0x6F0, 0x40, False),
    ("wildcard_ignores_stored_talkgroups", 0x6F0, 0x80, False),
    ("enable_hit_counts", 0x6D5, 0x02, True),       # bit clear = enabled
    ("enable_cc_dump", 0x6D5, 0x04, False),
    ("show_trunking_channel", 0x6D5, 0x20, False),
    ("enable_dsp_dump", 0x6D5, 0x40, False),
    ("enable_flex_step", 0x6D5, 0x80, False),
    ("enable_radio_id_display", 0x07, 0x20, False),
    ("use_canadian_band_plan", 0x07, 0x40, False),
    ("use_radio_id_alert_values", 0x07, 0x80, False),
)

# (field, offset, mask, shift, count): an index stored in some bits of a byte
_BITFIELDS = (
    ("sound_mode", 0x4C, 0x01, 0, 2),
    ("alerts", 0x4B, 0x03, 0, 4),
    ("backlight_area", 0x07, 0x03, 0, 3),
    ("backlight_level", 0x07, 0x0C, 2, 3),
    ("dim_led", 0x07, 0x10, 4, 2),
)

# (field, offset, min, max): a whole byte
_BYTES = (
    ("display_contrast", 0x09, 1, 31),
    ("backlight_mode", 0x06, 0, 4),
    ("backlight_timeout", 0x08, 0, 255),
    ("battery_type", 0x57, 0, 2),
    ("channels_per_check", 0x6F1, 0, 255),
    ("check_interval", 0x6F2, 0, 255),
    ("lcd_blink_on", 0x6D7, 1, 250),
    ("lcd_blink_off", 0x6D8, 1, 250),
    ("led_blink_on", 0x6D9, 1, 250),
    ("led_blink_off", 0x6DA, 1, 250),
    ("battery_charge_time", 0x6EF, 0, 99),
    ("low_battery_alert", 0x6F6, 0, 255),
    ("default_scan_list", 0x29A, 0, 22),
)

_WELCOME = 0x0A       # 4 x 16
_QUICK_TEXT = 0x70    # 10 x (16 + 00), stride 17
_LED_PRESETS = 0x11A  # 8 x RGB
_SCAN_LISTS = 0x132   # 20 x (16 name + 00 + enable), stride 18
_THRESHOLDS = 0x58    # 12 x LE16, read-only here


class GeneralError(ValueError):
    pass


@dataclass
class GeneralConfig:
    welcome: List[str] = field(default_factory=lambda: [""] * 4)
    digital_agc: bool = False
    key_repeat: bool = False
    super_track: bool = False
    key_beeps: bool = False
    display_contrast: int = 16
    priority_on_when_scanning: bool = False
    priority_interrupts_talkgroup: bool = False
    ignore_tone_settings: bool = False
    channels_per_check: int = 0
    check_interval: int = 20
    sound_mode: int = 0
    alerts: int = 0
    enable_hit_counts: bool = False
    temp_lockout_requires_func: bool = False
    show_trunking_channel: bool = False
    dupe_check_checks_tone: bool = False
    wildcard_ignores_stored_talkgroups: bool = False
    use_radio_id_alert_values: bool = False
    enable_flex_step: bool = False
    show_cc_information: bool = False
    enable_cc_dump: bool = False
    enable_dsp_dump: bool = False
    enable_radio_id_display: bool = False
    use_canadian_band_plan: bool = False
    lcd_blink_on: int = 50
    lcd_blink_off: int = 150
    led_blink_on: int = 5
    led_blink_off: int = 50
    backlight_mode: int = 0
    backlight_area: int = 0
    backlight_level: int = 0
    dim_led: int = 1
    backlight_timeout: int = 5
    battery_type: int = 1
    low_battery_alert: int = 30
    battery_charge_time: int = 99
    default_scan_list: int = 1
    scan_list_enabled: List[bool] = field(default_factory=lambda: [False] * 20)
    scan_list_names: List[str] = field(default_factory=lambda: [""] * 20)
    quick_text: List[str] = field(default_factory=lambda: [""] * 10)
    led_presets: List[List[int]] = field(default_factory=lambda: [[0, 0, 0] for _ in range(8)])
    # Read-only: fixed values, never edited. Ignored by encode.
    battery_thresholds: List[int] = field(default_factory=lambda: [0] * 12)


# --------------------------------------------------------------- checksum

def general_checksum(image) -> int:
    """The value that makes sum(image[0:0x6FB]) + checksum == 5 (mod 65536)."""
    _need(image)
    return (CHECKSUM_TARGET - sum(image[:CHECKSUM_OFF])) & 0xFFFF


def general_checksum_ok(image) -> bool:
    _need(image)
    return int.from_bytes(image[CHECKSUM_OFF:CHECKSUM_OFF + 2], "little") == general_checksum(image)


def _need(image) -> None:
    if len(image) < GENERAL_LEN:
        raise GeneralError(f"need at least {GENERAL_LEN} bytes, got {len(image)}")


# ----------------------------------------------------------------- decode

def _text(image, off: int, n: int = 16) -> str:
    s = "".join(chr(b) if b < 0x80 else "�" for b in image[off:off + n])
    return s.rstrip(" ")


def decode_general(image) -> GeneralConfig:
    _need(image)
    g = GeneralConfig()
    g.welcome = [_text(image, _WELCOME + 16 * i) for i in range(4)]
    for name, off, mask, inv in _FLAGS:
        setattr(g, name, bool(image[off] & mask) != inv)
    for name, off, mask, shift, _n in _BITFIELDS:
        setattr(g, name, (image[off] & mask) >> shift)
    for name, off, _lo, _hi in _BYTES:
        setattr(g, name, image[off])
    g.scan_list_names = [_text(image, _SCAN_LISTS + 18 * i) for i in range(20)]
    g.scan_list_enabled = [image[_SCAN_LISTS + 18 * i + 17] != 0 for i in range(20)]
    g.quick_text = [_text(image, _QUICK_TEXT + 17 * i) for i in range(10)]
    g.led_presets = [list(image[_LED_PRESETS + 3 * i:_LED_PRESETS + 3 * i + 3]) for i in range(8)]
    g.battery_thresholds = [int.from_bytes(image[_THRESHOLDS + 2 * i:_THRESHOLDS + 2 * i + 2], "little")
                            for i in range(12)]
    return g


# ----------------------------------------------------------------- encode

def _check_text(label: str, s: str) -> None:
    try:
        s.encode("ascii")
    except UnicodeEncodeError:
        raise GeneralError(f"{label} {s!r} must be ASCII") from None
    if len(s) > 16:
        raise GeneralError(f"{label} {s!r} is longer than 16 characters")
    if any(ord(c) < 0x20 or ord(c) == 0x7F for c in s):
        raise GeneralError(f"{label} {s!r} contains control characters")


def _check_len(label: str, seq, n: int) -> None:
    if len(seq) != n:
        raise GeneralError(f"{label} needs {n} entries, got {len(seq)}")


def encode_general(cfg: GeneralConfig, base: bytes) -> bytes:
    """Return `base` with `cfg` written over it (same length as `base`)."""
    _need(base)
    before = decode_general(base)
    out = bytearray(base)

    _check_len("welcome", cfg.welcome, 4)
    _check_len("scan_list_enabled", cfg.scan_list_enabled, 20)
    _check_len("scan_list_names", cfg.scan_list_names, 20)
    _check_len("quick_text", cfg.quick_text, 10)
    _check_len("led_presets", cfg.led_presets, 8)

    def text_field(label, new, old, off):
        if new != old:
            _check_text(label, new)
            out[off:off + 16] = new.ljust(16).encode("ascii")

    for i in range(4):
        text_field(f"welcome line {i + 1}", cfg.welcome[i], before.welcome[i], _WELCOME + 16 * i)
    for i in range(20):
        text_field(f"scan list {i + 1} name", cfg.scan_list_names[i], before.scan_list_names[i],
                   _SCAN_LISTS + 18 * i)
        if cfg.scan_list_enabled[i] != before.scan_list_enabled[i]:
            out[_SCAN_LISTS + 18 * i + 17] = 1 if cfg.scan_list_enabled[i] else 0
    for i in range(10):
        text_field(f"quick text {i + 1}", cfg.quick_text[i], before.quick_text[i], _QUICK_TEXT + 17 * i)
    for i in range(8):
        rgb = list(cfg.led_presets[i])
        if rgb != before.led_presets[i]:
            if len(rgb) != 3 or any(not isinstance(v, int) or not 0 <= v <= 255 for v in rgb):
                raise GeneralError(f"LED preset {i} must be three values 0..255")
            out[_LED_PRESETS + 3 * i:_LED_PRESETS + 3 * i + 3] = bytes(rgb)

    for name, off, mask, inv in _FLAGS:
        new, old = getattr(cfg, name), getattr(before, name)
        if new != old:
            on = bool(new) != inv
            out[off] = (out[off] | mask) if on else (out[off] & ~mask & 0xFF)
    for name, off, mask, shift, count in _BITFIELDS:
        new, old = getattr(cfg, name), getattr(before, name)
        if new != old:
            if not isinstance(new, int) or not 0 <= new < count:
                raise GeneralError(f"{name} {new} out of range 0..{count - 1}")
            out[off] = (out[off] & ~mask & 0xFF) | (new << shift)
    for name, off, lo, hi in _BYTES:
        new, old = getattr(cfg, name), getattr(before, name)
        if new != old:
            if not isinstance(new, int) or not lo <= new <= hi:
                raise GeneralError(f"{name} {new} out of range {lo}..{hi}")
            out[off] = new

    refresh_checksum(out, base)
    return bytes(out)


def refresh_checksum(out: bytearray, base) -> None:
    """Recompute the checksum in `out` if (and only if) the checksummed bytes
    differ from `base`. Shared by every codec that writes inside 0x0000-0x06FA."""
    if bytes(out[:CHECKSUM_OFF]) != bytes(base[:CHECKSUM_OFF]):
        repair_checksum(out)


def repair_checksum(image: bytearray) -> None:
    """Make the checksum in `image` match its settings, as they are. It cannot tell
    whether a setting is damaged."""
    image[CHECKSUM_OFF:CHECKSUM_OFF + 2] = general_checksum(image).to_bytes(2, "little")


def replace(cfg: GeneralConfig, **changes) -> GeneralConfig:
    return dataclasses.replace(cfg, **changes)
