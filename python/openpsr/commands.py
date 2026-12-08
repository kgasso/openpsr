# SPDX-License-Identifier: GPL-3.0-or-later
"""The command line's editing commands. Each reads an image file, never changes it,
and writes the result to a new file; nothing here talks to a scanner."""
from __future__ import annotations

import dataclasses
import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

from .radios.psr500 import config, rules, scanlists, tgcsv, welcome
from .radios.psr500 import trunking as trunk
from .radios.psr500.conventional import FREQ_STEP_HZ
from .radios.psr500.gr5 import Gr5Error, is_gr5, read_gr5
from .radios.psr500.image import Image, ImageError, validate
from .radios.psr500.objects import (copy_talkgroups, default_conventional, default_trunk_system, move_talkgroups,
                                   renumber_talkgroups,
                                   transfer_objects)
from .radios.psr500.search import default_limit_search, default_service_search, default_sweeper

KINDS = ("channel", "talkgroup", "system", "limit-search", "service-search", "sweeper")


class Refused(Exception):
    """The command cannot be done; the message says why."""


def object_kinds(image: Image) -> dict:
    """{object number: "channel" | "talkgroup" | "system" | "search" | "sweeper"} (chains by their head)."""
    out = {}
    for kind, numbers in (("channel", image.used_indices()), ("talkgroup", image.talkgroups()),
                          ("system", image.trunk_systems()), ("search", image.search_objects()),
                          ("sweeper", image.sweepers())):
        out.update({n: kind for n in numbers})
    return out


def _kind_of(image: Image, n: int) -> str:
    kind = object_kinds(image).get(n)
    if kind is None:
        raise Refused(f"there is no object {n} (for systems, searches and sweepers give the first object's number)")
    return kind


def _load(path: str) -> Image:
    try:
        return Image.load(path)
    except (ImageError, OSError) as e:
        raise Refused(f"{path}: {e}") from None


def _save(a, image: Image, original: bytes) -> None:
    changed = sum(x != y for x, y in zip(original, image.data))
    (image.save_stream if a.stream else image.save)(a.out)
    print(f"{changed} byte(s) changed -> {a.out}")


def _edit(change):
    """A command that changes a copy of the image `a.file` and writes it to `a.out`."""
    def run(a) -> int:
        try:
            if Path(a.out).resolve() == Path(a.file).resolve():
                raise Refused("refusing to overwrite the input image; choose a different --out")
            image = _load(a.file)
            original = image.tobytes()
            change(a, image)
            _save(a, image, original)
        except (Refused, ValueError, OSError) as e:
            print(f"nothing written: {e}")
            return 1
        return 0
    return run


def _read(show):
    """A command that only reads the image `a.file`."""
    def run(a) -> int:
        try:
            show(a, _load(a.file))
        except (Refused, ValueError, OSError) as e:
            print(e)
            return 1
        return 0
    return run


def _frequency(text: str) -> int:
    try:
        hz = Decimal(text) * 1_000_000
    except InvalidOperation:
        raise Refused(f"bad frequency {text!r}") from None
    if hz != hz.to_integral_value() or int(hz) % FREQ_STEP_HZ:
        raise Refused(f"frequency {text!r} MHz is not a multiple of {FREQ_STEP_HZ} Hz")
    return int(hz)


def _system_type(text: str) -> int:
    for i, name in enumerate(trunk.SYSTEM_TYPES):
        if text.strip().lower() in (str(i), name.lower()):
            return i
    raise Refused(f"unknown system type {text!r} (one of {', '.join(trunk.SYSTEM_TYPES)})")


def _named(obj, name):
    return obj if name is None else dataclasses.replace(obj, tag=name)


# ------------------------------------------------------------ objects

