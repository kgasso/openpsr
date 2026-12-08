# SPDX-License-Identifier: GPL-3.0-or-later
"""Reading ARC500 `.gr5` files (docs/radios/psr500/gr5.md): channels, trunking
systems, talkgroups, searches and sweepers. The settings bytes in the file are not
read. The objects are put into an otherwise empty image, so that they can be
copied into another one like objects of any image. Matches
core/src/radios/psr500/gr5.ts (vectors: gr5.json).
"""
from __future__ import annotations

import csv
import dataclasses
import re
from dataclasses import dataclass
from typing import List

from .conventional import CTCSS_TONES, DCS_CODES, MODES, Conventional
from .image import Image
from .objects import default_conventional, default_trunk_system
from .search import (SEARCH_MODES, SERVICE_GROUPS, default_limit_search, default_service_search,
                     default_sweeper)
from .tgcsv import parse_id
from .transport import IMAGE_SIZE
from .trunking import (CUSTOM_TABLE_COUNT, FLEET_BLOCKS, FLEET_PRESET_CUSTOM, LCN_COUNT, POOL_OFFSET,
                       TABLE_OFFSET, TrunkSystem)

TITLE = "GRE file V1.00"
_ALARMS = ("None", "Chirp", "Hi-Lo", "Alert", "Ring", "2-Chirp", "Fast Hi-Lo", "DTMF#")
_SQUELCH = ("None", "CTCSS", "DCS", "P25", "Search")
_SYSTEMS = ("MOT 800/900", "MOT VHF/UHF", "P25 MANUAL", "P25 AUTO", "EDACS STANDARD", "EDACS NARROW", "LTR")
_SITES = ("Off", "Roam", "Stationary")
_TABLES = ("Default", "Splinter", "Custom")
_SERVICES = ("Public Safety", "Aircraft", "Amateur", "CB", "Marine", "FRS/GMRS/MURS", "Railroad")
_FLEETS = ("Type 2",) + tuple(f"E1P{i + 1}" for i in range(16)) + ("Custom",)


class Gr5Error(ValueError):
    pass


@dataclass
class Gr5Read:
    image: bytes          # holds the file's objects and no settings
    skipped: List[str]    # lines that were left out, and why


def is_gr5(data: bytes) -> bool:
    """Whether the bytes start like a `.gr5` file of any version."""
    return data[:8] == b"GRE file"


def _cell(c, i: int) -> str:
    return c[i] if i < len(c) else ""


def _pick(value: str, names, what: str) -> int:
    if value not in names:
        raise Gr5Error(f'unknown {what} "{value}"')
    return list(names).index(value)


def _on(value: str) -> bool:
    if value == "On":
        return True
    if value in ("", "Off"):
        return False
    raise Gr5Error(f'"{value}" is not On or Off')


def _int(value: str, what: str) -> int:
    if not re.fullmatch(r"[0-9]+", value):
        raise Gr5Error(f'{what} "{value}" is not a number')
    return int(value)


def _hertz(value: str) -> int:
    """MHz text to Hz. Five decimals cut a 625 Hz step short, so the nearest step is taken."""
    if not re.fullmatch(r"[0-9]+(\.[0-9]+)?", value):
        raise Gr5Error(f'bad frequency "{value}"')
    exact = float(value) * 1e6
    hz = int(exact / 625 + 0.5) * 625
    if abs(hz - exact) > 10:
        raise Gr5Error(f"frequency {value} MHz is not on a 625 Hz step")
    return hz


def _numbers(value: str, low: int, high: int) -> List[int]:
    """"-1-3-20" to [1, 3, 20]."""
    if value == "":
        return []
    if not re.fullmatch(r"(-[0-9]+)+", value):
        raise Gr5Error(f'bad list "{value}"')
    out = [int(n) for n in value[1:].split("-")]
    if any(n < low or n > high for n in out):
        raise Gr5Error(f'list "{value}" is outside {low} to {high}')
    return out


def _name(value: str) -> str:
    return re.sub(r"[^\x20-\x7e]", "?", value)[:16]


def _common(c, lists: int, lockout: int, led_mode: int, favorite: int) -> dict:
    """The settings every scannable kind has, by the columns they are in."""
    backlight = _cell(c, led_mode + 3)
    return dict(
        scan_lists=_numbers(_cell(c, lists), 1, 20),
        lockout=_on(_cell(c, lockout)),
        led_flash=_pick(_cell(c, led_mode), ("Solid", "Flash"), "LED mode") == 1,
        led_color=_int(_cell(c, led_mode + 1), "LED color"),
        led_latch=_on(_cell(c, led_mode + 2)),
        backlight=0 if backlight == "Off" else _pick(backlight, ("", "On", "Flash"), "backlight"),
        alarm=_pick(_cell(c, led_mode + 4), _ALARMS, "alarm"),
        favorites=_on(_cell(c, favorite)),
    )


def _heard(c) -> dict:
    """Channels and talkgroups: priority and Skywarn as well, in the same columns for both."""
    return dict(_common(c, 4, 7, 9, 14), priority=_on(_cell(c, 8)), skywarn=_on(_cell(c, 15)))


