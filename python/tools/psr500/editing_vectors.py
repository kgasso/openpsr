# SPDX-License-Identifier: GPL-3.0-or-later
"""Vectors for what the editors do on top of the codecs: the problem list
(problems.json), whole scan list actions (scanlists.json), welcome text
alignment (welcome.json), the list of what a write changes (changes.json) and
copying between images (transfer.json).

Imported by gen_vectors.py. The expected answers are written out by hand and
asserted against the Python implementation. Images are built from the synthetic
header and records; searches and sweepers are put in with the Python codec.
"""
import dataclasses

from openpsr.radios.psr500.changes import describe_changes, summary_line
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.objects import (ObjectError, default_conventional, default_trunk_system,
                                         renumber_talkgroups, transfer_objects)
from openpsr.radios.psr500.problems import find_problems
from openpsr.radios.psr500.scanlists import apply_list_action, lists_after
from openpsr.radios.psr500.search import default_limit_search, default_service_search, default_sweeper
from openpsr.radios.psr500.trunking import IMAGE_SIZE, TABLE_OFFSET, table_entry
from openpsr.radios.psr500.welcome import align_all
from synthetic import TRUNK_SCENE, advanced_header, build_trunk_scene, general_header, raw_record, scene_image

from trunking_vectors import sparse


def with_header(image, header) -> bytes:
    out = bytearray(image)
    out[:len(header)] = header
    return bytes(out)


def stored(image) -> dict:
    """The object table and the objects it marks, without the header."""
    table = {i: table_entry(image, i) for i in range(1852) if table_entry(image, i) != 0xFFFF}
    return sparse(table, {i: bytes(image[0x1800 + 32 * i:0x1820 + 32 * i]) for i in table})


def channels(*records) -> bytes:
    return scene_image({i: 0x0FFF for i in range(len(records))}, dict(enumerate(records)))


def scene(systems=(), talkgroups=()) -> bytes:
    return scene_image(*build_trunk_scene(dict(systems=list(systems), talkgroups=list(talkgroups), conventional=[])))


def edited(*steps) -> bytes:
    """An empty memory with searches and sweepers added by the codec."""
    image = Image(with_header(scene_image({}, {}), general_header()))
    for step in steps:
        step(image)
    return image.tobytes()


# ------------------------------------------------------------------ problems