def _add(a, image: Image) -> None:
    allowed = {"channel": ("freq",), "talkgroup": ("system", "id", "wildcard"), "system": ("type",),
               "limit-search": ("low", "high"), "service-search": (), "sweeper": ()}[a.kind]
    stray = [f"--{k}" for k in ("freq", "system", "id", "wildcard", "type", "low", "high")
             if getattr(a, k) not in (None, False) and k not in allowed]
    if stray:
        raise Refused(f"{', '.join(stray)} does not apply to a {a.kind}")
    if a.kind == "channel":
        if a.freq is None:
            raise Refused("a new channel needs --freq")
        n = image.add_conventional(_named(dataclasses.replace(default_conventional(), frequency_hz=_frequency(a.freq)),
                                          a.name))
    elif a.kind == "talkgroup":
        if a.system is None or (a.id is None) == (not a.wildcard):
            raise Refused("a new talkgroup needs --system and either --id or --wildcard")
        head = image.get_trunk_system(a.system)
        tg = image.default_talkgroup(a.system)
        if a.wildcard:
            tg = dataclasses.replace(tg, wildcard=True, tag="WILDCARD")
        else:
            row = tgcsv.build_rows([[a.id]], ["id"], head.system_type)[0]
            if row.errors:
                raise Refused(row.errors[0])
            tg = dataclasses.replace(tg, **row.patch)
        n = image.add_talkgroup(_named(tg, a.name))
    elif a.kind == "system":
        n = image.add_trunk_system(default_trunk_system())
        system = image.get_trunk_system(n)
        if a.type is not None:
            system = rules.with_system_type(system, _system_type(a.type))
        image.set_trunk_system(n, _named(system, a.name))
    elif a.kind == "limit-search":
        search = default_limit_search()
        if a.low is not None:
            search = dataclasses.replace(search, low_hz=_frequency(a.low))
        if a.high is not None:
            search = dataclasses.replace(search, high_hz=_frequency(a.high))
        n = image.add_search_object(_named(search, a.name))
    elif a.kind == "service-search":
        n = image.add_search_object(_named(default_service_search(), a.name))
    else:
        n = image.add_sweeper(_named(default_sweeper(), a.name))
    print(f"added {a.kind} {n}")


def _delete(a, image: Image) -> None:
    kinds = {n: _kind_of(image, n) for n in a.objects}
    systems = [n for n, k in kinds.items() if k == "system"]
    # a system takes its talkgroups with it
    with_system = {i for i in image.talkgroups() if image.get_talkgroup(i).system_index in systems}
    for n, kind in kinds.items():
        if n in with_system:
            continue
        {"channel": image.delete_conventional, "talkgroup": image.delete_talkgroup,
         "system": image.delete_trunk_system, "search": image.delete_search_object,
         "sweeper": image.delete_sweeper}[kind](n)
        print(f"deleted {kind} {n}")
    if with_system:
        print(f"deleted {len(with_system)} talkgroup(s) belonging to deleted systems")


def _duplicate(a, image: Image) -> None:
    # all are looked up first, and copies are made in object order, as in the web app
    kinds = {n: _kind_of(image, n) for n in sorted(set(a.objects))}
    for n, kind in kinds.items():
        made = {"channel": image.duplicate_conventional, "talkgroup": image.duplicate_talkgroup,
                "system": image.duplicate_trunk_system, "search": image.duplicate_search_object,
                "sweeper": image.duplicate_sweeper}[kind](n)
        print(f"duplicated {kind} {n} as {made}")
    if "system" in kinds.values():
        print("a duplicated system's talkgroups are not copied (see tg-copy)")


def _move(a, image: Image) -> None:
    kind = _kind_of(image, a.object)
    if a.by < 1:
        raise Refused("--by must be 1 or more")
    n = a.object
    for done in range(a.by):
        other = image.move_object(n, -1 if a.direction == "up" else 1)
        if other is None:
            end = "first" if a.direction == "up" else "last"
            raise Refused(f"{kind} {a.object} is already the {end}" if done == 0 else
                          f"{kind} {a.object} can only move {done} place(s) {a.direction}")
        n = other
    print(f"{kind} {a.object} is now object {n}")


def _scanlist(a, image: Image) -> None:
    if a.names and a.action == "move":
        raise Refused("--names applies to copy and swap")
    changed = scanlists.apply_list_action(image, a.action, a.first, a.second, a.names)
    print(f"{changed} object(s) changed scan lists")


def _welcome(a, image: Image) -> None:
    g = image.get_general()
    lines = welcome.align_all(g.welcome, a.align)
    if lines != list(g.welcome):
        image.set_general(dataclasses.replace(g, welcome=lines))
    for line in lines:
        print(f"  |{line:<16s}|")


