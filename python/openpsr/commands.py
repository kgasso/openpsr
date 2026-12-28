# SPDX-License-Identifier: GPL-3.0-or-later
"""The command line's editing commands. Each reads an image file, never changes it,
and writes the result to a new file; nothing here talks to a scanner."""
from __future__ import annotations

import argparse
import dataclasses
import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

from .csvtext import parse_csv
from .radios.psr500 import config, csvimport, rrimport, rules, scanlists, tgcsv, welcome
from .radios.psr500 import trunking as trunk
from .radios.psr500.checks import image_faults
from .radios.psr500.conventional import FREQ_STEP_HZ
from .radios.psr500.general import general_checksum_ok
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


def check_out(out: str, source: str, force: bool) -> None:
    """Refuses an output file that is the image being read, or that is already there (unless `force`)."""
    if Path(out).resolve() == Path(source).resolve():
        raise Refused("refusing to overwrite the input image; choose a different --out")
    if Path(out).exists() and not force:
        raise Refused(f"{out} already exists; choose another --out or pass --force")


def note_odd(objects) -> None:
    """Says so when some exported objects hold a value that is no known setting (to stderr: the export may be on stdout)."""
    n = sum(1 for o in objects if rules.odd_values(o))
    if n:
        what = "1 holds a value that is not a known setting" if n == 1 else f"{n} hold values that are not known settings"
        print(f"Note: {what}, which a CSV import may refuse. See `openpsr check`.", file=sys.stderr)


def note_errors(image: Image) -> None:
    """Says so when what was saved could not be written to a scanner."""
    n = len(image_faults(image.tobytes()))
    if n:
        print(f"Note: this image cannot be written to a scanner until {'1 error is' if n == 1 else f'{n} errors are'} "
              "fixed. See `openpsr check`.", file=sys.stderr)


def _save(a, image: Image, original: bytes) -> None:
    changed = sum(x != y for x, y in zip(original, image.data))
    (image.save_stream if a.stream else image.save)(a.out)
    print(f"{changed} byte(s) changed -> {a.out}")
    note_errors(image)


def _edit(change):
    """A command that changes a copy of the image `a.file` and writes it to `a.out`."""
    def run(a) -> int:
        try:
            check_out(a.out, a.file, a.force)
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


def _repair_checksum(a, image: Image) -> None:
    if general_checksum_ok(image.data):
        raise Refused("the settings checksum is already right")
    image.repair_checksum()
    print("Settings checksum repaired. The settings are as they were; look them over with `openpsr general`,\n"
          "`openpsr advanced` and `openpsr search`, in case one was damaged.")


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
    if a.out:
        check_out(a.out, a.file, a.force)
    text = tgcsv.export_talkgroups_csv(image, a.system)
    if a.out:
        Path(a.out).write_bytes(text.encode("utf-8"))
        print(f"exported {text.count(chr(10)) - 1} talkgroup(s) -> {a.out}")
    else:
        sys.stdout.write(text.replace("\r\n", "\n"))
    note_odd(tg for tg in map(image.get_talkgroup, image.talkgroups()) if tg.system_index == a.system)


def _read_rows(path: str):
    rows = parse_csv(Path(path).read_text(encoding="utf-8-sig"))
    return rows


def _scan_list_arg(text):
    if text is None:
        return None
    t = text.strip().lower()
    if t in ("none", "0", "-"):
        return 0
    if t.isdigit() and 1 <= int(t) <= 20:
        return int(t)
    raise Refused(f"bad scan list {text!r} (1 to 20, or none)")