def problem_cases():
    good = general_header()
    stale = bytearray(good)
    stale[0x6FB] ^= 0xFF
    headers = dict(good=good, staleChecksum=bytes(stale), defaultListOff=general_header(patch={0x29A: 3}),
                   foreign=b"\x00\x00" + good[2:])
    empty = scene_image({}, {})

    motorola, edacs = TRUNK_SCENE["systems"]
    talkgroup = TRUNK_SCENE["talkgroups"][0]
    silent = dict(edacs, frequenciesHz=[0] * 32, tag="NO LCN")
    unlisted = dict(talkgroup, index=5, tag="UNHEARD", scanLists=[], systemIndex=edacs["head"])
    favorite = dict(talkgroup, index=6, tag="FAVORITE", scanLists=[], favorites=True, systemIndex=edacs["head"])
    orphan = dict(talkgroup, index=7, tag="LOST", scanLists=[], systemIndex=1500)
    homeless = [dict(talkgroup, index=7 + n, tag=f"HOMELESS {n + 1}", scanLists=[1], systemIndex=0xFFFF) for n in range(4)]
    wildcard = TRUNK_SCENE["talkgroups"][2]   # a wildcard in the first system
    # edacs-sized systems with a channel list and no talkgroups; chains of four objects each
    sites = [dict(edacs, head=1801 + k, chain=[1801 + k, 10 + 3 * k, 11 + 3 * k, 12 + 3 * k], tag=f"SITE {k + 1}")
             for k in range(4)]

    def backwards(image):
        image.add_search_object(dataclasses.replace(default_limit_search(), tag="BACKWARD", low_hz=155_000_000,
                                                    high_hz=150_000_000))

    def silent_service(image):
        image.add_search_object(dataclasses.replace(default_service_search(), tag="", enabled=[]))

    def silent_sweeper(image):
        image.add_sweeper(dataclasses.replace(default_sweeper(), tag="OFF", sweeper_type=0, all_bands=[]))

    def odd_search(image):
        image.add_search_object(dataclasses.replace(default_limit_search(), tag="ODD SEARCH", delay_tenths=7))

    def odd_sweeper(image):
        image.add_sweeper(dataclasses.replace(default_sweeper(), tag="ODD SWEEPER", delay_tenths=255))

    def p(severity, area, message):
        return dict(severity=severity, area=area, message=message)

    cases = [
        ("nothing to report", "good", empty, []),
        ("an unrecognized header is the only report", "foreign", channels(raw_record("", 0)),
         [p("error", "general", "Image check: header 00 00 does not match the PSR-500-family signature 01 05")]),
        ("stale general checksum", "staleChecksum", empty,
         [p("error", "general", "The settings checksum is wrong, so a setting may be damaged. Look over the General, "
                                "Scan lists, Weather and Advanced settings and the search lockouts, then repair the "
                                "checksum.")]),
        ("default scan list turned off", "defaultListOff", empty,
         [p("warning", "scanlists", "The default scan list (3) is not enabled.")]),
        ("channels without a frequency or a name", "good",
         channels(raw_record("NO FREQUENCY", 0), raw_record("", 146_520_000), raw_record("FINE", 147_000_000),
                  raw_record("", 151_031_250)),  # a tie at four decimals: rounded up
         [p("warning", "conventional", "Channel 0 has no frequency."),
          p("info", "conventional", "Channel 1 (146.5200 MHz) has no name."),
          p("info", "conventional", "Channel 3 (151.0313 MHz) has no name.")]),
        ("system with no channels and a talkgroup on no list", "good", scene([silent], [unlisted, favorite]),
         [p("warning", "trunking", 'System "NO LCN" has no control or voice channels (LCN list is empty).'),
          p("info", "trunking", 'Talkgroup "UNHEARD" is in no scan list, so it will not be scanned.')]),
        ("a talkgroup without its system is an error only", "good", scene([motorola], [talkgroup, orphan]),
         [p("error", "trunking", 'Talkgroup "LOST" (object 7) belongs to system 1500, which does not exist.')]),
        ("a talkgroup that belongs to no system is a warning, not an error", "good", scene([motorola], [talkgroup, homeless[0]]),
         [p("warning", "trunking", 'Talkgroup "HOMELESS 1" (object 7) is not assigned to a system. '
                                   "Assign it to a system, or delete it, on the Trunking tab.")]),
        ("more than three talkgroups with no system are summed up in one line", "good", scene([motorola], [talkgroup, *homeless]),
         [p("warning", "trunking", '4 talkgroups are not assigned to a system: "HOMELESS 1", "HOMELESS 2", '
                                   '"HOMELESS 3" and 1 more. Assign them to a system, or delete them, on the Trunking tab.')]),
        ("a system with no talkgroup at all is warned about; one holding only a wildcard is not", "good",
         scene([motorola, edacs], [wildcard]),
         [p("warning", "trunking", f'System "{edacs["tag"]}" has no talkgroups, so the scanner never tries it. '
                                   "Add a talkgroup (a wildcard will do).")]),
        ("a locked out system with no talkgroup is not warned about", "good",
         scene([motorola, dict(edacs, lockout=True)], [wildcard]), []),
        ("up to three systems with no talkgroup get a line each", "good", scene(sites[:3], []),
         [p("warning", "trunking", f'System "SITE {k}" has no talkgroups, so the scanner never tries it. '
                                   "Add a talkgroup (a wildcard will do).") for k in (1, 2, 3)]),
        ("more than three systems with no talkgroup are summed up in one line", "good", scene(sites, []),
         [p("warning", "trunking", '4 systems have no talkgroups, so the scanner never tries them: "SITE 1", "SITE 2", '
                                   '"SITE 3" and 1 more. Add a talkgroup (a wildcard will do).')]),
        ("searches and sweepers that find nothing", "good", edited(backwards, silent_service, silent_sweeper),
         [p("warning", "search", 'Limit search "BACKWARD" has its low frequency at or above its high frequency, '
                                 "so it searches nothing."),
          p("info", "search", 'Service search "object 2" has every group turned off, so it searches nothing.'),
          p("info", "sweepers", 'Sweeper "OFF" has every group turned off, so it sweeps nothing.')]),
        ("values that are no known setting", "good",
         channels(raw_record("ODD DELAY", delay=13), raw_record("DELAY OFF", flags_a=0x02, delay=13),
                  raw_record("TWO", mode_sq=0x83 | 6 << 4, flags_a=0x42 | 3 << 3)),
         [p("warning", "conventional", 'Channel 0 "ODD DELAY" holds a value that is not a known setting: delay 1.3 s. '
                                       "Choose a listed value on the Conventional tab."),
          p("warning", "conventional", 'Channel 2 "TWO" holds values that are not known settings: squelch type 6, '
                                       "backlight 3. Choose listed values on the Conventional tab.")]),
        ("the last tone, code and NAC are fine and the next ones are not", "good",
         channels(*(raw_record(f"SQ {n}", mode_sq=0x83 | kind << 4, sq_val=value) for n, (kind, value) in
                    enumerate([(1, 50), (2, 112), (3, 0xFFF), (4, 9999), (1, 51), (2, 113), (3, 0x1000)]))),
         [p("warning", "conventional", f'Channel {n} "SQ {n}" holds a value that is not a known setting: {value}. '
                                       "Choose a listed value on the Conventional tab.")
          for n, value in ((4, "CTCSS #51"), (5, "DCS #113"), (6, "NAC 1000"))]),
        ("more than three channels with odd values are summed up in one line", "good",
         channels(raw_record("", 146_520_000, delay=0), *(raw_record(f"ODD {n}", delay=1) for n in (1, 2, 3))),
         [p("info", "conventional", "Channel 0 (146.5200 MHz) has no name."),
          p("warning", "conventional", '4 channels hold values that are not known settings: 0, 1 "ODD 1", 2 "ODD 2" and '
                                       "1 more. Choose listed values on the Conventional tab.")]),
        ("a talkgroup's odd delay counts with the delay off too: its CSV carries it", "good",
         scene([motorola], [talkgroup, dict(talkgroup, index=5, tag="ODD TG", delayEnabled=False, delayTenths=13)]),
         [p("warning", "trunking", 'Talkgroup "ODD TG" (object 5) holds a value that is not a known setting: delay 1.3 s. '
                                   "Choose a listed value on the Trunking tab.")]),
        ("a search and a sweeper with an odd delay", "good", edited(odd_search, odd_sweeper),
         [p("warning", "search", 'Search "ODD SEARCH" holds a value that is not a known setting: delay 0.7 s. '
                                 "Choose a listed value on the Search tab."),
          p("warning", "sweepers", 'Sweeper "ODD SWEEPER" holds a value that is not a known setting: delay 25.5 s. '
                                   "Choose a listed value on the Sweepers tab.")]),
    ]
    out = []
    for name, header, image, expected in cases:
        full = with_header(image, headers[header])
        got = [dataclasses.asdict(x) for x in find_problems(full)]
        assert got == expected, (name, got)
        out.append(dict(name=name, header=header, **stored(full), problems=expected))
    return dict(headers={k: bytes(v).hex() for k, v in headers.items()}, cases=out)


