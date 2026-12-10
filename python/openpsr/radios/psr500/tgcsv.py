# SPDX-License-Identifier: GPL-3.0-or-later
"""Talkgroup CSV: export, and import with columns matched by header name. Both
implementations read and write the same files (vectors: tgcsv.json). The web app
also lets the user change which column is which field.

The header names match existing talkgroup exports where those are correct; their
Priority and Lock-Out columns repeat the delay time, so these use Yes/No. IDs are
written in decimal; on import an EDACS `AA-FFS` or LTR `A-HH-UUU` ID is also read.
The export starts with each talkgroup's object number. Import is in csvimport.py;
the functions here read the talkgroup fields.
"""
from __future__ import annotations

import dataclasses
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence

from ...csvtext import format_delimited, parse_csv
from .conventional import ALARMS, BACKLIGHT, DELAY_TENTHS, LED_COLORS
from .image import Image
from .trunking import TG_OBJECT_PRIVATE, TG_OBJECT_TALKGROUP, Talkgroup

# (field, header, normalized header spellings that mean it)
FIELDS = (
    ("id", "Talkgroup/Radio ID", ("talkgroupradioid", "talkgroup", "talkgroupid", "tgid", "tg", "radioid", "id", "decimal")),
    ("type", "Object Type", ("objecttype", "type", "calltype")),
    ("tag", "Alpha Tag", ("alphatag", "name", "label")),
    ("delayOn", "Delay", ("delay", "delayenabled")),
    ("delay", "Delay Time", ("delaytime", "delayseconds")),
    ("priority", "Priority", ("priority", "pri")),
    ("lockout", "Lock-Out", ("lockout", "lo")),
    ("audioBoost", "Audio Boost", ("audioboost", "boost")),
    ("lists", "Scan Lists", ("scanlists", "scanlist", "lists")),
    ("alarm", "Alarm Type", ("alarmtype", "alarm")),
    ("backlight", "Backlight Mode", ("backlightmode", "backlight")),
    ("ledColor", "LED Color", ("ledcolor", "ledcolour")),
    ("ledLatch", "LED Latch", ("ledlatch",)),
    ("ledFlash", "LED Flash", ("ledflash",)),
)
_HEADERS = {key: header for key, header, _ in FIELDS}
_BY_NAME = {name: key for key, _, names in FIELDS for name in names}
_FLAGS = {"delayOn": "delay_enabled", "priority": "priority", "lockout": "lockout", "audioBoost": "audio_boost",
          "ledLatch": "led_latch", "ledFlash": "led_flash"}


class TalkgroupCsvError(ValueError):
    pass


def field_for_header(cell: str) -> Optional[str]:
    return _BY_NAME.get(re.sub(r"[^a-z0-9]", "", cell.lower()))


def looks_like_header(row: Sequence[str]) -> bool:
    return any(field_for_header(c) for c in row) and not any(re.fullmatch(r"\d+(\.\d+)?", c.strip()) for c in row)


def guess_mapping(header: Sequence[str]) -> List[Optional[str]]:
    used, out = set(), []
    for cell in header:
        key = field_for_header(cell)
        if key in used:
            key = None
        used.add(key)
        out.append(key)
    return out


def _headerless_copy_mapping(row: Sequence[str]) -> Optional[List[Optional[str]]]:
    """Rows copied from another talkgroup list: object ID, talkgroup ID, Grp/Pvt, name,
    delay, priority, lockout, the 22-character lists and hits."""
    cells = [c.strip() for c in row]
    if (len(cells) != 9 or not re.fullmatch(r"\d{4}", cells[0]) or not re.fullmatch(r"(?i)grp|pvt", cells[2])
            or not re.fullmatch(r"[0-9-]{20}[F-][S-]", cells[7])):
        return None
    return [None, "id", "type", "tag", "delay", "priority", "lockout", "lists", None]


def initial_mapping(rows: Sequence[Sequence[str]]):
    """(first row is a header, the field of each column)."""
    first = list(rows[0]) if rows else []
    if looks_like_header(first):
        return True, guess_mapping(first)
    copied = _headerless_copy_mapping(first)
    return False, copied or ["id" if i == 0 else "tag" if i == 1 else None for i in range(len(first))]


# ------------------------------------------------------------------ export

def lists_text(tg) -> str:
    """22 characters: a digit per list 1-20 (the last digit of its number) or `-`, then F, S."""
    text = "".join(str(n % 10) if n in tg.scan_lists else "-" for n in range(1, 21))
    return text + ("F" if tg.favorites else "-") + ("S" if tg.skywarn else "-")


