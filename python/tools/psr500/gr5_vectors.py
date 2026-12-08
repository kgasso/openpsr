# SPDX-License-Identifier: GPL-3.0-or-later
"""Vectors for reading .gr5 files (spec/vectors/psr500/gr5.json).

Imported by gen_vectors.py. The file is written out by hand from
docs/radios/psr500/gr5.md with made-up objects, and what it should become is
asserted against the Python implementation.
"""
from openpsr.radios.psr500.gr5 import Gr5Error, read_gr5
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.trunking import table_entry

from trunking_vectors import sparse

MEMBER = '"","","Solid","0","","","None","",""'  # lockout to Skywarn, as a new channel or talkgroup has them

LINES = [
    "GRE file V1.00 - made-up test file",
    "[MDL],500,1",
    "[CNV],0,",
    '[OBJ-C],1,"151.00062","CUT SHORT","-1-3","CTCSS","127.3","On","On","Flash","5","On","Flash","Hi-Lo","On","On",'
    '"NFM","On","","25","","","On","12","0","",""',
    f'[OBJ-C],2,"154.00000","DCS A;B","","DCS","006",{MEMBER},"FM","","On","20","On","On","","0","1","",""',
    f'[OBJ-C],3,"155.00000","NAC","-20","P25","293",{MEMBER},"AUTO","","On","20","On","On","","0","2","",""',
    f'[OBJ-C],4,"156.00000","TONE SEARCH","-1","CTCSS","Search",{MEMBER},"AM","","On","5","On","On","","0","3","",""',
    '[OBJ-C],5,"157.00000","BAD ALARM","-1","None","","","","Solid","0","","","Gong","","","AUTO","","On","20",'
    '"On","On","","0","4","",""',
    f'[OBJ-C],6,"157.000100","OFF STEP","-1","None","",{MEMBER},"AUTO","","On","20","On","On","","0","5","",""',
    "[TSYS],0,",
    '[OBJ-TS],1,"MOT 800/900","MOTO","double click","","On","","","3","On","","Roam","90","60","Custom",'
    '"double click","Custom","","","100","1","No",""',
    "[TFREQ],1,851.012500",
    "[TFREQ],32,866.987500",
    "[BPLAN],1,440,559,440,851.025000,025.000",
    "[BPLAN],2,,719,,851.012500,012.500",
    "[CPLAN],1,2,3,4,5,6,7,14",
    '[OBJ-TS],2,"EDACS STANDARD","EDACS","double click","On","","On","On","0","On","On","Off","1","1","Default",'
    '"","Type 2","","","110","2","No",""',
    "[TFREQ],2,851.037500",
    "[CPLAN],,,,,,,,",
    '[OBJ-TS],3,"LTR","LTR","double click","","","","","0","On","On","Stationary","1","1","Default","","Type 2",'
    '"","On","120","3","Yes",""',
    "[CPLAN],,,,,,,,",
    "[TGRP],0,",
    f'[OBJ-TG],1,"1234","MOTO TG","-1","MOTO","Group",{MEMBER},"Off","20","On","7","10","","","1"',
    f'[OBJ-TG],2,"09-102","EDACS TG","-2","EDACS","Private",{MEMBER},"On","5","","0","11","","","2"',
    f'[OBJ-TG],3,"0-04-210","LTR TG","-3","LTR","Group",{MEMBER},"On","250","","0","12","","","3"',
    f'[OBJ-TG],4,"*","ANY","-1","MOTO","Group",{MEMBER},"On","20","","0","13","","","1"',
    f'[OBJ-TG],5,"5","NO SYSTEM","-1","GONE","Group",{MEMBER},"On","20","","0","14","","","9"',
    "[LIMIT],0,",
    '[OBJ-LIM],1,"150.00000","151.00000","LIMIT","-4","On","Flash","3","On","On","Chirp","On","FM","On","","30",'
    '"","Down","0","20","",""',
    "[SRVC],0,",
    '[OBJ-SV],1,"Public Safety","-0-2","PS SOME","-1","","Solid","0","","","None","","AUTO","","On","20","On","Up",'
    '"0","22","",""',
    '[OBJ-SV],2,"Aircraft","-0-1-2-3","AIR ALL","-1","","Solid","0","","","None","","AM","","On","20","On","Up",'
    '"0","24","",""',
    '[OBJ-SV],3,"CB","","CB","-1","","Solid","0","","","None","","AUTO","","On","20","On","Up","0","26","",""',
    "[SWP],0,",
    '[OBJ-SW],1,"All Bands","-0-2","BANDS","-1","","Solid","0","","","None","","On","On","20","","On","Down",'
    '"0","28","",""',
    '[OBJ-SW],2,"Public Safety","-0-1-2-3-4-5-6-7-8-9","SAFETY","-1","","Solid","0","","","None","","","On","20",'
    '"On","","Up","0","30","",""',
    "[BIN1]-1-5-63",
]