# ---------------------------------------------------------------- scan lists

# (lists, action, a, b, lists afterwards)
LISTS = [
    ([1, 3], "copy", 1, 5, [1, 3, 5]),
    ([3], "copy", 1, 5, [3]),
    ([1, 3], "move", 1, 5, [3, 5]),
    ([1, 5], "move", 1, 5, [5]),
    ([1, 3], "swap", 1, 5, [3, 5]),
    ([3, 5], "swap", 1, 5, [1, 3]),
    ([1, 5], "swap", 1, 5, [1, 5]),
    ([3], "swap", 1, 5, [3]),
    ([16, 17], "swap", 16, 20, [17, 20]),
]


def scan_list_image() -> bytes:
    """One object of every scannable kind: channel 0 on lists 1 and 2, talkgroup 5 on list 1,
    a limit search on list 2 and a sweeper on list 20."""
    talkgroup = dict(TRUNK_SCENE["talkgroups"][0], index=5, scanLists=[1], systemIndex=TRUNK_SCENE["systems"][0]["head"])
    t, o = build_trunk_scene(dict(systems=[TRUNK_SCENE["systems"][0]], talkgroups=[talkgroup], conventional=[]))
    t[0], o[0] = 0x0FFF, dataclasses.replace(default_conventional(), tag="CHANNEL",
                                             scan_lists=frozenset([1, 2])).encode(bytes(32))
    image = Image(with_header(scene_image(t, o), general_header()))
    image.add_search_object(dataclasses.replace(default_limit_search(), tag="SEARCH", scan_lists=[2]))
    image.add_sweeper(dataclasses.replace(default_sweeper(), tag="SWEEP", scan_lists=[20]))
    return image.tobytes()


