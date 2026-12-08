# SPDX-License-Identifier: GPL-3.0-or-later
"""What differs between two images, in the user's terms: settings that changed,
objects added, removed, moved or changed, hit counts and lockouts. `openpsr upload` lists
it before asking to write, and the web app's Write dialog shows the same
(vectors: changes.json). Anything not interpreted is not described, so the byte
count of a write can be larger than what is listed.
"""
from __future__ import annotations

import dataclasses
import json
import re
from typing import Callable, Dict, List

from .conventional import MODES
from .formatting import format_mhz, talkgroup_id_text
from .image import IMAGE_SIZE, Image
from .search import SEARCH_MODES, SERVICE_TYPES, SWEEPER_TYPES


@dataclasses.dataclass
class ChangeGroup:
    title: str
    added: List[str] = dataclasses.field(default_factory=list)
    removed: List[str] = dataclasses.field(default_factory=list)
    moved: List[str] = dataclasses.field(default_factory=list)  # the same object under another number
    # one line per object or setting, naming what changed and from what to what
    changed: List[str] = dataclasses.field(default_factory=list)

    def empty(self) -> bool:
        return not (self.added or self.removed or self.moved or self.changed)


@dataclasses.dataclass
class Changes:
    groups: List[ChangeGroup] = dataclasses.field(default_factory=list)
    hit_counts: int = 0                                         # objects whose hit counts differ
    notes: List[str] = dataclasses.field(default_factory=list)  # parts that could not be compared, and why


def _camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(part[:1].upper() + part[1:] for part in rest)


def _plain(value):
    """A decoded object as dicts and lists, with the field names the web app uses."""
    if dataclasses.is_dataclass(value):
        names = [f.name for f in dataclasses.fields(value)]
        if "type" in names:  # a search object says its type before what depends on it
            names.remove("type")
            names.insert(names.index("led_flash") + 1, "type")
        return {_camel(n): _plain(getattr(value, n)) for n in names}
    if isinstance(value, (set, frozenset)):
        return sorted(value)
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def _leaves(value, path: tuple, out: dict) -> None:
    """The values at the ends of a nested settings object, by path. Lists of plain values stay whole."""
    if isinstance(value, dict):
        for k, v in value.items():
            _leaves(v, path + (k,), out)
    elif isinstance(value, list) and any(isinstance(v, (list, dict)) for v in value):
        for i, v in enumerate(value):
            _leaves(v, path + (str(i),), out)
    else:
        out[path] = value


def _item(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def plain_show(key: str, value) -> str:
    if value is None:
        return "none"
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, int):
        return format_mhz(value) if key.endswith("Hz") else str(value)
    if isinstance(value, str):
        return f'"{value.rstrip()}"'
    if isinstance(value, list):
        return ", ".join(_item(v) for v in value) if value else "none"
    return json.dumps(value)


def _words(key: str) -> str:
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", key)
    return spaced[:1].upper() + spaced[1:]


def _label(path: tuple) -> str:
    # SAME entries are numbered from 1 on screen; the other numbered things here from 0
    return " ".join(f"#{int(p) + 1 if i and path[i - 1] == 'sameEntries' else p}" if p.isdigit()
                    else _words(re.sub(r"Hz$", "", p)) for i, p in enumerate(path))


# lists that say what something belongs to, shown whole; other lists have fixed places,
# and only those that differ are shown
_MEMBERSHIP = ("scanLists", "enabled", "allBands", "publicSafety")
_PLACES = {
    "welcome": lambda i: f"Welcome line {i + 1}",
    "scanListNames": lambda i: f"Scan list {i + 1} name",
    "scanListEnabled": lambda i: f"Scan list {i + 1} enabled",
    "quickText": lambda i: f"Quick Text {(i + 1) % 10}",
    "frequenciesHz": lambda i: f"LCN {i + 1}",
    "fleetCustom": lambda i: f"Fleet block B{i}",
}


