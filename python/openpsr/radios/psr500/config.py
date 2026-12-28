# SPDX-License-Identifier: GPL-3.0-or-later
"""An image's settings and objects as plain data, for editing as JSON.

`dump` gives every mapped setting and object. `apply` writes an edited copy back
into an image: it is sparse (a missing section, object or field is left alone),
it only changes objects that are already there (adding and deleting are separate
operations), it refuses values that the editors do not offer, and the codecs keep every byte they do not map. Applying an unedited
dump changes nothing.
"""
from __future__ import annotations

import dataclasses
from typing import Dict, List

from .checks import write_blockers
from .conventional import BACKLIGHT, CTCSS_TONES, DCS_CODES, DELAY_TENTHS, SQUELCH_TYPES
from .image import Image
from .rules import table_for_type

FORMAT, VERSION = "openpsr-config", 1

# (section, the image's list of object numbers, get, set, what one is called)
_OBJECTS = (
    ("systems", "trunk_systems", "get_trunk_system", "set_trunk_system", "trunking system"),
    ("channels", None, "get_conventional", "set_conventional", "conventional channel"),
    ("talkgroups", "talkgroups", "get_talkgroup", "set_talkgroup", "talkgroup"),
    ("searches", "search_objects", "get_search_object", "set_search_object", "search object"),
    ("sweepers", "sweepers", "get_sweeper", "set_sweeper", "sweeper"),
)
_READ_ONLY = ("battery_thresholds", "type")


class ConfigError(ValueError):
    pass


def _plain(value):
    if dataclasses.is_dataclass(value):
        return {f.name: _plain(getattr(value, f.name)) for f in dataclasses.fields(value)}
    if isinstance(value, (set, frozenset)):
        return sorted(value)
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def _numbers(image: Image, lister) -> List[int]:
    return list(getattr(image, lister)()) if lister else image.used_indices()


def dump(image: Image) -> dict:
    doc = dict(format=FORMAT, version=VERSION, general=_plain(image.get_general()),
               advanced=_plain(image.get_advanced()), lockouts_hz=list(image.get_lockouts()))
    for section, lister, get, _, _ in _OBJECTS:
        doc[section] = {str(n): _plain(getattr(image, get)(n)) for n in _numbers(image, lister)}
    return doc


def _kind(value) -> str:
    return {bool: "true or false", int: "a whole number", float: "a number", str: "text",
            list: "a list", dict: "an object"}.get(type(value), type(value).__name__)


def _coerce(old, new, path: str):
    """`new` (from JSON) in the type that `old` (from the codec) has. Types are checked
    strictly: a codec would happily read the text "no" as a checked box."""
    def wrong(expected):
        raise ConfigError(f"{path}: expected {expected}, got {new!r}")
    if old is None:
        if new is None or (isinstance(new, int) and not isinstance(new, bool)) or isinstance(new, list):
            return new
        wrong("nothing, a number or a list")
    if isinstance(old, bool):
        return new if isinstance(new, bool) else wrong("true or false")
    if isinstance(old, int):
        return new if isinstance(new, int) and not isinstance(new, bool) else wrong("a whole number")
    if isinstance(old, float):
        return float(new) if isinstance(new, (int, float)) and not isinstance(new, bool) else wrong("a number")
    if isinstance(old, str):
        return new if isinstance(new, str) else wrong("text")
    if new is None:
        return None  # a table area that a system type does not have
    if isinstance(old, (set, frozenset)):
        if not isinstance(new, list):
            wrong("a list")
        return frozenset(_coerce(0, v, f"{path}[{i}]") for i, v in enumerate(new))
    if isinstance(old, (list, tuple)):
        if not isinstance(new, list):
            wrong("a list")
        template = lambda i: old[i] if i < len(old) else old[0] if old else 0  # noqa: E731
        return [_coerce(template(i), v, f"{path}[{i}]") for i, v in enumerate(new)]
    if isinstance(old, dict):
        if not isinstance(new, dict):
            wrong("an object")
        unknown = [k for k in new if k not in old]
        if unknown:
            raise ConfigError(f"{path}: unknown field(s): {', '.join(unknown)}")
        return {**old, **{k: _coerce(old[k], v, f"{path}.{k}") for k, v in new.items()}}
    raise ConfigError(f"{path}: cannot be set")