SKIPPED = [
    'line 8 (channel BAD ALARM): unknown alarm "Gong"',
    "line 9 (channel OFF STEP): frequency 157.000100 MHz is not on a 625 Hz step",
    "line 27 (talkgroup NO SYSTEM): its system was not read",
]


def check(image: Image) -> None:
    """The values the file above states."""
    channels = {r.tag: r for _, r in image.conventional_objects()}
    assert list(channels) == ["CUT SHORT", "DCS A;B", "NAC", "TONE SEARCH"], list(channels)
    first = channels["CUT SHORT"]
    assert (first.frequency_hz, sorted(first.scan_lists), first.squelch_type, first.mode) == (151_000_625, [1, 3], 1, 2)
    assert (first.lockout, first.priority, first.led_flash, first.led_color, first.backlight, first.alarm,
            first.favorites, first.skywarn) == (True, True, True, 5, 2, 2, True, True)
    assert (first.attenuator, first.delay_enabled, first.delay_tenths, first.audio_boost) == (True, False, 25, True)
    assert channels["NAC"].squelch_value == 0x293 and channels["TONE SEARCH"].squelch_value == 0

    systems = [image.get_trunk_system(h) for h in sorted(image.trunk_systems())]
    assert [s.tag for s in systems] == ["MOTO", "EDACS", "LTR"]  # the file's order
    moto, edacs, ltr = systems
    assert (moto.multi_site_mode, moto.roam_high, moto.roam_low, moto.trunking_table, moto.cc_dwell) == (1, 90, 60, 2, 3)
    assert moto.fleet_preset == 17 and moto.fleet_custom == [1, 2, 3, 4, 5, 6, 7, 14]
    assert (moto.frequencies_hz[0], moto.frequencies_hz[31]) == (851_012_500, 866_987_500)
    assert moto.custom_tables[1] == dict(chLo=0, chHi=719, stepHz=12_500, offset=0, baseHz=851_012_500)
    assert (edacs.system_type, edacs.lockout, edacs.nfm, edacs.roam_high, edacs.fleet_preset) == (4, True, True, 0, None)
    assert (ltr.system_type, ltr.multi_site_mode, ltr.ltr_auto_hr, ltr.scan_all_control_channels) == (6, 2, True, True)

    talkgroups = {image.get_talkgroup(n).tag: image.get_talkgroup(n) for n in image.talkgroups()}
    assert list(talkgroups) == ["MOTO TG", "EDACS TG", "LTR TG", "ANY"]
    assert [talkgroups[t].talkgroup_id for t in ("MOTO TG", "EDACS TG", "LTR TG")] == [1234, 1234, 1234]
    assert talkgroups["ANY"].wildcard and not talkgroups["MOTO TG"].delay_enabled
    assert talkgroups["EDACS TG"].object_type == 1 and talkgroups["LTR TG"].delay_tenths == 250

    searches = {image.get_search_object(h).tag: image.get_search_object(h) for h in image.search_objects()}
    assert list(searches) == ["LIMIT", "PS SOME", "AIR ALL", "CB"]
    limit = searches["LIMIT"]
    assert (limit.low_hz, limit.high_hz, limit.mode, limit.scan_down, limit.zeromatic) == (150_000_000, 151_000_000,
                                                                                           1, True, False)
    assert searches["PS SOME"].enabled == [0, 2]
    # everything chosen, or a service with no choice in the file, stays as a new search has it
    assert len(searches["AIR ALL"].enabled) == len(searches["CB"].enabled) == 64

    sweepers = {image.get_sweeper(h).tag: image.get_sweeper(h) for h in image.sweepers()}
    assert sweepers["BANDS"].all_bands == [0, 2] and sweepers["BANDS"].special and sweepers["BANDS"].scan_down
    assert sweepers["SAFETY"].sweeper_type == 1 and sweepers["SAFETY"].public_safety == [0, 1, 2, 3, 4]


def gr5_cases():
    text = "\r\n".join(LINES) + "\r\n"
    got = read_gr5(text.encode("latin-1"))
    assert got.skipped == SKIPPED, got.skipped
    image = Image(got.image)
    check(image)
    table = {i: table_entry(got.image, i) for i in range(1852) if table_entry(got.image, i) != 0xFFFF}
    objects = {i: bytes(got.image[0x1800 + 32 * i:0x1820 + 32 * i]) for i in table}
    refused = [
        ("another kind of file", "object,tag\r\n"),
        ("a newer version", "\r\n".join(["GRE file V2.00"] + LINES[1:])),
        ("another model group", "\r\n".join([LINES[0], "[MDL],300,1"] + LINES[2:])),
    ]
    for name, bad in refused:
        try:
            read_gr5(bad.encode("latin-1"))
        except Gr5Error:
            continue
        raise AssertionError(f"expected an error: {name}")
    return dict(text=text, skipped=SKIPPED, **sparse(table, objects),
                refused=[dict(name=n, text=t) for n, t in refused])