# channel 0, talkgroup 5, search 1, sweeper 3 -> their lists afterwards; {list: name} afterwards
ACTIONS = [
    ("copy list 1 to list 7", "copy", 1, 7, False, 2, [[1, 2, 7], [1, 7], [2], [20]],
     {1: "Scan List 01", 7: "Scan List 07"}),
    ("move list 1 to list 2", "move", 1, 2, False, 2, [[2], [2], [2], [20]], {}),
    ("swap lists 2 and 20 and their names", "swap", 2, 20, True, 3, [[1, 20], [1], [20], [2]],
     {2: "Scan List 20", 20: "Scan List 02"}),
    ("copy list 20 and its name to list 3", "copy", 20, 3, True, 1, [[1, 2], [1], [2], [3, 20]],
     {3: "Scan List 20", 20: "Scan List 20"}),
    ("swap two empty lists changes nothing", "swap", 8, 9, False, 0, [[1, 2], [1], [2], [20]], {}),
]


def scan_list_cases():
    for lists, action, a, b, after in LISTS:
        assert lists_after(lists, action, a, b) == after, (lists, action, a, b)
    base = scan_list_image()
    start = Image(base)
    search, sweeper = start.search_objects()[0], start.sweepers()[0]
    assert (start.used_indices(), start.talkgroups(), search, sweeper) == ([0], [5], 1, 3)
    cases = []
    for name, action, a, b, names, changed, lists, titles in ACTIONS:
        image = Image(base)
        assert apply_list_action(image, action, a, b, names) == changed, name
        got = [sorted(image.get_conventional(0).scan_lists), image.get_talkgroup(5).scan_lists,
               image.get_search_object(1).scan_lists, image.get_sweeper(3).scan_lists]
        assert got == lists, (name, got)
        for number, title in titles.items():
            assert image.get_general().scan_list_names[number - 1] == title, name
        diff = {str(i): f"{image.data[i]:02x}" for i in range(IMAGE_SIZE) if image.data[i] != base[i]}
        cases.append(dict(name=name, action=action, a=a, b=b, names=names, changed=changed,
                          lists=dict(zip(("0", "5", "1", "3"), lists)),
                          expectedDiff=diff))
    return dict(listsAfter=[dict(lists=l, action=x, a=a, b=b, after=after) for l, x, a, b, after in LISTS],
                header=base[:TABLE_OFFSET].hex(), **stored(base), cases=cases)