def field_changes(before, after, show: Callable = plain_show, limit: int = 6) -> List[str]:
    """"Mode: FM → NFM", at most `limit` fields."""
    a: dict = {}
    b: dict = {}
    _leaves(_plain(before), (), a)
    _leaves(_plain(after), (), b)
    out = []
    missing = object()
    for path in {**a, **b}:
        x, y = a.get(path, missing), b.get(path, missing)
        if x == y:
            continue
        name = path[-1] if path else ""
        x, y = None if x is missing else x, None if y is missing else y
        if (len(path) == 1 and name not in _MEMBERSHIP and isinstance(x, list) and isinstance(y, list)
                and len(x) == len(y)):
            place = _PLACES.get(name, lambda i: f"{_label(path)} #{i + 1}")

            def text(v):
                return "none" if name == "frequenciesHz" and v == 0 else show(name, v)

            out += [f"{place(i)}: {text(a_)} → {text(b_)}" for i, (a_, b_) in enumerate(zip(x, y)) if a_ != b_]
            continue
        out.append(f"{_label(path)}: {show(name, x)} → {show(name, y)}")
    return out[:limit] + [f"and {len(out) - limit} more"] if len(out) > limit else out


def _compare(title: str, before: Dict[int, object], after: Dict[int, object], name: Callable,
             show: Callable = plain_show, same: Callable = lambda was, now: True) -> tuple:
    """(group, pairs). An object found unaltered under another number has moved. A freed object index is
    reused by the next add, so when `same` says the thing at an index is no longer the one that was
    there, it is reported as removed and added instead of changed. `pairs` are the (number before,
    number after) of the objects in both, for comparing what is not part of the decoded object."""
    group = ChangeGroup(title)

    def content(obj) -> str:
        return json.dumps(_plain(obj))

    pairs = [(i, i) for i, obj in before.items() if i in after and content(after[i]) == content(obj)]
    unaltered = {i for i, _ in pairs}
    old = {i: obj for i, obj in before.items() if i not in unaltered}
    fresh = {i: obj for i, obj in after.items() if i not in unaltered}
    by_content: Dict[str, List[int]] = {}
    for i, obj in old.items():
        by_content.setdefault(content(obj), []).append(i)
    for i, obj in list(fresh.items()):
        waiting = by_content.get(content(obj))
        if not waiting:
            continue
        source = waiting.pop(0)
        group.moved.append(f"{name(obj)}: object {source} → {i}")
        pairs.append((source, i))
        del old[source], fresh[i]
    for i, obj in fresh.items():
        if i not in old:
            group.added.append(name(obj))
        elif not same(old[i], obj):
            group.removed.append(name(old[i]))
            group.added.append(name(obj))
        else:
            pairs.append((i, i))
            fields = field_changes(old[i], obj, show)
            if fields:
                group.changed.append(f"{name(obj)}: {'; '.join(fields)}")
    group.removed.extend(name(obj) for i, obj in old.items() if i not in fresh)
    return group, pairs


def _named(names: dict):
    """A `show` that writes the numbers held by those fields as their names."""
    def show(k, v):
        if k in names and isinstance(v, int) and not isinstance(v, bool):
            return names[k][v] if 0 <= v < len(names[k]) else str(v)
        return plain_show(k, v)
    return show