def _import_settings(a, kind: str, rows) -> csvimport.ImportSettings:
    """The settings a CSV import starts from: the format (detected unless --format), the
    columns as that format maps them, changed by --map, and the options."""
    if not rows:
        raise Refused("there are no rows in that file")
    s = csvimport.start_settings(kind, rows, None if a.format == "auto" else a.format)
    if a.no_header:
        s.header = False
    keys = {key for key, _, _ in csvimport.import_fields(kind)}
    header = list(rows[0])
    width = max(len(r) for r in rows)
    s.mapping = list(s.mapping) + [None] * (width - len(s.mapping))
    for item in a.map or []:
        column, sep, key = item.partition("=")
        column, key = column.strip(), key.strip()
        if not sep:
            raise Refused(f"--map {item!r}: write COLUMN=FIELD")
        if column.isdigit() and 1 <= int(column) <= width:
            c = int(column) - 1
        else:
            named = [i for i, h in enumerate(header) if csvimport.norm(h) == csvimport.norm(column)]
            if not named:
                raise Refused(f"--map {item!r}: no column is named {column!r} (or give its number, 1 to {width})")
            c = named[0]
            s.header = not a.no_header   # naming a column by its header says the first row is one
        if key.lower() in ("", "ignore", "none", "-"):
            s.mapping[c] = None
            continue
        if key not in keys:
            raise Refused(f"--map {item!r}: unknown field {key!r} (one of {', '.join(sorted(keys))}, or ignore)")
        s.mapping = [None if k == key else k for k in s.mapping]
        s.mapping[c] = key
    if a.keep_repeats:
        s.skip_repeats = False
    elif a.skip_repeats:
        s.skip_repeats = True
    s.scan_list = _scan_list_arg(a.scan_list)
    if kind == "channels":
        s.inputs, s.tx_tone = a.inputs, a.tx_tone
    else:
        s.skip_encrypted, s.skip_tdma = not a.keep_encrypted, not a.keep_tdma
    return s


def _tdma_note(rows, s: csvimport.ImportSettings) -> None:
    """Say so when every talkgroup in a RadioReference file is TDMA (P25 Phase 2)."""
    counts = csvimport.mode_counts(rows, s)
    if counts["total"] and counts["tdma"] == counts["total"]:
        print(f"All {counts['total']} talkgroups in that file are TDMA (P25 Phase 2), which the scanner cannot "
              + ("decode; none will be added (--keep-tdma adds them anyway)." if s.skip_tdma
                 else "decode: they will be added, but not heard."))


def _report(a, s: csvimport.ImportSettings, plan: csvimport.ImportPlan, noun: str) -> None:
    """Print what the import does, row by row where it is not a plain change; refuse rows
    with problems unless --skip-bad."""
    label = dict(csvimport.FORMATS)[s.format]
    used = [f"{i + 1}={k}" for i, k in enumerate(s.mapping) if k]
    print(f"read as {label}{' (detected)' if a.format == 'auto' else ''}; columns {' '.join(used) or '(none)'}")
    for r in plan.rows:
        if r.action == "bad":
            print(f"line {r.line}: {'; '.join(r.errors)}")
        elif r.action == "skip":
            print(f"line {r.line}: left out: {r.reason}")
        for w in r.warnings:
            print(f"line {r.line}: {w}")
    bad = sum(1 for r in plan.rows if r.action == "bad")
    if bad and not a.skip_bad:
        raise Refused(f"{bad} row(s) have problems; fix them, or use --skip-bad to leave them out")
    skipped = sum(1 for r in plan.rows if r.action == "skip")
    print(f"{len(plan.added)} {noun}(s) added, {len(plan.changed)} changed, {len(plan.deleted)} deleted, "
          f"{skipped} left out, {bad} with problems")


def _csv_import(a, image: Image) -> None:
    rows = _read_rows(a.csv)
    s = _import_settings(a, "channels", rows)
    plan = csvimport.plan_channel_csv(image.tobytes(), rows, s)
    _report(a, s, plan, "channel")
    if plan.image is not None:
        image.data[:] = plan.image
    print("Review with 'openpsr list', then 'openpsr upload' (a backup is taken first).")


def _tg_import(a, image: Image) -> None:
    rows = _read_rows(a.csv)
    s = _import_settings(a, "talkgroups", rows)
    if "id" not in s.mapping and "object" not in s.mapping:
        raise Refused("no column is a talkgroup ID; name one with --map COLUMN=id")
    _tdma_note(rows, s)
    plan = csvimport.plan_talkgroup_csv(image.tobytes(), a.system, rows, s)
    _report(a, s, plan, "talkgroup")
    if plan.image is not None:
        image.data[:] = plan.image