# ------------------------------------------------------------------- welcome

FACTORY = ["- Welcome To -", "Object Oriented", "Digital Trunking", "RadioShack"]
WELCOME = [
    ("left strips the padding", ["   Hi", " - Welcome To -", "", "A B  "], "left", ["Hi", "- Welcome To -", "", "A B"]),
    ("center puts an odd space on the right", FACTORY, "center",
     [" - Welcome To -", "Object Oriented", "Digital Trunking", "   RadioShack"]),
    ("right", ["Hi", "Digital Trunking", "   ", ""], "right", [" " * 14 + "Hi", "Digital Trunking", "", ""]),
]


def welcome_cases():
    for name, lines, align, expected in WELCOME:
        assert align_all(lines, align) == expected, name
    return dict(cases=[dict(name=n, lines=l, align=a, expected=e) for n, l, a, e in WELCOME])


# ------------------------------------------------------------------- changes

def programmed(header) -> bytes:
    """Made-up programming: channels 0 and 1, a P25 system with talkgroups ALPHA and BRAVO, an EDACS
    system with one talkgroup, a limit search and a sweeper."""
    image = Image(with_header(scene_image({}, {}), header))
    for tag, hz in (("CH ONE", 151_000_000), ("CH TWO", 152_000_000)):
        image.add_conventional(dataclasses.replace(default_conventional(), tag=tag, frequency_hz=hz))
    p25 = image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="SYS A", system_type=3))
    edacs = image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="SYS E", system_type=4))
    for system, tag, ident in ((p25, "ALPHA", 100), (p25, "BRAVO", 200), (edacs, "ECHO", 100)):
        image.add_talkgroup(dataclasses.replace(image.default_talkgroup(system), tag=tag, talkgroup_id=ident))
    image.add_search_object(dataclasses.replace(default_limit_search(), tag="LIMIT A", low_hz=150_000_000,
                                                high_hz=155_000_000))
    image.add_sweeper(dataclasses.replace(default_sweeper(), tag="SWEEP A"))
    return image.tobytes()


def number_of(image: Image, tag: str) -> int:
    for n in image.talkgroups():
        if image.get_talkgroup(n).tag == tag:
            return n
    raise KeyError(tag)


def settings_edit(image):
    g = image.get_general()
    image.set_general(dataclasses.replace(g, welcome=["HELLO"] + list(g.welcome[1:]), key_beeps=False))
    image.set_advanced(dataclasses.replace(image.get_advanced(), alarm_length=9))


def channel_edit(image):
    image.set_conventional(0, dataclasses.replace(image.get_conventional(0), frequency_hz=151_015_625, mode=2,
                                                  lockout=True, scan_lists=frozenset([1, 3])))
    image.delete_conventional(1)   # its number is taken by the next channel added
    for tag, hz in (("NEW CH", 460_000_000), ("EXTRA", 470_000_000)):
        image.add_conventional(dataclasses.replace(default_conventional(), tag=tag, frequency_hz=hz))


def trunking_edit(image):
    p25 = max(image.trunk_systems())
    image.set_trunk_system(p25, dataclasses.replace(image.get_trunk_system(p25), cc_dwell=7))
    echo = number_of(image, "ECHO")
    image.set_talkgroup(echo, dataclasses.replace(image.get_talkgroup(echo), lockout=True))
    image.delete_talkgroup(number_of(image, "BRAVO"))
    image.add_talkgroup(dataclasses.replace(image.default_talkgroup(p25), tag="CHARLIE", talkgroup_id=300))
    image.add_talkgroup(dataclasses.replace(image.default_talkgroup(p25), tag="WILDCARD", wildcard=True))
    image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="SYS B"))