def _merge(current, edit, path: str):
    """The dataclass `current` with the fields of `edit` put in."""
    if not isinstance(edit, dict):
        raise ConfigError(f"{path}: expected an object")
    names = {f.name for f in dataclasses.fields(current)}
    unknown = [k for k in edit if k not in names]
    if unknown:
        raise ConfigError(f"{path}: unknown field(s): {', '.join(unknown)}")
    changes = {}
    for key, value in edit.items():
        old = getattr(current, key)
        if key in _READ_ONLY:
            if value != _plain(old):
                raise ConfigError(f"{path}.{key}: cannot be changed")
            continue
        new = _coerce(old, value, f"{path}.{key}")
        if new != old:
            changes[key] = new
    return dataclasses.replace(current, **changes), changes


def _check_offered(new, changes: Dict[str, object], path: str) -> None:
    """Refuses a changed value that fits its bytes but that no editor offers. The codecs keep such a value
    when an image already holds one, so one that is not being changed is left alone."""
    def refuse(name, allowed):
        raise ConfigError(f"{path}.{name}: {getattr(new, name)!r} is not {allowed}")
    if "delay_tenths" in changes and new.delay_tenths not in DELAY_TENTHS:
        refuse("delay_tenths", "a delay time (5 to 250 in steps of 5, which is 0.5 to 25 s)")
    if "backlight" in changes and not 0 <= new.backlight < len(BACKLIGHT):
        refuse("backlight", f"a backlight setting (0 to {len(BACKLIGHT) - 1})")
    if "squelch_type" in changes and not 0 <= new.squelch_type < len(SQUELCH_TYPES):
        refuse("squelch_type", f"a squelch type (0 to {len(SQUELCH_TYPES) - 1}: {', '.join(SQUELCH_TYPES)})")
    if "squelch_type" in changes or "squelch_value" in changes:
        top = {1: len(CTCSS_TONES) - 1, 2: len(DCS_CODES) - 1, 3: 0xFFF}.get(new.squelch_type)
        if top is not None and not 0 <= new.squelch_value <= top:
            refuse("squelch_value", f"a {SQUELCH_TYPES[new.squelch_type]} value (0 to {top})")
    for name, top in (("cc_dwell", 200), ("roam_low", 99), ("roam_high", 99)):
        if changes.get(name) is not None and not 0 <= getattr(new, name) <= top:
            refuse(name, f"in the range 0 to {top}")


def apply(image: Image, doc: dict) -> List[str]:
    """Apply `doc` to `image` in place and return the names of what changed. Nothing
    is changed if any part is refused (ConfigError)."""
    if not isinstance(doc, dict) or doc.get("format") != FORMAT or doc.get("version") != VERSION:
        raise ConfigError(f"not an {FORMAT} version {VERSION} file")
    known = {"format", "version", "general", "advanced", "lockouts_hz", *(o[0] for o in _OBJECTS)}
    unknown = [k for k in doc if k not in known]
    if unknown:
        raise ConfigError(f"unknown section(s): {', '.join(unknown)}")
    work = Image(image.tobytes())
    changed: List[str] = []

    def put(path, action):
        try:
            action()
        except ConfigError:
            raise
        except (ValueError, TypeError, KeyError, IndexError) as e:
            raise ConfigError(f"{path}: {e}") from None
        changed.append(path)

    for section in ("general", "advanced"):
        if section in doc:
            new, changes = _merge(getattr(work, f"get_{section}")(), doc[section], section)
            if changes:
                put(section, lambda: getattr(work, f"set_{section}")(new))
    if "lockouts_hz" in doc:
        wanted = _coerce([0], doc["lockouts_hz"], "lockouts_hz")
        if wanted != list(work.get_lockouts()):
            put("lockouts_hz", lambda: work.set_lockouts(wanted))
    for section, lister, get, set_, what in _OBJECTS:
        entries: Dict[str, dict] = doc.get(section, {})
        if not isinstance(entries, dict):
            raise ConfigError(f"{section}: expected an object keyed by object number")
        present = set(_numbers(work, lister))
        for key, edit in entries.items():
            path = f"{section}.{key}"
            if not (key.isascii() and key.isdigit()) or int(key) not in present:
                raise ConfigError(f"{path}: there is no {what} {key} in this image")
            n = int(key)
            new, changes = _merge(getattr(work, get)(n), edit, path)
            if not changes:
                continue
            _check_offered(new, changes, path)
            if section == "systems" and "system_type" in changes and "trunking_table" not in changes:
                new = dataclasses.replace(new, trunking_table=table_for_type(new.system_type, new.trunking_table))
            put(path, lambda: getattr(work, set_)(n, new))

    introduced = [f for f in write_blockers(work.tobytes()) if f not in write_blockers(image.tobytes())]
    if introduced:
        raise ConfigError("that would break the image: " + "; ".join(introduced))
    image.data[:] = work.data
    return changed