def _system_import(a, image: Image) -> None:
    read = rrimport.read_sites(Path(a.sites).read_text(encoding="utf-8-sig"))
    if read.problems:
        raise Refused(" ".join(read.problems))
    for site in read.sites:
        where = f"{site.rfss}." if site.rfss else ""
        print(f"site {where}{site.site_dec or '?'} (line {site.line}): "
              f"{site.description or site.county or '(no name)'}, {rrimport.usable_frequencies(site)} frequencies")
    sites = read.sites
    if a.site:
        # "7" is every site numbered 7; "2.7" is site 7 of RFSS or region 2
        wanted = {w.strip() for w in a.site}
        sites = [x for x in read.sites
                 if x.site_dec.lstrip("0") in {w.lstrip("0") for w in wanted}
                 or f"{x.rfss}.{x.site_dec.lstrip('0')}" in
                 {f"{r}.{s.lstrip('0')}" for r, dot, s in (w.partition(".") for w in wanted) if dot}]
        if not sites:
            raise Refused(f"no site numbered {', '.join(sorted(wanted))} in that file")
    if not sites:
        raise Refused("the file has no sites")
    nac = any(x.nac and x.nac.strip("0") for x in sites)
    system_type = _system_type(a.type) if a.type is not None else 3 if nac else 0
    if a.per_site and a.name is not None:
        raise Refused("--name names one combined system; with --per-site each system is named after its site")
    if system_type >= 4 and len(sites) != 1 and not a.per_site:
        raise Refused(f"a {trunk.SYSTEM_TYPES[system_type]} system numbers its channels by position: "
                      "choose one site with --site, or make one system for each site with --per-site")
    talkgroups = Path(a.talkgroups).read_text(encoding="utf-8-sig") if a.talkgroups else None
    if not a.per_site and not rrimport.uses_lcn_positions(system_type) and not rrimport.has_control_marks(sites):
        print("Note: that file marks no frequency as a control channel (with a c), so the frequencies go in in "
              "the file's order.")
    if talkgroups:
        tg_rows = parse_csv(talkgroups)
        if tg_rows:
            tg_settings = csvimport.start_settings("talkgroups", tg_rows)
            tg_settings.skip_tdma = not a.keep_tdma
            _tdma_note(tg_rows, tg_settings)
    options = dict(skip_encrypted=not a.keep_encrypted, skip_tdma=not a.keep_tdma,
                   scan_list=_scan_list_arg(a.scan_list) or 0)
    if a.per_site:
        made = rrimport.make_systems(image.tobytes(), system_type, sites, talkgroups,
                                     talkgroups_to=a.talkgroups_to, **options)
        if made.no_id:
            raise Refused("the talkgroups file has no talkgroup ID column")
        image.data[:] = made.image
        for head, name, freqs in zip(made.heads, made.names, made.frequencies):
            found = sum(1 for hz in freqs.frequencies_hz if hz)
            print(f"system {head} \"{name}\" ({trunk.SYSTEM_TYPES[system_type]}) with {found} frequencies"
                  + (f", {freqs.dropped} more did not fit in 32" if freqs.dropped else ""))
        print(f"{len(made.heads)} system(s) made")
        if talkgroups is not None:
            print(f"{made.added} talkgroup(s) added in all, {made.filtered} left out as encrypted or TDMA, "
                  f"{made.repeated} as repeats, {made.problems} with problems (counted for one system)")
        return
    name = (a.name if a.name is not None else rrimport.combined_system_name(sites))[:16]
    made = rrimport.make_system(image.tobytes(), name, system_type, sites, talkgroups, **options)
    if not any(made.frequencies.frequencies_hz):
        raise Refused("the chosen sites have no frequencies the scanner can use")
    if made.no_id:
        raise Refused("the talkgroups file has no talkgroup ID column")
    image.data[:] = made.image
    found = sum(1 for hz in made.frequencies.frequencies_hz if hz)
    print(f"system {made.head} \"{name}\" ({trunk.SYSTEM_TYPES[system_type]}) with {found} frequencies"
          + (f", {made.frequencies.dropped} more did not fit in 32" if made.frequencies.dropped else ""))
    if made.frequencies.dropped:
        print("A system missing its voice frequencies cannot follow calls: --per-site makes one system for each "
              "site and keeps every frequency.")
    if talkgroups is not None:
        print(f"{made.added} talkgroup(s) added, {made.filtered} left out as encrypted or TDMA, "
              f"{made.repeated} as repeats, {made.problems} with problems")