def other_edit(image):
    head = image.search_objects()[0]
    image.set_search_object(head, dataclasses.replace(image.get_search_object(head), high_hz=156_000_000))
    image.delete_sweeper(image.sweepers()[0])
    image.set_lockouts([155_000_000])
    image.data[0x1800 + 0x18] = 7   # channel 0 heard


def places_edit(image):
    """Single places in lists: a scan list name and switch, a Quick Text, a SAME entry, LCNs, a fleet block."""
    g = image.get_general()
    names, enabled, quick = list(g.scan_list_names), list(g.scan_list_enabled), list(g.quick_text)
    names[3], enabled[3], quick[9] = "Fire", True, "Zero"
    image.set_general(dataclasses.replace(g, scan_list_names=names, scan_list_enabled=enabled, quick_text=quick))
    a = image.get_advanced()
    entries = [dict(e) for e in a.same_entries]
    entries[0]["name"] = "HOME"
    image.set_advanced(dataclasses.replace(a, same_entries=entries))
    motorola = min(image.trunk_systems())   # "SYS M", added by `with_motorola`
    s = image.get_trunk_system(motorola)
    frequencies, blocks = list(s.frequencies_hz), list(s.fleet_custom)
    frequencies[0], frequencies[2], blocks[2] = 0, 851_037_500, 3
    image.set_trunk_system(motorola, dataclasses.replace(s, frequencies_hz=frequencies, fleet_custom=blocks))


def with_motorola(before: bytes) -> bytes:
    image = Image(before)
    image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="SYS M", system_type=0,
                                               frequencies_hz=[851_012_500] + [0] * 31))
    return image.tobytes()


def move_edit(image):
    """Channel 1 moves up past channel 0, and talkgroup BRAVO is renumbered. Hit counts travel with them,
    so only the two that really differ are counted: channel CH ONE and talkgroup ALPHA."""
    image.move_object(1, -1)
    bravo = number_of(image, "BRAVO")
    image.data[:], _ = renumber_talkgroups(image.tobytes(), [bravo], 40)
    for n in (1, number_of(image, "ALPHA")):
        image.data[0x1800 + 32 * n + 0x18] = 9


def group(title, added=(), removed=(), changed=(), moved=()):
    return dict(title=title, added=list(added), removed=list(removed), moved=list(moved), changed=list(changed))


CHANGES = [
    ("nothing differs", lambda image: None, [], 0,
     "No settings or objects differ (only bytes the app does not interpret)"),
    ("settings", settings_edit,
     [group("Settings", changed=[
         'General: Welcome line 1: " - Welcome To -" \u2192 "HELLO"',
         "General: Key Beeps: Yes \u2192 No",
         "Weather/Advanced: Alarm Length: 0 \u2192 9"])], 0,
     "3 settings changed"),
    ("channels changed, replaced and added", channel_edit,
     [group("Channels", added=["460.000 NEW CH", "470.000 EXTRA"], removed=["152.000 CH TWO"], changed=[
         "151.01563 CH ONE: Frequency: 151.000 \u2192 151.01563; Mode: AUTO \u2192 NFM; Scan Lists: 1 \u2192 1, 3; "
         "Lockout: No \u2192 Yes"])], 0,
     "2 channels added, 1 channel removed, 1 channel changed"),
    ("trunking systems and talkgroups", trunking_edit,
     [group("Trunking systems", added=["SYS B"], changed=["SYS A: Cc Dwell: 0 \u2192 7"]),
      group("Talkgroups", added=["300 CHARLIE (SYS A)", "Wildcard WILDCARD (SYS A)"], removed=["200 BRAVO (SYS A)"],
            changed=["100  (00-124) ECHO (SYS E): Lockout: No \u2192 Yes"])], 0,
     "1 trunking system added, 1 trunking system changed, 2 talkgroups added, 1 talkgroup removed, "
     "1 talkgroup changed"),
    ("searches, sweepers, lockouts and hit counts", other_edit,
     [group("Search objects", changed=["LIMIT A: High: 155.000 \u2192 156.000"]),
      group("Sweepers", removed=["SWEEP A"]), group("Lockout list", added=["155.000"])], 1,
     "1 search object changed, 1 sweeper removed, 1 lockout added, 1 hit count changed"),
    ("single places in lists", places_edit,
     [group("Settings", changed=[
         "General: Scan list 4 enabled: No \u2192 Yes",
         'General: Scan list 4 name: "Scan List 04" \u2192 "Fire"',
         'General: Quick Text 0: "Qtxt 0 $" \u2192 "Zero"',
         'Weather/Advanced: Same Entries #1 Name: "SAME 01" \u2192 "HOME"']),
      group("Trunking systems", changed=["SYS M: LCN 1: 851.0125 \u2192 none; LCN 3: none \u2192 851.0375; "
                                         "Fleet block B2: 0 \u2192 3"])], 0,
     "4 settings changed, 1 trunking system changed"),
    ("moved objects, and their hit counts", move_edit,
     [group("Channels", moved=["152.000 CH TWO: object 1 \u2192 0", "151.000 CH ONE: object 0 \u2192 1"]),
      group("Talkgroups", moved=["200 BRAVO (SYS A): object 3 \u2192 40"])], 2,
     "2 channels moved, 1 talkgroup moved, 2 hit counts changed"),
]


