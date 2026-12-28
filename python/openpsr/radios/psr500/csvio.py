# SPDX-License-Identifier: GPL-3.0-or-later
"""CSV export and import of conventional channels. Both implementations read and
write the same files (vectors: csvio.json).

Export writes every field the codec understands. Import is *sparse*: a blank
cell means "leave this field alone", so you can keep only the columns you want
to change. A row with an `object` number changes that channel, or deletes it when
an added `delete` column says yes; a row with a blank `object` adds a channel.
Nothing is changed unless every row is good.
"""
from __future__ import annotations

import csv
import dataclasses
from decimal import Decimal, InvalidOperation
from typing import Dict, Iterable, List, Optional, TextIO, Tuple

from ...csvtext import parse_csv
from .conventional import (ALARMS, BACKLIGHT, CTCSS_TONES, DCS_CODES, FREQ_STEP_HZ, LED_COLORS,
                           MODES, Conventional)
from .image import Image
from .objects import default_conventional

COLUMNS = ["object", "tag", "frequency_mhz", "mode", "squelch", "super_track",
           "delay_s", "priority", "digital_agc", "attenuator", "backlight",
           "lockout", "audio_boost", "alarm", "led_color", "led_latch",
           "led_flash", "scan_lists"]
DELETE_COLUMN = "delete"  # accepted on import only

_TRUE = {"yes", "y", "true", "1", "on", "x"}
_FALSE = {"no", "n", "false", "0", "off"}


class CsvError(ValueError):
    pass


# ----------------------------------------------------------------- formatting

def _yn(b: bool) -> str:
    return "yes" if b else "no"


def _freq(hz: int) -> str:
    return f"{hz // 1_000_000}.{hz % 1_000_000:06d}"


def _squelch(rec: Conventional) -> str:
    t, v = rec.squelch_type, rec.squelch_value
    if t == 0:
        return "none"
    if t == 4:
        return "search"
    if t == 1:
        if v == 0:
            return "ctcss:srch"
        return f"ctcss:{CTCSS_TONES[v]}" if v < len(CTCSS_TONES) else f"ctcss:#{v}"
    if t == 2:
        if v == 0:
            return "dcs:srch"
        return f"dcs:{DCS_CODES[v]}" if v < len(DCS_CODES) else f"dcs:#{v}"
    if t == 3:
        return f"nac:{v:03X}"
    return f"type{t}:#{v}"


def _lists(rec: Conventional) -> str:
    items = [str(n) for n in sorted(rec.scan_lists)]
    if rec.favorites:
        items.append("fav")
    if rec.skywarn:
        items.append("sky")
    return " ".join(items) if items else "-"


def record_to_row(n: int, rec: Conventional) -> Dict[str, str]:
    return {
        "object": str(n),
        "tag": rec.tag,
        "frequency_mhz": _freq(rec.frequency_hz),
        "mode": MODES[rec.mode],
        "squelch": _squelch(rec),
        "super_track": _yn(rec.super_track),
        "delay_s": f"{rec.delay_tenths / 10:g}" if rec.delay_enabled else "off",
        "priority": _yn(rec.priority),
        "digital_agc": _yn(rec.digital_agc),
        "attenuator": _yn(rec.attenuator),
        "backlight": BACKLIGHT[rec.backlight] if rec.backlight < len(BACKLIGHT) else f"#{rec.backlight}",
        "lockout": _yn(rec.lockout),
        "audio_boost": _yn(rec.audio_boost),
        "alarm": ALARMS[rec.alarm],
        "led_color": str(rec.led_color),
        "led_latch": _yn(rec.led_latch),
        "led_flash": _yn(rec.led_flash),
        "scan_lists": _lists(rec),
    }


def export_csv(image: Image, out: TextIO, only: Optional[Iterable[int]] = None) -> int:
    """Write the channels, or just those numbered in `only`, in object order."""
    wanted = None if only is None else set(only)
    w = csv.DictWriter(out, fieldnames=COLUMNS, lineterminator="\n")
    w.writeheader()
    count = 0
    for n, rec in image.conventional_objects():
        if wanted is not None and n not in wanted:
            continue
        w.writerow(record_to_row(n, rec))
        count += 1
    return count


# -------------------------------------------------------------------- parsing

def _bool(s: str) -> bool:
    v = s.strip().lower()
    if v in _TRUE:
        return True
    if v in _FALSE:
        return False
    raise CsvError(f"expected yes/no, got {s!r}")