def _dump(a, image: Image) -> None:
    if a.out:
        check_out(a.out, a.file, a.force)
    text = json.dumps(config.dump(image), indent=1)
    if a.out:
        Path(a.out).write_text(text + "\n", encoding="utf-8")
        print(f"wrote {a.out}")
    else:
        print(text)
    note_errors(image)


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

    def forcing(p):
        p.add_argument("--force", action="store_true", help="overwrite an existing --out file (never the input)")

    def output(p, required):
        p.add_argument("-o", "--out", required=required, help="new image to write")
        forcing(p)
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
    editing("repair-checksum", "make a wrong settings checksum match the settings, so the image can be written",
            _repair_checksum)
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
    forcing(p)

    def csv_options(p, kind):
        p.add_argument("--format", default="auto", choices=["auto"] + [f for f, _ in csvimport.FORMATS],
                       help="how to read the file (default: worked out from its header)")
        p.add_argument("--map", action="append", metavar="COLUMN=FIELD",
                       help="read a column (its header or its number, from 1) as a field, or as ignore; repeat for more")
        p.add_argument("--no-header", action="store_true", help="the first row is data, not a header")
        repeats = p.add_mutually_exclusive_group()
        repeats.add_argument("--keep-repeats", action="store_true",
                             help="also add rows the scanner already has (the default for OpenPSR exports)")
        repeats.add_argument("--skip-repeats", action="store_true",
                             help="leave out rows the scanner already has (the default for other files)")
        p.add_argument("--scan-list", help=f"scan list for added {kind} with none in the file: 1 to 20, or none")
        p.add_argument("--skip-bad", action="store_true", help="leave out rows with problems instead of stopping")

    p = editing("import", "change, add and delete channels from a CSV (OpenPSR, RadioReference, CHIRP or any table)",
                _csv_import)
    p.add_argument("csv")
    csv_options(p, "channels")
    p.add_argument("--inputs", action="store_true", help="also add each row's repeater input as a channel")
    p.add_argument("--tx-tone", action="store_true",
                   help="CHIRP: use a transmit-only tone (Tone) as the receive tone")
    p.formatter_class = argparse.RawDescriptionHelpFormatter
    p.epilog = "fields:\n  " + "\n  ".join(f"{k:15} {label}" for k, label, _ in csvimport.CHANNEL_FIELDS)
    p = editing("tg-import", "change, add and delete a system's talkgroups from a CSV", _tg_import)
    p.add_argument("system", type=int)
    p.add_argument("csv")
    csv_options(p, "talkgroups")
    p.add_argument("--keep-encrypted", action="store_true",
                   help="RadioReference: also add talkgroups whose Mode says encrypted (E)")
    p.add_argument("--keep-tdma", action="store_true",
                   help="RadioReference: also add TDMA (P25 Phase 2) talkgroups, Mode T, which the scanner cannot decode")
    p.add_argument("--skip-tdma", action="store_true", help=argparse.SUPPRESS)  # the default; older scripts pass it
    p.formatter_class = argparse.RawDescriptionHelpFormatter
    p.epilog = "fields:\n  " + "\n  ".join(f"{k:15} {label}" for k, label, _ in csvimport.TALKGROUP_FIELDS)
    p = editing("system-import", "make a trunking system from a RadioReference sites file", _system_import)
    p.add_argument("sites", help="the system's sites CSV from RadioReference")
    p.add_argument("--talkgroups", help="a talkgroups CSV (RadioReference, an OpenPSR export or another table)")
    p.add_argument("--site", nargs="+",
                   help="only these sites, by Site Dec, or REGION.SITE (RFSS.SITE) when Site Dec repeats between "
                        "regions (default: all; EDACS and LTR need one, or --per-site)")
    p.add_argument("--type", help="system type, by name or number (default: P25 Auto when a site has a NAC, "
                                  "else Motorola 800/900)")
    p.add_argument("--name", help="system name, up to 16 characters (default: their county when all the sites share one, else the first site's description)")
    p.add_argument("--per-site", action="store_true",
                   help="make one system for each site (named after it), not one combined system; "
                        "the way to import a big multi-site system, and the only way for several EDACS or LTR sites")
    p.add_argument("--talkgroups-to", choices=["all", "first"], default="all",
                   help="with --per-site: give the talkgroups to every system, or to the first only (default all; "
                        "the scanner holds 1852 objects in all)")
    p.add_argument("--scan-list", help="scan list for the talkgroups with none in the file: 1 to 20, or none")
    p.add_argument("--keep-encrypted", action="store_true", help="also add encrypted talkgroups (Mode E)")
    p.add_argument("--keep-tdma", action="store_true",
                   help="also add TDMA (P25 Phase 2) talkgroups, Mode T, which the scanner cannot decode")
    p.add_argument("--skip-tdma", action="store_true", help=argparse.SUPPRESS)  # the default; older scripts pass it
    p = command("dump", "write every setting and object as JSON", _read(_dump))
    p.add_argument("-o", "--out", help="JSON file (default: stdout)")
    forcing(p)
    p = editing("apply", "apply an edited JSON dump to an image", _apply)
    p.add_argument("json")