def change_cases():
    before = with_motorola(programmed(advanced_header()))
    cases = []
    for name, edit, groups, hits, summary in CHANGES:
        image = Image(before)
        edit(image)
        got = describe_changes(before, image.tobytes())
        assert [dataclasses.asdict(g) for g in got.groups] == groups, (name, [dataclasses.asdict(g) for g in got.groups])
        assert (got.hit_counts, got.notes, summary_line(got)) == (hits, [], summary), (name, got, summary_line(got))
        after = image.tobytes()
        cases.append(dict(name=name, after=dict(header=after[:TABLE_OFFSET].hex(), **stored(after)),
                          groups=groups, hitCounts=hits, summary=summary))
    return dict(before=dict(header=before[:TABLE_OFFSET].hex(), **stored(before)), cases=cases)


# ------------------------------------------------------------------ transfer

def transfer_source() -> bytes:
    """Channels 0 and 1, a P25 system with talkgroups 2 and 3, an EDACS system with talkgroup 4, a limit
    search at 5 and a sweeper at 7. Channel 0, talkgroup 2 and the search have hit counts."""
    image = Image(with_header(scene_image({}, {}), b"\x01\x05"))
    for tag, hz, lists in (("SRC ONE", 151_000_000, [3]), ("SRC TWO", 152_000_000, [1])):
        image.add_conventional(dataclasses.replace(default_conventional(), tag=tag, frequency_hz=hz,
                                                   scan_lists=frozenset(lists)))
    p25 = image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="P25 SYS", system_type=3))
    edacs = image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="EDACS SYS", system_type=4))
    for system, tag, ident in ((p25, "P ONE", 100), (p25, "P TWO", 200), (edacs, "E ONE", 300)):
        image.add_talkgroup(dataclasses.replace(image.default_talkgroup(system), tag=tag, talkgroup_id=ident))
    image.add_search_object(dataclasses.replace(default_limit_search(), tag="SRC SEARCH"))
    image.add_sweeper(dataclasses.replace(default_sweeper(), tag="SRC SWEEP"))
    for n in (0, 2, 5):
        image.data[0x1800 + 32 * n + 0x18] = 5
    return image.tobytes()


def transfer_destination() -> bytes:
    """Channel 0, a system at the top of the pool and its talkgroup 1."""
    image = Image(with_header(scene_image({}, {}), b"\x01\x05"))
    image.add_conventional(dataclasses.replace(default_conventional(), tag="MINE", frequency_hz=460_000_000))
    system = image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="MY SYS"))
    image.add_talkgroup(dataclasses.replace(image.default_talkgroup(system), tag="MY TG", talkgroup_id=1))
    return image.tobytes()


