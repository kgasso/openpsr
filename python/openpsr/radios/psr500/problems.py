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
from .image import Image, validate
from .rules import odd_values
from .search import SERVICE_GROUPS
from .trunking import NO_SYSTEM


# Up to this many objects with the same problem get a line each; more are summed up in one.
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

    image = Image(data)
    g = image.get_general()
    if 1 <= g.default_scan_list <= 20 and not g.scan_list_enabled[g.default_scan_list - 1]:
        add("warning", "scanlists", f"The default scan list ({g.default_scan_list}) is not enabled.")

    # (kind, area, tab), then the name and odd values of each such object; reported last
    odd = {("Channel", "conventional", "Conventional"): [], ("Talkgroup", "trunking", "Trunking"): [],
           ("Search", "search", "Search"): [], ("Sweeper", "sweepers", "Sweepers"): []}
    odd_channels, odd_talkgroups, odd_searches, odd_sweepers = odd.values()

    for n, rec in image.conventional_objects():
        odd_channels.append((f'{n} "{rec.tag.strip()}"' if rec.tag.strip() else str(n), odd_values(rec)))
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
    unassigned = []   # talkgroups that belong to no system
    for t in image.talkgroups():
        tg = readable(image.get_talkgroup, t)
        if tg is None:
            continue
        with_talkgroup.add(tg.system_index)
        odd_talkgroups.append((f'"{tg.tag}" (object {t})', odd_values(tg)))
        if tg.system_index == NO_SYSTEM:
            unassigned.append((t, tg.tag))
        if tg.system_index in heads and not tg.scan_lists and not tg.favorites and not tg.skywarn:
            add("info", "trunking", f'Talkgroup "{tg.tag}" is in no scan list, so it will not be scanned.')
    # The scanner follows the talkgroups on the scan lists, so a system with none is never tried, even with its signal in
    # range (owner's test on a scanner, 2026-12-21). A wildcard counts as a talkgroup: one in a system that could be heard worked.
    idle = [tag for h, tag in scannable if h not in with_talkgroup]
    idle_note = "Add a talkgroup (a wildcard will do)."
    if 0 < len(idle) <= IDLE_LISTED:
        for tag in idle:
            add("warning", "trunking", f'System "{tag}" has no talkgroups, so the scanner never tries it. {idle_note}')
    elif len(idle) > IDLE_LISTED:
        names = ", ".join(f'"{tag}"' for tag in idle[:IDLE_LISTED])
        add("warning", "trunking", f"{len(idle)} systems have no talkgroups, so the scanner never tries them: {names} and "
                                   f"{len(idle) - IDLE_LISTED} more. {idle_note}")
    # A talkgroup that belongs to no system is well formed (a scanner writes one itself): advice, not a stop.
    if 0 < len(unassigned) <= IDLE_LISTED:
        for index, tag in unassigned:
            add("warning", "trunking", f'Talkgroup "{tag}" (object {index}) is not assigned to a system. '
                                       "Assign it to a system, or delete it, on the Trunking tab.")
    elif len(unassigned) > IDLE_LISTED:
        names = ", ".join(f'"{tag}"' for _, tag in unassigned[:IDLE_LISTED])
        add("warning", "trunking", f"{len(unassigned)} talkgroups are not assigned to a system: {names} and "
                                   f"{len(unassigned) - IDLE_LISTED} more. Assign them to a system, or delete them, "
                                   "on the Trunking tab.")
    for h in image.search_objects():
        search = readable(image.get_search_object, h)
        if search is None:
            continue
        name = search.tag.strip() or f"object {h}"
        odd_searches.append((f'"{name}"', odd_values(search)))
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
        odd_sweepers.append((f'"{name}"', odd_values(sweeper)))
        if not (sweeper.public_safety if sweeper.sweeper_type == 1 else sweeper.all_bands):
            add("info", "sweepers", f'Sweeper "{name}" has every group turned off, so it sweeps nothing.')
    # Kept as they are and written as they are: a scanner or another program may have made them.
    for (kind, area, tab), objects in odd.items():
        objects = [(name, values) for name, values in objects if values]
        if len(objects) > IDLE_LISTED:
            names = ", ".join(name for name, _ in objects[:IDLE_LISTED])
            kinds = "searches" if kind == "Search" else f"{kind.lower()}s"
            add("warning", area, f"{len(objects)} {kinds} hold values that are not known settings: {names} and "
                                 f"{len(objects) - IDLE_LISTED} more. Choose listed values on the {tab} tab.")
            continue
        for name, values in objects:
            what = "a value that is not a known setting" if len(values) == 1 else "values that are not known settings"
            add("warning", area, f"{kind} {name} holds {what}: {', '.join(values)}. Choose "
                                 f"{'a listed value' if len(values) == 1 else 'listed values'} on the {tab} tab.")
    return out