def _channel(c) -> Conventional:
    squelch = _pick(_cell(c, 5), _SQUELCH, "squelch mode")
    code = _cell(c, 6)
    value = 0
    if squelch in (1, 2) and code != "Search":
        if squelch == 1:
            tones = [i for i, t in enumerate(CTCSS_TONES) if t is not None and re.fullmatch(r"[0-9.]+", code)
                     and t == float(code)]
        else:
            tones = [i for i, d in enumerate(DCS_CODES) if d == code]
        if not tones:
            raise Gr5Error(f'unknown squelch code "{code}"')
        value = tones[0]
    elif squelch == 3:
        if not re.fullmatch(r"[0-9A-Fa-f]{1,3}", code):
            raise Gr5Error(f'bad NAC "{code}"')
        value = int(code, 16)
    heard = _heard(c)
    heard["scan_lists"] = frozenset(heard["scan_lists"])
    return dataclasses.replace(
        default_conventional(), **heard, tag=_name(_cell(c, 3)), frequency_hz=_hertz(_cell(c, 2)),
        squelch_type=squelch, squelch_value=value, mode=_pick(_cell(c, 16), MODES, "mode"),
        attenuator=_on(_cell(c, 17)), delay_enabled=_on(_cell(c, 18)), delay_tenths=_int(_cell(c, 19), "delay"),
        digital_agc=_on(_cell(c, 20)), super_track=_on(_cell(c, 21)), audio_boost=_on(_cell(c, 22)))


def _system(c, extra) -> TrunkSystem:
    system_type = _pick(_cell(c, 2), _SYSTEMS, "system type")
    short = system_type >= 4
    frequencies = [0] * LCN_COUNT
    tables = [dict(chLo=0, chHi=0, stepHz=0, offset=0, baseHz=0) for _ in range(CUSTOM_TABLE_COUNT)]
    blocks = None
    for x in extra:
        def number(i):
            return 0 if _cell(x, i) == "" else _int(_cell(x, i), "table value")

        if x[0] == "[TFREQ]":
            lcn = _int(_cell(x, 1), "LCN")
            if not 1 <= lcn <= LCN_COUNT:
                raise Gr5Error(f"LCN {lcn} is outside 1 to {LCN_COUNT}")
            frequencies[lcn - 1] = _hertz(_cell(x, 2))
        elif x[0] == "[BPLAN]":
            row = _int(_cell(x, 1), "table row")
            if not 1 <= row <= CUSTOM_TABLE_COUNT:
                raise Gr5Error(f"table row {row} is outside 1 to {CUSTOM_TABLE_COUNT}")
            try:
                step = int(float(_cell(x, 6)) * 1000 + 0.5)
            except ValueError:
                raise Gr5Error(f'bad table step "{_cell(x, 6)}"') from None
            tables[row - 1] = dict(chLo=number(2), chHi=number(3), offset=number(4), baseHz=_hertz(_cell(x, 5)),
                                   stepHz=step)
        elif x[0] == "[CPLAN]" and any(v != "" for v in x[1:]):
            blocks = [number(i + 1) for i in range(FLEET_BLOCKS)]
    fleet = 0 if _cell(c, 17) == "" else _pick(_cell(c, 17), _FLEETS, "fleet map")
    base = default_trunk_system()
    return dataclasses.replace(
        base, tag=_name(_cell(c, 3)), system_type=system_type, lockout=_on(_cell(c, 5)),
        attenuator=_on(_cell(c, 6)), nfm=_on(_cell(c, 7)), audio_boost=_on(_cell(c, 8)),
        cc_dwell=_int(_cell(c, 9), "dwell"), digital_agc=_on(_cell(c, 10)), super_track=_on(_cell(c, 11)),
        multi_site_mode=_pick(_cell(c, 12), _SITES, "multi-site mode"),
        # an EDACS or LTR system has no thresholds or tables of its own
        roam_high=0 if short else _int(_cell(c, 13), "threshold"),
        roam_low=0 if short else _int(_cell(c, 14), "threshold"),
        trunking_table=_pick(_cell(c, 15), _TABLES, "trunking table"), frequencies_hz=frequencies,
        fleet_preset=None if short else fleet,
        fleet_custom=None if short else blocks if fleet == FLEET_PRESET_CUSTOM and blocks else base.fleet_custom,
        custom_tables=None if short else tables,
        edacs_narrow_invert=_on(_cell(c, 18)), ltr_auto_hr=_on(_cell(c, 19)),
        scan_all_control_channels=_pick(_cell(c, 22), ("No", "Yes"), "answer") == 1)


def _searched(c) -> dict:
    """What limit and service searches and sweepers share. The file has no priority or Skywarn for them."""
    return dict(_common(c, 5, 6, 7, 12), tag=_name(_cell(c, 4)))