_GR5_NOTE = ("Note: this is an ARC500 file. Only its channels, trunking systems, talkgroups, searches and\n"
             "sweepers are read, not its settings. ARC500 does not save everything, so check what you copy:\n"
             "some frequencies are rounded down, delay off can be saved as on, and some search band choices\n"
             "are lost.")


def _source(path: str) -> Image:
    """The file `copy-from` copies from: an image, or an ARC500 .gr5 file."""
    try:
        data = Path(path).read_bytes()
    except OSError as e:
        raise Refused(f"{path}: {e}") from None
    if is_gr5(data):
        try:
            read = read_gr5(data)
        except Gr5Error as e:
            raise Refused(f"{path}: {e}") from None
        print(_GR5_NOTE)
        for line in read.skipped:
            print(f"left out, {line}")
        return Image(read.image)
    source = _load(path)
    problems = validate(source.data)
    if problems:
        raise Refused(f"{path}: {'; '.join(problems)}")
    return source


def _chosen(wanted, every) -> list:
    """The object numbers of one option: sorted, with "all" meaning every one the source has."""
    if not wanted:
        return []
    if any(str(n).lower() == "all" for n in wanted):
        return list(every)
    try:
        return sorted({int(n) for n in wanted})
    except ValueError:
        raise Refused(f"object numbers or all, not {' '.join(wanted)!r}") from None


def _copy_from(a, image: Image) -> None:
    source = _source(a.source)
    if not (a.channels or a.systems or a.talkgroups or a.searches or a.sweepers):
        raise Refused("give --channels, --systems, --talkgroups, --searches or --sweepers")
    if bool(a.talkgroups) != (a.into is not None):
        raise Refused("--talkgroups and --into go together")
    channels = _chosen(a.channels, source.used_indices())
    systems = _chosen(a.systems, source.trunk_systems())
    talkgroups = _chosen(a.talkgroups, source.talkgroups())
    searches = _chosen(a.searches, source.search_objects())
    sweepers = _chosen(a.sweepers, source.sweepers())
    made = transfer_objects(image.tobytes(), source.tobytes(), channels, systems,
                            [(talkgroups, a.into)] if talkgroups else [], searches, sweepers)
    image.data[:] = made.image
    for old, new in zip(channels, made.channels):
        print(f"copied channel {old} as {new}")
    for old, new, own in made.systems:
        print(f"copied system {old} as {new}, with {len(own)} talkgroup(s)")
    for old, new in zip(talkgroups, made.talkgroups):
        print(f"copied talkgroup {old} into system {a.into} as {new}")
    for old, new in zip(searches, made.searches):
        print(f"copied search {old} as {new}")
    for old, new in zip(sweepers, made.sweepers):
        print(f"copied sweeper {old} as {new}")


def _clear_hits(a, image: Image) -> None:
    if bool(a.objects) == a.all:
        raise Refused("give object numbers, or --all")
    numbers = a.objects or [n for n, k in object_kinds(image).items() if k != "system"]
    image.clear_hit_counts(numbers)
    print(f"cleared the hit counts of {len(numbers)} object(s)")


def _tg_copy(a, image: Image) -> None:
    image.data[:], made = copy_talkgroups(image.tobytes(), a.objects, a.to)
    print(f"copied to system {a.to} as {', '.join(map(str, made))}")


def _tg_move(a, image: Image) -> None:
    image.data[:] = move_talkgroups(image.tobytes(), a.objects, a.to)
    print(f"moved {len(a.objects)} talkgroup(s) to system {a.to}")


def _tg_renumber(a, image: Image) -> None:
    image.data[:], made = renumber_talkgroups(image.tobytes(), a.objects, a.first)
    print(f"now objects {', '.join(map(str, made))}")


def _preset(a, image: Image) -> None:
    system = image.get_trunk_system(a.system)
    if not rules.system_enables(system.system_type).tables[2] or system.custom_tables is None:
        raise Refused(f"a {trunk.SYSTEM_TYPES[system.system_type]} system has no custom trunking table")
    image.set_trunk_system(a.system, dataclasses.replace(system, trunking_table=2,
                                                         custom_tables=rules.TABLE_PRESETS[a.preset]()))
    print(f"system {a.system} now uses a custom table: {a.preset}")


