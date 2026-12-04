# SPDX-License-Identifier: GPL-3.0-or-later
"""Talkgroup CSV vectors for spec/vectors/psr500/tgcsv.json.

Imported by gen_vectors.py. Every expectation is written out by hand (docs/web-app.md, "Talkgroups
from a spreadsheet") and asserted against the Python implementation.
"""
from openpsr.radios.psr500 import tgcsv
from openpsr.radios.psr500.trunking import Talkgroup

from trunking_vectors import snake

HEADER = ["Talkgroup/Radio ID", "Object Type", "Alpha Tag", "Delay", "Delay Time", "Priority", "Lock-Out",
          "Audio Boost", "Scan Lists", "Alarm Type", "Backlight Mode", "LED Color", "LED Latch", "LED Flash"]


def tg(**kw):
    base = dict(tag="", scanLists=[], favorites=False, skywarn=False, priority=False, lockout=False,
                delayEnabled=True, audioBoost=False, backlight=0, objectType=0, delayTenths=20, alarm=0,
                ledLatch=False, ledColor=0, ledFlash=False, systemIndex=1851, talkgroupId=0, wildcard=False)
    base.update(kw)
    return base


def python_tg(d):
    return Talkgroup(**{snake(k): v for k, v in d.items()})


EXPORT = [
    (tg(tag="TEST ONE", talkgroupId=1234, scanLists=[1, 2, 11, 20], favorites=True, skywarn=True, priority=True,
        audioBoost=True, backlight=2, delayTenths=40, alarm=3, ledColor=3, ledLatch=True),
     ["1234", "Group", "TEST ONE", "Yes", "4.0", "Yes", "No", "Yes", "12--------1--------0FS", "Alert", "Flash", "3",
      "Yes", "No"]),
    (tg(tag="PRIVATE, ONE", talkgroupId=77, objectType=1, delayEnabled=False, delayTenths=5, lockout=True, ledFlash=True),
     ["77", "Private", "PRIVATE, ONE", "No", "0.5", "No", "Yes", "No", "----------------------", "None", "Off", "0",
      "No", "Yes"]),
    (tg(wildcard=True, talkgroupId=65535, tag="ANY"),
     ["Wildcard", "Group", "ANY", "Yes", "2.0", "No", "No", "No", "----------------------", "None", "Off", "0",
      "No", "No"]),
]

# (name, rows, system type, header row?, mapping, [patch or number of errors per data row], warnings per data row)
IMPORT = [
    ("the export's own header", [HEADER, EXPORT[0][1]], 3, True,
     ["id", "type", "tag", "delayOn", "delay", "priority", "lockout", "audioBoost", "lists", "alarm", "backlight",
      "ledColor", "ledLatch", "ledFlash"],
     [dict(wildcard=False, talkgroupId=1234, objectType=0, tag="TEST ONE", delayEnabled=True, delayTenths=40,
           priority=True, lockout=False, audioBoost=True, scanLists=[1, 2, 11, 20], favorites=True, skywarn=True,
           alarm=3, backlight=2, ledColor=3, ledLatch=True, ledFlash=False)], [0]),
    ("other header names, and a column used once", [["Decimal", "Name", "Alpha Tag", "Hit Count"], ["5", "A", "B", "9"]],
     0, True, ["id", "tag", None, None], [dict(wildcard=False, talkgroupId=5, tag="A")], [0]),
    ("no header: ID then name", [["500", "FIVE"], ["0x01F5", ""]], 0, False, ["id", "tag"],
     [dict(wildcard=False, talkgroupId=500, tag="FIVE"), dict(wildcard=False, talkgroupId=501)], [0, 0]),
    ("rows copied from another list", [["0007", "100", "Pvt", "COPIED", "2.5", "", "Yes", "1-3-----------------F-", "12"]],
     0, False, [None, "id", "type", "tag", "delay", "priority", "lockout", "lists", None],
     [dict(wildcard=False, talkgroupId=100, objectType=1, tag="COPIED", delayTenths=25, lockout=True, scanLists=[1, 3],
           favorites=True, skywarn=False)], [0]),
    ("EDACS and wildcard IDs", [["id", "lists"], ["09-102", "3, 1 favorites"], ["*", ""]], 4, True, ["id", "lists"],
     [dict(wildcard=False, talkgroupId=1234, scanLists=[1, 3], favorites=True, skywarn=False),
      dict(wildcard=True, tag="WILDCARD")], [0, 0]),
    ("LTR IDs", [["id"], ["0-04-210"], ["8-00-000"]], 6, True, ["id"],
     [dict(wildcard=False, talkgroupId=1234), 1], [0, 0]),
    ("bad cells, and a long name", [["id", "name", "priority", "delay time", "led color", "alarm"],
                                    ["65536", "A very long talkgroup name", "maybe", "9.9", "Blue", "dtmf"],
                                    ["6", "", "", "26", "8", ""]], 0, True,
     ["id", "tag", "priority", "delay", "ledColor", "alarm"], [3, 2], [1, 0]),
]

# (existing talkgroups as (id, wildcard), rows of one ID column, skip repeats, plan)
PLAN = [
    ([(100, False)], ["100", "101", "101", "*", "wildcard", "", "x"], True,
     ["repeat", "add", "repeat", "add", "repeat", "empty", "bad"]),
    ([(100, False), (0, True)], ["100", "*"], True, ["repeat", "repeat"]),
    ([(100, False)], ["100", "100"], False, ["add", "add"]),
]


def tgcsv_vectors():
    export = []
    for fields, row in EXPORT:
        assert tgcsv.talkgroup_row(python_tg(fields)) == row, row
        export.append(dict(talkgroup=fields, row=row))
    imports = []
    for name, rows, system_type, header, mapping, expected, warnings in IMPORT:
        assert tgcsv.initial_mapping(rows) == (header, mapping), (name, tgcsv.initial_mapping(rows))
        built = tgcsv.build_rows(rows[1:] if header else rows, mapping, system_type, 2 if header else 1)
        got = [len(r.errors) if r.errors else {k: v for k, v in r.patch.items()} for r in built]
        want = [e if isinstance(e, int) else {snake(k): v for k, v in e.items()} for e in expected]
        assert got == want and [len(r.warnings) for r in built] == warnings, (name, got)
        imports.append(dict(name=name, rows=rows, systemType=system_type, header=header, mapping=mapping,
                            expected=expected, warnings=warnings))
    plans = []
    for existing, ids, skip, plan in PLAN:
        built = tgcsv.build_rows([[i] for i in ids], ["id"], 0)
        have = [Talkgroup(talkgroup_id=i, wildcard=w) for i, w in existing]
        assert tgcsv.plan_import(built, have, skip) == plan, tgcsv.plan_import(built, have, skip)
        plans.append(dict(existing=[dict(talkgroupId=i, wildcard=w) for i, w in existing], ids=ids, skipRepeats=skip,
                          plan=plan))
    return dict(header=HEADER, export=export, imports=imports, plans=plans)