def talkgroup_row(tg: Talkgroup) -> List[str]:
    yn = lambda b: "Yes" if b else "No"  # noqa: E731
    named = lambda names, v: names[v] if 0 <= v < len(names) else str(v)  # noqa: E731
    kind = "Private" if tg.object_type == TG_OBJECT_PRIVATE else "Group" if tg.object_type == TG_OBJECT_TALKGROUP else str(tg.object_type)
    return ["Wildcard" if tg.wildcard else str(tg.talkgroup_id), kind, tg.tag.rstrip(), yn(tg.delay_enabled),
            f"{tg.delay_tenths / 10:.1f}", yn(tg.priority), yn(tg.lockout), yn(tg.audio_boost), lists_text(tg),
            named(ALARMS, tg.alarm), named(BACKLIGHT, tg.backlight),
            str(tg.led_color),  # a preset number: the presets' colors are user settings
            yn(tg.led_latch), yn(tg.led_flash)]


def export_talkgroups_csv(image: Image, system: int) -> str:
    image.get_trunk_system(system)  # raises unless it is a system
    # each talkgroup's object number first, so importing the file into the same system
    # changes those talkgroups (csvimport.py) instead of adding copies
    rows = [["Object"] + [header for _, header, _ in FIELDS]]
    for i in image.talkgroups():
        tg = image.get_talkgroup(i)
        if tg.system_index == system:
            rows.append([str(i)] + talkgroup_row(tg))
    return format_delimited(rows)


# ------------------------------------------------------------------ import

def _bool(text: str) -> bool:
    s = text.strip().lower()
    if s in ("yes", "y", "true", "t", "1", "on", "x"):
        return True
    if s in ("no", "n", "false", "f", "0", "off", "-"):
        return False
    raise ValueError(f'"{text}" is not yes or no')


def parse_id(text: str, system_type: int):
    """(wildcard, id)."""
    s = text.strip()
    if s == "*" or s.lower() == "wildcard":
        return True, 0
    m = re.fullmatch(r"(?i)0x([0-9a-f]{1,4})", s)
    if m:
        return False, int(m[1], 16)
    if re.fullmatch(r"[0-9]+", s):
        if int(s) > 65535:
            raise ValueError(f"ID {s} is above 65535")
        return False, int(s)
    if system_type == 6:
        m = re.fullmatch(r"([0-9])-([0-9]{1,2})-([0-9]{1,3})", s)
        if m:
            a, h, u = map(int, m.groups())
            if a > 7 or h > 31 or u > 255:
                raise ValueError(f"LTR ID {s} is out of range (area 0-7, home 0-31, user 0-255)")
            return False, a << 13 | h << 8 | u
    if system_type in (4, 5):
        m = re.fullmatch(r"([0-9]{1,2})-([0-9]{1,2})([0-9])", s)
        if m:
            a, f, u = map(int, m.groups())
            if a > 15 or f > 15 or u > 7:
                raise ValueError(f"EDACS ID {s} is out of range (agency 0-15, fleet 0-15, subfleet 0-7)")
            return False, a << 7 | f << 3 | u
    raise ValueError(f'"{text}" is not an ID')


def _label(names, text: str, what: str) -> int:
    s = text.strip().lower()
    for i, name in enumerate(names):
        if name.lower() == s:
            return i
    if re.fullmatch(r"[0-9]", s) and int(s) < len(names):
        return int(s)
    raise ValueError(f'"{text}" is not a {what} ({", ".join(names)})')


def _type(text: str) -> int:
    s = text.strip().lower()
    if s in ("group", "talkgroup", "tg", "grp", "0"):
        return TG_OBJECT_TALKGROUP
    if s in ("private", "pvt", "priv", "pc", "1"):
        return TG_OBJECT_PRIVATE
    raise ValueError(f'"{text}" is not an object type (Group or Private)')


def _delay(text: str) -> int:
    s = re.sub(r"(?i)\s*s$", "", text.strip())
    if re.fullmatch(r"\+?([0-9]+(\.[0-9]*)?|\.[0-9]+)", s):
        value = float(s) * 10
        tenths = round(value)
        if tenths in DELAY_TENTHS and abs(value - tenths) <= 1e-6:
            return tenths
    raise ValueError(f'"{text}" is not a delay time (0.5 to 25.0 s in 0.5 s steps)')


def _lists(text: str):
    s = text.strip()
    if re.fullmatch(r"[0-9-]{20}[Ff-][Ss-]", s):
        return [i + 1 for i in range(20) if s[i] != "-"], s[20] in "Ff", s[21] in "Ss"
    lists, favorites, skywarn = set(), False, False
    for tok in filter(None, re.split(r"[\s,;]+", s)):
        t = tok.lower()
        if re.fullmatch(r"[0-9]+", t):
            if not 1 <= int(t) <= 20:
                raise ValueError(f"scan list {tok} is not 1 to 20")
            lists.add(int(t))
        elif t == "f" or t.startswith("fav"):
            favorites = True
        elif t == "s" or t.startswith("sky"):
            skywarn = True
        else:
            raise ValueError(f'"{tok}" is not a scan list')
    return sorted(lists), favorites, skywarn