def _choice(s: str, names: Tuple[str, ...], what: str, spare: int = 0) -> int:
    """Index of `s` in names; `#N` selects a raw index (up to len(names)+spare-1)
    so values the tool doesn't have a name for still round-trip."""
    v = s.strip().lower()
    for i, name in enumerate(names):
        if name.lower() == v:
            return i
    if v.startswith("#") and v[1:].isdigit() and int(v[1:]) < len(names) + spare:
        return int(v[1:])
    raise CsvError(f"unknown {what} {s!r} (expected one of {', '.join(names)})")


def _led_preset(s: str) -> int:
    """A channel picks one of the LED color presets by number. The colors are
    user settings, so names are not used."""
    v = s.strip()
    if v.isdigit() and int(v) < len(LED_COLORS):
        return int(v)
    raise CsvError(f"bad LED color {s!r} (a preset number, 0 to {len(LED_COLORS) - 1})")


def _parse_freq(s: str) -> int:
    try:
        hz = Decimal(s.strip()) * 1_000_000
    except InvalidOperation:
        raise CsvError(f"bad frequency {s!r}") from None
    if hz != hz.to_integral_value() or int(hz) % FREQ_STEP_HZ:
        raise CsvError(f"frequency {s!r} MHz is not a multiple of {FREQ_STEP_HZ} Hz")
    return int(hz)


def _parse_squelch(s: str) -> Tuple[int, int]:
    v = s.strip().lower()
    if v == "none":
        return 0, 0
    if v == "search":
        return 4, 0
    kind, _, arg = v.partition(":")
    if kind not in ("ctcss", "dcs", "nac") or not arg:
        raise CsvError(f"bad squelch {s!r} (none, search, ctcss:146.2, ctcss:srch, "
                       "ctcss:#24, dcs:srch, dcs:023, nac:293)")
    if kind == "nac":
        try:
            nac = int(arg, 16)
        except ValueError:
            raise CsvError(f"bad NAC {arg!r} (hex)") from None
        if not 0 <= nac <= 0xFFF:
            raise CsvError(f"NAC {arg!r} must be 12-bit (000..FFF)")
        return 3, nac
    if arg == "srch":
        return (1 if kind == "ctcss" else 2), 0
    if arg.startswith("#"):
        if not (arg[1:].isascii() and arg[1:].isdigit()):
            raise CsvError(f"bad squelch index {arg!r}")
        last = len(CTCSS_TONES if kind == "ctcss" else DCS_CODES) - 1
        if int(arg[1:]) > last:
            raise CsvError(f"squelch index {arg!r} is past the end of the {kind.upper()} list (#0 to #{last})")
        return (1 if kind == "ctcss" else 2), int(arg[1:])
    if kind == "dcs":
        if arg in DCS_CODES:
            return 2, DCS_CODES.index(arg)
        raise CsvError(f"{arg!r} is not in the DCS code list")
    try:
        tone = float(arg)
    except ValueError:
        raise CsvError(f"bad CTCSS tone {arg!r}") from None
    for i, t in enumerate(CTCSS_TONES):
        if t is not None and abs(t - tone) < 0.005:
            return 1, i
    raise CsvError(f"{tone} Hz is not in the CTCSS tone list")


def _parse_delay(s: str) -> Tuple[bool, int]:
    v = s.strip().lower()
    if v in ("off", "no"):
        return False, -1
    try:
        secs = Decimal(v)
    except InvalidOperation:
        raise CsvError(f"bad delay {s!r} (off, or 0.5..25 in 0.5 s steps)") from None
    if not Decimal("0.5") <= secs <= 25 or secs % Decimal("0.5"):
        raise CsvError(f"delay {s!r} must be 0.5..25 s in 0.5 s steps")
    return True, int(secs * 10)


def _parse_lists(s: str) -> Tuple[frozenset, bool, bool]:
    lists, fav, sky = set(), False, False
    v = s.strip().lower()
    if v in ("-", "none"):
        return frozenset(), False, False
    for tok in v.replace(",", " ").split():
        if tok in ("fav", "favorites"):
            fav = True
        elif tok in ("sky", "skywarn"):
            sky = True
        elif tok.isdigit() and 1 <= int(tok) <= 20:
            lists.add(int(tok))
        else:
            raise CsvError(f"bad scan list {tok!r} (1-20, fav, sky)")
    return frozenset(lists), fav, sky