def _duplicate_groups(image: Image, system):
    """[(system, [object numbers])] for one system, or for all."""
    if system is not None:
        image.get_trunk_system(system)
    talkgroups = [(i, image.get_talkgroup(i)) for i in image.talkgroups()]
    out = []
    for head in [system] if system is not None else image.trunk_systems():
        mine = [(i, t) for i, t in talkgroups if t.system_index == head]
        out += [(head, group) for group in rules.find_duplicates(mine)]
    return out


def _print_groups(image: Image, groups) -> None:
    for head, group in groups:
        first = image.get_talkgroup(group[0])
        what = "wildcard" if first.wildcard else f"ID {first.talkgroup_id}"
        print(f"system {head}: {what} appears in objects {', '.join(map(str, group))}")
    if not groups:
        print("No duplicate talkgroups.")


def cmd_duplicates(a) -> int:
    if not a.delete:
        return _read(lambda a, image: _print_groups(image, _duplicate_groups(image, a.system)))(a)
    if a.out is None:
        print("nothing written: --delete needs --out")
        return 1

    def remove(a, image):
        groups = _duplicate_groups(image, a.system)
        _print_groups(image, groups)
        extra = rules.extra_copies(g for _, g in groups)
        for n in extra:
            image.delete_talkgroup(n)
        print(f"deleted {len(extra)} extra cop{'y' if len(extra) == 1 else 'ies'}, keeping the first of each")
    return _edit(remove)(a)


# ------------------------------------------------------------ files

def _convert(a, image: Image) -> None:
    pass  # loading and saving is the conversion


def _tg_export(a, image: Image) -> None:
    text = tgcsv.export_talkgroups_csv(image, a.system)
    if a.out:
        Path(a.out).write_bytes(text.encode("utf-8"))
        print(f"exported {text.count(chr(10)) - 1} talkgroup(s) -> {a.out}")
    else:
        sys.stdout.write(text.replace("\r\n", "\n"))


def _tg_import(a, image: Image) -> None:
    text = Path(a.csv).read_text(encoding="utf-8-sig")
    done = tgcsv.import_talkgroups_csv(image, a.system, text, skip_repeats=not a.keep_repeats, skip_bad=a.skip_bad)
    for message in done.warnings + done.bad:
        print(message)
    print(f"{len(done.added)} talkgroup(s) added, {len(done.repeats)} skipped as already there, "
          f"{len(done.bad)} left out as bad")


def _dump(a, image: Image) -> None:
    text = json.dumps(config.dump(image), indent=1)
    if a.out:
        Path(a.out).write_text(text + "\n", encoding="utf-8")
        print(f"wrote {a.out}")
    else:
        print(text)


