# SPDX-License-Identifier: GPL-3.0-or-later
"""Faults that make an image one that must not be written to a scanner: it is not
recognized, its settings checksum is wrong (a damaged file, or a write that was cut
short), or it holds an object that cannot be decoded or a talkgroup whose system does
not exist. Doubtful but well-formed settings are not faults; a talkgroup that
belongs to no system (NO_SYSTEM, which a scanner writes itself) is one of those, and
the Problems list warns about it. Both implementations report the same faults
(vectors: checks.json).
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List

from .general import general_checksum_ok
from .image import validate
from .search import decode_search_object, decode_sweeper, list_search_objects, list_sweepers
from .trunking import NO_SYSTEM, decode_talkgroup, decode_trunk_system, list_talkgroups, list_trunk_systems


# Nothing says which byte is wrong, so this asks for a look at everything the checksum covers.
CHECKSUM_FAULT = ("The settings checksum is wrong, so a setting may be damaged. Look over the General, Scan lists, "
                  "Weather and Advanced settings and the search lockouts, then repair the checksum.")


@dataclass(frozen=True)
class ImageFault:
    area: str      # "general", "trunking", "search" or "sweepers"
    message: str


def image_faults(data) -> List[ImageFault]:
    data = bytes(data)
    out = [ImageFault("general", f"Image check: {p}") for p in validate(data)]
    if out:
        return out  # nothing below means anything in an unrecognized image

    if not general_checksum_ok(data):
        out.append(ImageFault("general", CHECKSUM_FAULT))

    def decoding(area: str, what: str, decode):
        try:
            return decode()
        except ValueError as e:
            out.append(ImageFault(area, f"{what}: {e}"))
            return None

    heads = list_trunk_systems(data)
    for h in heads:
        decoding("trunking", f"System at object {h}", lambda: decode_trunk_system(data, h))
    for t in list_talkgroups(data):
        tg = decoding("trunking", f"Talkgroup at object {t}", lambda: decode_talkgroup(data, t))
        if tg is not None and tg.system_index not in heads and tg.system_index != NO_SYSTEM:
            out.append(ImageFault("trunking", f'Talkgroup "{tg.tag}" (object {t}) belongs to system '
                                              f"{tg.system_index}, which does not exist."))
    for h in list_search_objects(data):
        decoding("search", f"Search object at {h}", lambda: decode_search_object(data, h))
    for h in list_sweepers(data):
        decoding("sweepers", f"Sweeper at {h}", lambda: decode_sweeper(data, h))
    return out


def write_blockers(data) -> List[str]:
    """Reasons `data` must not be written to a scanner (empty = it may be)."""
    return [f.message for f in image_faults(data)]