def describe_changes(before, after) -> Changes:
    """What writing `after` over `before` changes. Neither is modified."""
    out = Changes()
    if len(before) != IMAGE_SIZE or len(after) != IMAGE_SIZE:
        out.notes.append("The two memories could not be compared in detail (they are not both full images).")
        return out
    x, y = Image(bytes(before)), Image(bytes(after))

    def guarded(what: str, work: Callable, fallback=None):
        try:
            return work()
        except (ValueError, IndexError, KeyError) as e:
            out.notes.append(f"{what} could not be compared ({e}).")
            return fallback

    heard: list = []  # objects in both images, whose hit counts are compared

    def add_group(group: ChangeGroup) -> None:
        if not group.empty():
            out.groups.append(group)

    def keep(found, counted: bool = True) -> None:
        if found is not None:
            group, pairs = found
            if counted:
                heard.extend(pairs)
            add_group(group)

    settings = ChangeGroup("Settings")
    guarded("The General settings", lambda: settings.changed.extend(
        f"General: {s}" for s in field_changes(x.get_general(), y.get_general(), limit=60)))
    guarded("The Weather/Advanced settings", lambda: settings.changed.extend(
        f"Weather/Advanced: {s}" for s in field_changes(x.get_advanced(), y.get_advanced(), limit=60)))
    add_group(settings)

    # a channel that kept its frequency or its name is the same channel edited
    keep(guarded("The channels", lambda: _compare(
        "Channels", dict(x.conventional_objects()), dict(y.conventional_objects()),
        lambda c: f"{format_mhz(c.frequency_hz)} {c.tag.rstrip()}".rstrip(),
        _named({"mode": MODES}),
        lambda a, b: a.frequency_hz == b.frequency_hz or a.tag == b.tag)))

    def systems_of(image):
        return {h: image.get_trunk_system(h) for h in image.trunk_systems()}

    sys_before = guarded("The trunking systems", lambda: systems_of(x), {})
    sys_after = guarded("The trunking systems", lambda: systems_of(y), {})
    keep(_compare("Trunking systems", sys_before, sys_after, lambda s: s.tag.rstrip() or "(no name)"),
         counted=False)  # a system has no hit count

    def talkgroups_of(image):
        return {n: image.get_talkgroup(n) for n in image.talkgroups()}

    def talkgroup_name(t):
        system = sys_after.get(t.system_index) or sys_before.get(t.system_index)
        ident = talkgroup_id_text(system.system_type if system else 0, t.talkgroup_id, t.wildcard)
        where = (system.tag.rstrip() if system else "") or f"system {t.system_index}"
        return f"{ident} {t.tag.rstrip()} ({where})"

    # the same talkgroup keeps its ID in its system, or its name
    keep(_compare("Talkgroups", guarded("The talkgroups", lambda: talkgroups_of(x), {}),
                  guarded("The talkgroups", lambda: talkgroups_of(y), {}), talkgroup_name, plain_show,
                  lambda a, b: (a.talkgroup_id, a.wildcard, a.system_index) ==
                  (b.talkgroup_id, b.wildcard, b.system_index) or a.tag == b.tag))

    keep(guarded("The search objects", lambda: _compare(
        "Search objects", {n: x.get_search_object(n) for n in x.search_objects()},
        {n: y.get_search_object(n) for n in y.search_objects()}, lambda s: s.tag.rstrip() or "(no name)",
        _named({"mode": SEARCH_MODES, "serviceType": SERVICE_TYPES}))))
    keep(guarded("The sweepers", lambda: _compare(
        "Sweepers", {n: x.get_sweeper(n) for n in x.sweepers()}, {n: y.get_sweeper(n) for n in y.sweepers()},
        lambda s: s.tag.rstrip() or "(no name)", _named({"sweeperType": SWEEPER_TYPES}))))

    def lockouts():
        a, b = x.get_lockouts(), y.get_lockouts()
        add_group(ChangeGroup("Lockout list", added=[format_mhz(hz) for hz in b if hz not in a],
                         removed=[format_mhz(hz) for hz in a if hz not in b]))

    guarded("The lockout list", lockouts)
    out.hit_counts = guarded("The hit counts", lambda: sum(
        x.hit_count(was) != y.hit_count(now) for was, now in heard), 0)
    return out


_NOUNS = {"Channels": "channel", "Trunking systems": "trunking system", "Talkgroups": "talkgroup",
          "Search objects": "search object", "Sweepers": "sweeper", "Lockout list": "lockout"}


def summary_line(changes: Changes) -> str:
    """"3 channels changed, 1 talkgroup added ..."."""
    parts: List[str] = []

    def count(n: int, noun: str, verb: str) -> None:
        if n:
            parts.append(f"{n} {noun}{'' if n == 1 else 's'} {verb}")

    for g in changes.groups:
        if g.title == "Settings":
            count(len(g.changed), "setting", "changed")
            continue
        noun = _NOUNS.get(g.title, g.title)
        count(len(g.added), noun, "added")
        count(len(g.removed), noun, "removed")
        count(len(g.moved), noun, "moved")
        count(len(g.changed), noun, "changed")
    count(changes.hit_counts, "hit count", "changed")
    return ", ".join(parts) if parts else "No settings or objects differ (only bytes the app does not interpret)"