def apply_row(rec: Conventional, row: Dict[str, str]) -> Conventional:
    """Return rec updated by the non-blank cells of row."""
    ch: dict = {}

    def cell(name: str):
        v = row.get(name)
        return None if v is None or v.strip() == "" else v

    if (v := cell("tag")) is not None:
        ch["tag"] = v.rstrip()
    if (v := cell("frequency_mhz")) is not None:
        ch["frequency_hz"] = _parse_freq(v)
    if (v := cell("mode")) is not None:
        ch["mode"] = _choice(v, MODES, "mode")
    if (v := cell("squelch")) is not None:
        ch["squelch_type"], ch["squelch_value"] = _parse_squelch(v)
    if (v := cell("delay_s")) is not None:
        enabled, tenths = _parse_delay(v)
        ch["delay_enabled"] = enabled
        if enabled:
            ch["delay_tenths"] = tenths
    if (v := cell("backlight")) is not None:
        ch["backlight"] = _choice(v, BACKLIGHT, "backlight", spare=1)
    if (v := cell("alarm")) is not None:
        ch["alarm"] = _choice(v, ALARMS, "alarm")
    if (v := cell("led_color")) is not None:
        ch["led_color"] = _led_preset(v)
    for name in ("super_track", "priority", "digital_agc", "attenuator",
                 "lockout", "audio_boost", "led_latch", "led_flash"):
        if (v := cell(name)) is not None:
            ch[name] = _bool(v)
    if (v := cell("scan_lists")) is not None:
        ch["scan_lists"], ch["favorites"], ch["skywarn"] = _parse_lists(v)
    return dataclasses.replace(rec, **ch)


@dataclasses.dataclass(frozen=True)
class ChannelImport:
    """Object numbers: rows that changed a channel, channels deleted, channels made."""
    updated: List[int]
    deleted: List[int]
    added: List[int]


def import_csv(image: Image, src: Iterable[str]) -> ChannelImport:
    """Apply a CSV to image in place. Changes and deletions come first, in file
    order, then the new channels, which take the lowest free slots.

    Everything is done on a scratch copy first: if any row is bad, CsvError lists
    every bad row and the caller's image is untouched.
    """
    table = parse_csv("".join(src))
    names = [h.strip() for h in table[0]] if table else []
    if "object" not in names:
        raise CsvError("CSV needs an 'object' column")
    unknown = [c for c in names if c != DELETE_COLUMN and c not in COLUMNS]
    if unknown:
        raise CsvError(f"unknown column(s): {', '.join(unknown)}")
    work = Image(image.tobytes())
    out = ChannelImport([], [], [])
    problems: List[str] = []
    adds: List[Tuple[int, Dict[str, str]]] = []
    seen = set()

    for line, cells in enumerate(table[1:], start=2):
        row = {name: cells[i] if i < len(cells) else "" for i, name in enumerate(names)}
        if not any(v.strip() for v in row.values()):
            continue
        obj = row["object"].strip()
        remove = False
        wanted = row.get(DELETE_COLUMN, "").strip()
        if wanted:
            try:
                remove = _bool(wanted)
            except CsvError as e:
                problems.append(f"line {line}: delete: {e}")
                continue
        if not obj:
            if remove:
                problems.append(f"line {line}: a row to delete needs its object number")
            else:
                adds.append((line, row))
            continue
        if not (obj.isascii() and obj.isdigit()):
            problems.append(f"line {line}: bad object number {obj!r}")
            continue
        n = int(obj)
        if n in seen:
            problems.append(f"line {line}: object {n} appears twice")
            continue
        seen.add(n)
        try:
            if remove:
                work.delete_conventional(n)
                out.deleted.append(n)
            else:
                work.set_conventional(n, apply_row(work.get_conventional(n), row))
                out.updated.append(n)
        except (ValueError, IndexError) as e:
            problems.append(f"line {line} (object {n}): {e}")

    for line, row in adds:
        try:
            if not row.get("frequency_mhz", "").strip():
                raise CsvError("a new channel needs frequency_mhz")
            out.added.append(work.add_conventional(apply_row(default_conventional(), row)))
        except (ValueError, IndexError) as e:
            problems.append(f"line {line} (new channel): {e}")

    if problems:
        raise CsvError("\n".join(problems))
    image.data[:] = work.data
    return out