def _apply(a, image: Image) -> None:
    try:
        doc = json.loads(Path(a.json).read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as e:
        raise Refused(f"{a.json} is not valid JSON: {e}") from None
    changed = config.apply(image, doc)
    print(f"changed: {', '.join(changed) if changed else 'nothing'}")


# ------------------------------------------------------------ arguments

def register(sub) -> None:
    """Add the editing commands to the parser's subcommands."""
    def command(name, help_, run):
        p = sub.add_parser(name, help=help_)
        p.add_argument("file", help="source image (never modified)")
        p.set_defaults(func=run)
        return p

    def editing(name, help_, change):
        p = command(name, help_, _edit(change))
        output(p, required=True)
        return p

    def output(p, required):
        p.add_argument("-o", "--out", required=required, help="new image to write")
        p.add_argument("--psredit", dest="stream", action="store_true",
                       help="write a PSREdit500-compatible .bin instead of a plain image")

    p = editing("add", "add a channel, talkgroup, system, search or sweeper", _add)
    p.add_argument("kind", choices=KINDS)
    p.add_argument("--name", help="alpha tag, up to 16 characters")
    p.add_argument("--freq", help="channel frequency in MHz")
    p.add_argument("--system", type=int, help="talkgroup: the system's object number")
    p.add_argument("--id", help="talkgroup ID (decimal, or the system's own format)")
    p.add_argument("--wildcard", action="store_true", help="talkgroup: make a wildcard")
    p.add_argument("--type", help="system type, by name or number")
    p.add_argument("--low", help="limit search: low frequency in MHz")
    p.add_argument("--high", help="limit search: high frequency in MHz")
    p = editing("delete", "delete objects (a system takes its talkgroups)", _delete)
    p.add_argument("objects", type=int, nargs="+")
    p = editing("duplicate", "duplicate objects", _duplicate)
    p.add_argument("objects", type=int, nargs="+")
    p = editing("move", "move a channel or talkgroup up or down in object order", _move)
    p.add_argument("object", type=int)
    p.add_argument("direction", choices=("up", "down"))
    p.add_argument("--by", type=int, default=1, help="how many places (default 1)")
    p = editing("scanlist", "copy, move or swap whole scan lists", _scanlist)
    p.add_argument("action", choices=scanlists.ACTIONS)
    p.add_argument("first", type=int, help="the list to act on, 1-20")
    p.add_argument("second", type=int, help="the other list, 1-20")
    p.add_argument("--names", action="store_true", help="copy or swap the list names too")
    p = editing("welcome", "align the welcome text", _welcome)
    p.add_argument("align", choices=welcome.ALIGNS)
    p = editing("copy-from", "copy objects from a second image file or an ARC500 .gr5 file", _copy_from)
    p.add_argument("source", help="the file to copy from (never modified)")
    p.add_argument("--channels", nargs="+", metavar="N", help="channels of SOURCE, or all")
    p.add_argument("--systems", nargs="+", metavar="N", help="trunking systems of SOURCE with their talkgroups, or all")
    p.add_argument("--talkgroups", nargs="+", metavar="N", help="talkgroups of SOURCE (needs --into), or all")
    p.add_argument("--searches", nargs="+", metavar="N", help="limit and service searches of SOURCE, or all")
    p.add_argument("--sweepers", nargs="+", metavar="N", help="sweepers of SOURCE, or all")
    p.add_argument("--into", type=int, metavar="SYSTEM", help="the system of FILE that gets the --talkgroups")
    p = editing("clear-hits", "reset hit counts to 0", _clear_hits)
    p.add_argument("objects", type=int, nargs="*")
    p.add_argument("--all", action="store_true", help="every object that has a count")
    for name, help_, change in (("tg-copy", "copy talkgroups to another system", _tg_copy),
                                ("tg-move", "move talkgroups to another system", _tg_move)):
        p = editing(name, help_, change)
        p.add_argument("objects", type=int, nargs="+")
        p.add_argument("--to", type=int, required=True, help="the target system's object number")
    p = editing("tg-renumber", "move talkgroups to consecutive object numbers", _tg_renumber)
    p.add_argument("objects", type=int, nargs="+")
    p.add_argument("--first", type=int, required=True, help="the first new object number")
    p = editing("preset", "give a system a preset custom trunking table", _preset)
    p.add_argument("system", type=int)
    p.add_argument("preset", choices=sorted(rules.TABLE_PRESETS))
    p = command("duplicates", "find talkgroups with the same ID and type in a system", cmd_duplicates)
    p.add_argument("--system", type=int, help="only this system")
    p.add_argument("--delete", action="store_true", help="delete all but the first of each (needs --out)")
    output(p, required=False)
    editing("convert", "rewrite an image as a plain image, or with --psredit as a PSREdit500 file", _convert)

    p = command("tg-export", "write one system's talkgroups to CSV", _read(_tg_export))
    p.add_argument("system", type=int)
    p.add_argument("-o", "--out", help="CSV file (default: stdout)")
    p = editing("tg-import", "add talkgroups to a system from CSV", _tg_import)
    p.add_argument("system", type=int)
    p.add_argument("csv")
    p.add_argument("--keep-repeats", action="store_true", help="also add IDs the system already has")
    p.add_argument("--skip-bad", action="store_true", help="leave out bad rows instead of stopping")
    p = command("dump", "write every setting and object as JSON", _read(_dump))
    p.add_argument("-o", "--out", help="JSON file (default: stdout)")
    p = editing("apply", "apply an edited JSON dump to an image", _apply)
    p.add_argument("json")