def transfer_cases():
    source, dest = transfer_source(), transfer_destination()
    full = bytearray(dest)
    free = [i for i in range(1852) if table_entry(dest, i) == 0xFFFF]
    for i in free[2:]:   # two free slots left
        full[TABLE_OFFSET + 2 * i:TABLE_OFFSET + 2 * i + 2] = (0x0FFF).to_bytes(2, "little")
    mine = Image(dest).trunk_systems()[0]
    p25, edacs = sorted(Image(source).trunk_systems(), reverse=True)

    def spec(channels=(), systems=(), talkgroups=(), searches=(), sweepers=()):
        return dict(channels=list(channels), systems=list(systems),
                    talkgroups=[dict(indices=list(i), into=into) for i, into in talkgroups],
                    searches=list(searches), sweepers=list(sweepers))

    def run(base, s):
        return transfer_objects(base, source, s["channels"], s["systems"],
                                [(g["indices"], g["into"]) for g in s["talkgroups"]], s["searches"], s["sweepers"])

    # (name, spec, new channels, [(source head, new head, new talkgroups)], new loose talkgroups)
    good = [
        ("channels, in the order given", spec(channels=[1, 0]), [2, 3], [], []),
        ("a system with its talkgroups", spec(systems=[p25]), [], [(p25, mine - 10, [2, 3])], []),
        ("a short system", spec(systems=[edacs]), [], [(edacs, mine - 10, [2])], []),
        ("talkgroups into a system already there", spec(talkgroups=[([4, 2], mine)]), [], [], [2, 3]),
        ("everything at once", spec(channels=[0], systems=[edacs], talkgroups=[([3], mine)]),
         [2], [(edacs, mine - 10, [3])], [4]),
        ("a search and a sweeper", spec(searches=[5], sweepers=[7]), [], [], []),
    ]
    cases = []
    for name, s, channels_made, systems_made, talkgroups_made in good:
        got = run(dest, s)
        assert (got.channels, got.systems, got.talkgroups) == (channels_made, systems_made, talkgroups_made), (name, got)
        out = Image(got.image)
        assert all(out.hit_count(n) == 0 for n in got.channels + got.talkgroups + got.searches), name
        # the destination's free slots start at 2: a search takes two, then a sweeper two
        assert (got.searches, got.sweepers) == (([2], [4]) if s["searches"] else ([], [])), (name, got)
        diff = {str(i): f"{got.image[i]:02x}" for i in range(IMAGE_SIZE) if got.image[i] != dest[i]}
        cases.append(dict(name=name, spec=s, channels=channels_made,
                          systems=[dict(source=a, head=b, talkgroups=t) for a, b, t in systems_made],
                          talkgroups=talkgroups_made, searches=got.searches, sweepers=got.sweepers,
                          expectedDiff=diff))

    invalid = []
    for name, base, s in (
        ("a talkgroup asked for as a channel", "dest", spec(channels=[2])),
        ("a free object", "dest", spec(channels=[100])),
        ("a system number that is not a system", "dest", spec(systems=[0])),
        ("talkgroups into a missing system", "dest", spec(talkgroups=[([2], 500)])),
        ("not enough room", "full", spec(systems=[p25])),
        ("a sweeper asked for as a search", "dest", spec(searches=[7])),
        ("no room for two searches", "full", spec(searches=[5], sweepers=[7])),
    ):
        try:
            run(dest if base == "dest" else bytes(full), s)
        except (ObjectError, ValueError):
            invalid.append(dict(name=name, dest=base, spec=s))
        else:
            raise AssertionError(f"expected an error: {name}")
    return dict(source=stored(source), dest=stored(dest), full=stored(full), cases=cases, invalid=invalid)
