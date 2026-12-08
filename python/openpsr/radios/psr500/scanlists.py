# SPDX-License-Identifier: GPL-3.0-or-later
"""Copying, moving and swapping whole scan lists across every scannable object
(channels, talkgroups, searches and sweepers). The web app does the same from its
Scanlist mapping tab (vectors: scanlists.json).
"""
from __future__ import annotations

import dataclasses
from typing import Iterable, List

from .image import Image

ACTIONS = ("copy", "move", "swap")


def lists_after(lists: Iterable[int], action: str, a: int, b: int) -> List[int]:
    """The scan lists (1-20) an object is on after a whole-list action between lists `a` and `b`."""
    had = set(lists)
    out = set(had)
    if action == "copy":
        if a in had:
            out.add(b)
    elif action == "move":
        if a in had:
            out.discard(a)
            out.add(b)
    else:
        out -= {a, b}
        if b in had:
            out.add(a)
        if a in had:
            out.add(b)
    return sorted(out)


def apply_list_action(image: Image, action: str, a: int, b: int, names: bool = False) -> int:
    """Copy, move or swap list `a` and list `b` on every object, in place. With `names`, a copy
    also copies the list's name and a swap swaps the two names. Returns the number of objects
    whose lists changed. Favorites, Skywarn and whether a list is enabled are not touched."""
    if action not in ACTIONS:
        raise ValueError(f"unknown action {action!r} (one of {', '.join(ACTIONS)})")
    if not (1 <= a <= 20 and 1 <= b <= 20):
        raise ValueError("scan lists are numbered 1 to 20")
    if a == b:
        raise ValueError("choose two different lists")
    work = Image(image.tobytes())
    changed = 0
    kinds = (
        (work.used_indices(), work.get_conventional, work.set_conventional),
        (work.talkgroups(), work.get_talkgroup, work.set_talkgroup),
        (work.search_objects(), work.get_search_object, work.set_search_object),
        (work.sweepers(), work.get_sweeper, work.set_sweeper),
    )
    for numbers, get, put in kinds:
        for n in numbers:
            obj = get(n)
            after = lists_after(obj.scan_lists, action, a, b)
            if after == sorted(obj.scan_lists):
                continue
            # a channel holds its lists as a frozenset, the other kinds as a list
            put(n, dataclasses.replace(obj, scan_lists=type(obj.scan_lists)(after)))
            changed += 1
    if names and action != "move":
        g = work.get_general()
        new = list(g.scan_list_names)
        if action == "copy":
            new[b - 1] = new[a - 1]
        else:
            new[a - 1], new[b - 1] = new[b - 1], new[a - 1]
        if new != list(g.scan_list_names):
            work.set_general(dataclasses.replace(g, scan_list_names=new))
    image.data[:] = work.data
    return changed
