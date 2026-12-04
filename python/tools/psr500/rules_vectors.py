# SPDX-License-Identifier: GPL-3.0-or-later
"""Editing rule vectors for spec/vectors/psr500/rules.json.

Imported by gen_vectors.py. Every expected value is written out by hand from
docs/radios/psr500/memory-map.md and asserted against the Python implementation.
"""
from openpsr.radios.psr500 import rules
from openpsr.radios.psr500.trunking import Talkgroup

# system type: (multi site, tables allowed, fleet map, LTR Auto-HR, EDACS Narrow Invert)
ENABLES = [(True, (True, True, True), True, False, False), (True, (False, False, True), True, False, False),
           (True, (True, False, True), False, False, False), (True, (False, False, False), False, False, False),
           (False, (False, False, False), False, False, False), (False, (False, False, False), False, False, True),
           (False, (False, False, False), False, True, False)]
# system type: the table kept for a current choice of 0 (Normal), 1 (Splinter), 2 (Custom)
TABLE_KEPT = [(0, 1, 2), (2, 2, 2), (0, 0, 2), (0, 0, 0), (0, 1, 2), (0, 1, 2), (0, 1, 2)]

ZERO = [0] * 8
FLEET = [("S12 takes its pair", ZERO, 1, 12, [12, 12, 0, 0, 0, 0, 0, 0]),
         ("S13 takes the lower four", ZERO, 2, 13, [13, 13, 13, 13, 0, 0, 0, 0]),
         ("S13 takes the upper four", ZERO, 6, 13, [0, 0, 0, 0, 13, 13, 13, 13]),
         ("S14 takes all eight", ZERO, 4, 14, [14] * 8),
         ("S11 changes one block", ZERO, 3, 11, [0, 0, 0, 11, 0, 0, 0, 0]),
         ("a smaller code leaves its old group alone", [13, 13, 13, 13, 0, 0, 0, 0], 3, 11,
          [13, 13, 13, 11, 0, 0, 0, 0])]


def row(lo, hi, step, offset, base):
    return dict(chLo=lo, chHi=hi, stepHz=step, offset=offset, baseHz=base)


PRESETS = {
    "p25-offsets": [row(n, n + 4095, 0, n, 0) for n in
                    (0, 4096, 8192, 12288, 16384, 20480, 24576, 28672, 32768, 36864, 40960, 45056, 49152,
                     53248, 57344, 61440)],
    "800-rebanded": [row(440, 559, 25000, 440, 851025000), row(0, 719, 25000, 0, 851012500),
                     row(720, 759, 25000, 0, 848000000), row(815, 831, 25000, 0, 846625000),
                     row(958, 958, 25000, 958, 868975000), row(961, 1022, 25000, 0, 843400000)]
    + [row(0, 0, 0, 0, 0)] * 10,
}

# (object number, talkgroup ID, object type, wildcard)
TALKGROUPS = [(30, 100, 0, False), (10, 100, 0, False), (11, 100, 1, False), (12, 7, 0, True),
              (13, 65535, 0, False), (14, 9, 0, True), (15, 200, 0, False), (16, 100, 0, False)]
GROUPS = [[10, 16, 30], [12, 14]]


def rules_vectors():
    for t, (multi, tables, fleet, hr, narrow) in enumerate(ENABLES):
        got = rules.system_enables(t)
        assert (got.multi_site, got.tables, got.fleet, got.auto_hr, got.narrow_invert) == (multi, tables, fleet, hr, narrow)
        assert tuple(rules.table_for_type(t, c) for c in range(3)) == TABLE_KEPT[t], t
    for name, before, i, code, after in FLEET:
        assert rules.set_fleet_block(before, i, code) == after, name
    for name, rows in PRESETS.items():
        assert rules.TABLE_PRESETS[name]() == rows, name
    pairs = [(n, Talkgroup(talkgroup_id=i, object_type=o, wildcard=w)) for n, i, o, w in TALKGROUPS]
    assert rules.find_duplicates(pairs) == GROUPS and rules.extra_copies(GROUPS) == [16, 30, 14]
    return dict(
        enables=[dict(multiSite=m, tables=list(t), fleet=f, autoHr=h, narrowInvert=n) for m, t, f, h, n in ENABLES],
        tableKept=[list(t) for t in TABLE_KEPT],
        fleet=[dict(name=n, before=b, block=i, code=c, after=a) for n, b, i, c, a in FLEET],
        presets=PRESETS,
        talkgroups=[dict(index=n, talkgroupId=i, objectType=o, wildcard=w) for n, i, o, w in TALKGROUPS],
        duplicateGroups=GROUPS, extraCopies=[16, 30, 14])
