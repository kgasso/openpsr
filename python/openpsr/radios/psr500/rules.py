# SPDX-License-Identifier: GPL-3.0-or-later
"""Editing rules: which settings apply to a system type, how the Motorola custom
fleet map blocks move together, the preset custom tables, the duplicate check, and
stored values that no editor offers. They are about what an editor does, not how
bytes are stored, so the codecs do not apply them by themselves. Both
implementations follow them (vectors: rules.json).

Observed (docs/radios/psr500/memory-map.md). System types are the indices of
SYSTEM_TYPES: 0 Motorola 800/900, 1 Motorola VHF/UHF, 2 P25 Manual, 3 P25 Auto,
4 EDACS Standard, 5 EDACS Narrow, 6 LTR.
"""
from __future__ import annotations

import dataclasses
from typing import Dict, Iterable, List, Sequence, Tuple

from .conventional import BACKLIGHT, CTCSS_TONES, DCS_CODES, DELAY_TENTHS, SQUELCH_TYPES
from .trunking import CUSTOM_TABLE_COUNT, Talkgroup, TrunkSystem


def odd_values(o) -> List[str]:
    """The delay, squelch and backlight values of a channel, talkgroup, search or sweeper that are no
    known setting, in words. The codecs keep such values as they are; no editor offers them, and a CSV
    import refuses most of them."""
    out: List[str] = []
    # With the delay off its time does nothing; the talkgroup CSV carries it all the same.
    if (o.delay_enabled or hasattr(o, "talkgroup_id")) and o.delay_tenths not in DELAY_TENTHS:
        out.append(f"delay {o.delay_tenths / 10:g} s")
    kind, value = getattr(o, "squelch_type", 0), getattr(o, "squelch_value", 0)
    if kind >= len(SQUELCH_TYPES):
        out.append(f"squelch type {kind}")
    elif kind == 1 and value >= len(CTCSS_TONES):
        out.append(f"CTCSS #{value}")
    elif kind == 2 and value >= len(DCS_CODES):
        out.append(f"DCS #{value}")
    elif kind == 3 and value > 0xFFF:
        out.append(f"NAC {value:X}")
    if o.backlight >= len(BACKLIGHT):
        out.append(f"backlight {o.backlight}")
    return out


@dataclasses.dataclass(frozen=True)
class SystemEnables:
    multi_site: bool = False
    tables: Tuple[bool, bool, bool] = (False, False, False)   # Normal/Default, Splinter, Custom
    fleet: bool = False                                       # the Motorola fleet map
    auto_hr: bool = False                                     # LTR
    narrow_invert: bool = False                               # EDACS Narrow


_ENABLES = {
    0: SystemEnables(multi_site=True, tables=(True, True, True), fleet=True),
    1: SystemEnables(multi_site=True, tables=(False, False, True), fleet=True),
    2: SystemEnables(multi_site=True, tables=(True, False, True)),
    3: SystemEnables(multi_site=True),
    5: SystemEnables(narrow_invert=True),
    6: SystemEnables(auto_hr=True),
}


def system_enables(system_type: int) -> SystemEnables:
    return _ENABLES.get(system_type, SystemEnables())


def table_for_type(system_type: int, table: int) -> int:
    """The trunking table to keep when the system type changes: the same one if the
    new type allows it. P25 Auto is Normal. EDACS and LTR have no choice and keep
    what they had, so nothing is rewritten that the scanner ignores."""
    if system_type == 3:
        return 0
    allowed = system_enables(system_type).tables
    if not any(allowed) or (0 <= table < len(allowed) and allowed[table]):
        return table
    return 0 if allowed[0] else 2


def with_system_type(system: TrunkSystem, system_type: int) -> TrunkSystem:
    """`system` as another type, with a trunking table the new type allows."""
    return dataclasses.replace(system, system_type=system_type,
                               trunking_table=table_for_type(system_type, system.trunking_table))


# ------------------------------------------------------------------ fleet map

def fleet_span(code: int) -> int:
    """How many blocks a size code covers: S12, S13 and S14 cover 2, 4 and 8."""
    return 8 if code >= 14 else 4 if code == 13 else 2 if code == 12 else 1


def set_fleet_block(blocks: Sequence[int], i: int, code: int) -> List[int]:
    """The map with block `i` set to `code`: the whole aligned group takes the code.
    Nothing else is touched, including a group that the new one cuts across."""
    out = list(blocks)
    span = fleet_span(code)
    start = i - i % span
    for k in range(start, min(start + span, len(out))):
        out[k] = code
    return out


# -------------------------------------------------------------- table presets

def _row(ch_lo=0, ch_hi=0, step_hz=0, offset=0, base_hz=0) -> Dict[str, int]:
    return dict(chLo=ch_lo, chHi=ch_hi, stepHz=step_hz, offset=offset, baseHz=base_hz)


def p25_offsets_preset() -> List[Dict[str, int]]:
    """Sixteen blocks of 4096 channels, each row's offset equal to its first channel."""
    return [_row(i * 4096, i * 4096 + 4095, 0, i * 4096, 0) for i in range(CUSTOM_TABLE_COUNT)]


def rebanded_800_preset() -> List[Dict[str, int]]:
    """The 800 MHz band plan after rebanding, 25 kHz steps."""
    rows = [_row(440, 559, 25000, 440, 851_025_000), _row(0, 719, 25000, 0, 851_012_500),
            _row(720, 759, 25000, 0, 848_000_000), _row(815, 831, 25000, 0, 846_625_000),
            _row(958, 958, 25000, 958, 868_975_000), _row(961, 1022, 25000, 0, 843_400_000)]
    return rows + [_row() for _ in range(CUSTOM_TABLE_COUNT - len(rows))]


TABLE_PRESETS = {"p25-offsets": p25_offsets_preset, "800-rebanded": rebanded_800_preset}


# ----------------------------------------------------------------- duplicates

def find_duplicates(talkgroups: Iterable[Tuple[int, Talkgroup]]) -> List[List[int]]:
    """Groups of duplicates among the (object number, talkgroup) pairs of ONE system:
    the same ID and the same object type; wildcards are duplicates of each other.
    Every member is listed, groups in the order of their first member."""
    groups: Dict[tuple, List[int]] = {}
    for index, tg in sorted(talkgroups, key=lambda pair: pair[0]):
        key = ("*" if tg.wildcard else tg.talkgroup_id, tg.object_type)
        groups.setdefault(key, []).append(index)
    return [members for members in groups.values() if len(members) > 1]


def extra_copies(groups: Iterable[Sequence[int]]) -> List[int]:
    """Every duplicate after the first of its group: keeping one of each."""
    return [index for members in groups for index in members[1:]]