@dataclass
class ImportRow:
    line: int
    patch: Dict[str, object] = field(default_factory=dict)  # Talkgroup field names
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


def build_rows(rows, mapping, system_type: int, first_line: int = 1) -> List[ImportRow]:
    """Turn data rows into talkgroup changes. A blank cell leaves the default alone."""
    out = []
    for number, cells in enumerate(rows):
        row = ImportRow(first_line + number)
        patch = row.patch
        for column, key in enumerate(mapping):
            text = cells[column].strip() if column < len(cells) else ""
            if not key or not text:
                continue
            try:
                if key == "id":
                    wildcard, value = parse_id(text, system_type)
                    patch["wildcard"] = wildcard
                    if not wildcard:
                        patch["talkgroup_id"] = value
                elif key == "type":
                    patch["object_type"] = _type(text)
                elif key == "tag":
                    if not re.fullmatch(r"[\x20-\x7e]*", text):
                        raise ValueError("the name must be plain ASCII text")
                    if len(text) > 16:
                        row.warnings.append("Alpha Tag shortened to 16 characters")
                    patch["tag"] = text[:16]
                elif key in _FLAGS:
                    patch[_FLAGS[key]] = _bool(text)
                elif key == "delay":
                    patch["delay_tenths"] = _delay(text)
                elif key == "lists":
                    patch["scan_lists"], patch["favorites"], patch["skywarn"] = _lists(text)
                elif key == "alarm":
                    patch["alarm"] = _label(ALARMS, text, "alarm type")
                elif key == "backlight":
                    patch["backlight"] = _label(BACKLIGHT, text, "backlight mode")
                elif key == "ledColor":
                    patch["led_color"] = _label(LED_COLORS, text, "LED color preset (0 to 7)")
            except ValueError as e:
                row.errors.append(f"{_HEADERS[key]}: {e}")
        if patch.get("wildcard") is True and "tag" not in patch:
            patch["tag"] = "WILDCARD"
        out.append(row)
    return out


def plan_import(built: Sequence[ImportRow], existing: Sequence[Talkgroup], skip_repeats: bool) -> List[str]:
    """"add", "repeat", "bad" or "empty" for each row."""
    seen = {t.talkgroup_id for t in existing if not t.wildcard}
    wildcard = any(t.wildcard for t in existing)
    plan = []
    for row in built:
        if row.errors:
            plan.append("bad")
            continue
        if not row.patch:
            plan.append("empty")
            continue
        if skip_repeats:
            if row.patch.get("wildcard"):
                if wildcard:
                    plan.append("repeat")
                    continue
                wildcard = True
            elif "talkgroup_id" in row.patch:
                if row.patch["talkgroup_id"] in seen:
                    plan.append("repeat")
                    continue
                seen.add(row.patch["talkgroup_id"])
        plan.append("add")
    return plan


@dataclass(frozen=True)
class TalkgroupImport:
    added: List[int]          # object numbers made
    repeats: List[int]        # lines left out because the ID was already there
    bad: List[str]            # "line N: ..." for rows with problems
    warnings: List[str]


def import_talkgroups_csv(image: Image, system: int, text: str, skip_repeats: bool = True,
                          skip_bad: bool = False) -> TalkgroupImport:
    """Add the CSV's talkgroups to `system`, in place. Unless `skip_bad`, any bad row
    raises TalkgroupCsvError and nothing is added."""
    head = image.get_trunk_system(system)
    rows = parse_csv(text)
    if not rows:
        raise TalkgroupCsvError("There are no rows in that.")
    has_header, mapping = initial_mapping(rows)
    if "id" not in mapping:
        raise TalkgroupCsvError("No column is a Talkgroup/Radio ID.")
    built = build_rows(rows[1:] if has_header else rows, mapping, head.system_type, 2 if has_header else 1)
    existing = [t for t in (image.get_talkgroup(i) for i in image.talkgroups()) if t.system_index == system]
    plan = plan_import(built, existing, skip_repeats)
    bad = [f"line {r.line}: {'; '.join(r.errors)}" for r in built if r.errors]
    if bad and not skip_bad:
        raise TalkgroupCsvError("\n".join(bad))
    work = Image(image.tobytes())
    added = []
    for row, what in zip(built, plan):
        if what == "add":
            base = work.default_talkgroup(system)
            added.append(work.add_talkgroup(dataclasses.replace(base, **row.patch, system_index=system)))
    image.data[:] = work.data
    return TalkgroupImport(added, [r.line for r, w in zip(built, plan) if w == "repeat"], bad,
                           [f"line {r.line}: {w}" for r in built for w in r.warnings])
