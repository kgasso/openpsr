# SPDX-License-Identifier: GPL-3.0-or-later
"""What to look at before writing an image: the faults that stop a write
(checks.py) and advice about settings that are well formed but doubtful. The web
app's Problems tab shows the same list (vectors: problems.json).
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List

from .checks import image_faults
from .formatting import fixed
from .general import general_checksum_ok
from .image import Image, validate
from .search import SERVICE_GROUPS


# Up to this many systems without a talkgroup get a line each; more are summed up in one.
IDLE_LISTED = 3


@dataclass(frozen=True)
class Problem:
    severity: str   # "error", "warning" or "info"
    area: str       # which part of the image, named like the web app's tabs
    message: str


def find_problems(data) -> List[Problem]:
    data = bytes(data)
    out: List[Problem] = []

    def add(severity: str, area: str, message: str) -> None:
        out.append(Problem(severity, area, message))

    # Errors are the faults that stop a write; the rest here are advice.
    for fault in image_faults(data):
        add("error", fault.area, fault.message)
    if validate(data):
        return out

    if not general_checksum_ok(data):
        add("warning", "general", "The general settings checksum does not match. It is repaired automatically "
                                  "on the first edit to those settings.")

    image = Image(data)
    g = image.get_general()
    if 1 <= g.default_scan_list <= 20 and not g.scan_list_enabled[g.default_scan_list - 1]:
        add("warning", "scanlists", f"The default scan list ({g.default_scan_list}) is not enabled.")

    for n, rec in image.conventional_objects():
        if rec.frequency_hz == 0:
            add("warning", "conventional", f"Channel {n} has no frequency.")
        elif not rec.tag.strip():
            add("info", "conventional", f"Channel {n} ({fixed(rec.frequency_hz / 1e6, 4)} MHz) has no name.")

    def readable(decode, head):
        """The object, or None: one that does not decode is already reported as an error."""
        try:
            return decode(head)
        except ValueError:
            return None

    heads = image.trunk_systems()
    scannable = []   # systems that could be scanned (a channel list, not locked out)
    for h in heads:
        system = readable(image.get_trunk_system, h)
        if system is None:
            continue
        if not any(f > 0 for f in system.frequencies_hz):
            add("warning", "trunking", f'System "{system.tag}" has no control or voice channels (LCN list is empty).')
        elif not system.lockout:
            scannable.append((h, system.tag))
    with_talkgroup = set()
    for t in image.talkgroups():
        tg = readable(image.get_talkgroup, t)
        if tg is None:
            continue
        if not tg.wildcard:
            with_talkgroup.add(tg.system_index)
        if tg.system_index in heads and not tg.scan_lists and not tg.favorites and not tg.skywarn:
            add("info", "trunking", f'Talkgroup "{tg.tag}" is in no scan list, so it will not be scanned.')
    # On a PRO-652 a system holding no talkgroup, or only a wildcard, never came up while scanning.
    idle = [tag for h, tag in scannable if h not in with_talkgroup]
    wildcard_note = "A wildcard alone does not help."
    if 0 < len(idle) <= IDLE_LISTED:
        for tag in idle:
            add("warning", "trunking", f'System "{tag}" has no ordinary talkgroup, so the scanner skips it. {wildcard_note}')
    elif len(idle) > IDLE_LISTED:
        names = ", ".join(f'"{tag}"' for tag in idle[:IDLE_LISTED])
        add("warning", "trunking", f"{len(idle)} systems have no ordinary talkgroup, so the scanner skips them: "
                                   f"{names} and {len(idle) - IDLE_LISTED} more. {wildcard_note}")
    for h in image.search_objects():
        search = readable(image.get_search_object, h)
        if search is None:
            continue
        name = search.tag.strip() or f"object {h}"
        if search.type == "limit":
            if search.low_hz >= search.high_hz:
                add("warning", "search", f'Limit search "{name}" has its low frequency at or above its high '
                                         "frequency, so it searches nothing.")
        else:
            total = len(SERVICE_GROUPS[search.service_type]) if 0 <= search.service_type < len(SERVICE_GROUPS) else 0
            if total > 0 and not any(n < total for n in search.enabled):
                add("info", "search", f'Service search "{name}" has every group turned off, so it searches nothing.')
    for h in image.sweepers():
        sweeper = readable(image.get_sweeper, h)
        if sweeper is None:
            continue
        name = sweeper.tag.strip() or f"object {h}"
        if not (sweeper.public_safety if sweeper.sweeper_type == 1 else sweeper.all_bands):
            add("info", "sweepers", f'Sweeper "{name}" has every group turned off, so it sweeps nothing.')
    return out