def _search(c):
    shared = dict(
        _searched(c), mode=_pick(_cell(c, 13), SEARCH_MODES, "search mode"), attenuator=_on(_cell(c, 14)),
        delay_enabled=_on(_cell(c, 15)), delay_tenths=_int(_cell(c, 16), "delay"), zeromatic=_on(_cell(c, 17)),
        scan_down=_pick(_cell(c, 18), ("Up", "Down"), "direction") == 1)
    if c[0] == "[OBJ-LIM]":
        return dataclasses.replace(default_limit_search(), **shared, low_hz=_hertz(_cell(c, 2)),
                                   high_hz=_hertz(_cell(c, 3)))
    base = default_service_search()
    service = _pick(_cell(c, 2), _SERVICES, "service")
    groups = _numbers(_cell(c, 3), 0, 63)
    # the file holds a group choice only for the three services listed by band; all of them chosen
    # stays as a new search has it
    chosen = service <= 2 and len(groups) < len(SERVICE_GROUPS[service])
    return dataclasses.replace(base, **shared, service_type=service, enabled=groups if chosen else base.enabled)


def _sweeper(c):
    base = default_sweeper()
    kind = _pick(_cell(c, 2), ("All Bands", "Public Safety"), "sweeper type")
    groups = _numbers(_cell(c, 3), 0, 9)
    return dataclasses.replace(
        base, **_searched(c), sweeper_type=kind,
        all_bands=groups if kind == 0 else base.all_bands,
        public_safety=[n for n in groups if n < len(base.public_safety)] if kind == 1 else base.public_safety,
        attenuator=_on(_cell(c, 13)), delay_enabled=_on(_cell(c, 14)), delay_tenths=_int(_cell(c, 15), "delay"),
        zeromatic=_on(_cell(c, 16)), special=_on(_cell(c, 17)),
        scan_down=_pick(_cell(c, 18), ("Up", "Down"), "direction") == 1)


def read_gr5(data: bytes) -> Gr5Read:
    """The objects of a `.gr5` file. A line that cannot be read is left out and listed in `skipped`."""
    lines = re.split(r"\r?\n", data.decode("latin-1"))
    if not lines[0].startswith(TITLE):
        raise Gr5Error(f'not a .gr5 file this tool understands (it must start with "{TITLE}")')
    rows = [(next(csv.reader([t]), []) if t.startswith("[") and not t.startswith("[BIN") else [], n)
            for n, t in enumerate(lines, start=1)]
    if not any(c[:2] == ["[MDL]", "500"] for c, _ in rows):
        raise Gr5Error("this .gr5 file is not for the PSR-500 scanner family")

    blank = bytearray(IMAGE_SIZE)
    blank[:2] = b"\x01\x05"
    blank[TABLE_OFFSET:POOL_OFFSET] = b"\xff" * (POOL_OFFSET - TABLE_OFFSET)
    image = Image(bytes(blank))
    skipped: List[str] = []

    def attempt(line: int, what: str, work) -> None:
        try:
            work()
        except ValueError as e:
            skipped.append(f"line {line} ({what}): {e}")

    def of(*tags):
        return [(c, n) for c, n in rows if c and c[0] in tags]

    for c, line in of("[OBJ-C]"):
        attempt(line, f"channel {_cell(c, 3)}", lambda: image.add_conventional(_channel(c)))

    systems = []  # (cells, line, [following lines])
    for c, line in of("[OBJ-TS]", "[TFREQ]", "[BPLAN]", "[CPLAN]"):
        if c[0] == "[OBJ-TS]":
            systems.append((c, line, []))
        elif systems:
            systems[-1][2].append(c)
    by_number: dict = {}
    by_name: dict = {}
    # a new system takes the highest free slots, so the last goes in first and the file's order is kept
    for c, line, extra in reversed(systems):
        def add():
            cfg = _system(c, extra)
            made = (image.add_trunk_system(cfg), cfg.system_type)
            by_number[_cell(c, 1)] = made
            by_name[_cell(c, 3)] = made

        attempt(line, f"system {_cell(c, 3)}", add)

    for c, line in of("[OBJ-TG]"):
        def add_talkgroup():
            owner = by_number.get(_cell(c, 23)) or by_name.get(_cell(c, 5))
            if not owner:
                raise Gr5Error("its system was not read")
            head, system_type = owner
            wildcard, ident = parse_id(_cell(c, 2), system_type)
            base = image.default_talkgroup(head)
            image.add_talkgroup(dataclasses.replace(
                base, **_heard(c), tag=_name(_cell(c, 3)), wildcard=wildcard,
                talkgroup_id=base.talkgroup_id if wildcard else ident,
                object_type=_pick(_cell(c, 6), ("Group", "Private"), "talkgroup type"),
                delay_enabled=_on(_cell(c, 16)), delay_tenths=_int(_cell(c, 17), "delay"),
                audio_boost=_on(_cell(c, 18))))

        attempt(line, f"talkgroup {_cell(c, 3)}", add_talkgroup)

    for c, line in of("[OBJ-LIM]", "[OBJ-SV]"):
        attempt(line, f"search {_cell(c, 4)}", lambda: image.add_search_object(_search(c)))
    for c, line in of("[OBJ-SW]"):
        attempt(line, f"sweeper {_cell(c, 4)}", lambda: image.add_sweeper(_sweeper(c)))
    return Gr5Read(image.tobytes(), skipped)
