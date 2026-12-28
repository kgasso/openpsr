# SPDX-License-Identifier: GPL-3.0-or-later
"""CSV import vectors for spec/vectors/psr500/csvimport.json.

Imported by gen_vectors.py. The lenient cell readings, format detection and each row's
action and reason are written out by hand and asserted against the Python
implementation; the bytes each import changes are taken from it. Every row is made up.
"""
import dataclasses

from openpsr.csvtext import CsvTextError, parse_csv
from openpsr.radios.psr500 import csvimport as ci
from openpsr.radios.psr500 import rrimport as rr
from openpsr.radios.psr500.rules import with_system_type
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.objects import default_trunk_system

from csvio_vectors import base as csvio_base
from synthetic import HEADER, SAMPLE_RECORDS

CHIRP_HEADER = ("Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,"
                "CrossMode,Mode,TStep,Skip,Power,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE")


def chirp(loc, name, freq, duplex, offset, tone, r, c, dtcs, pol, rx, cross, mode="FM", skip=""):
    return ",".join([str(loc), name, freq, duplex, offset, tone, r, c, dtcs, pol, rx, cross, mode, "5.00", skip,
                     "5.0W", "", "", "", "", ""])


def rows(*lines):
    return parse_csv("\n".join(lines) + "\n")


# CSV text and the rows both implementations read from it, None where it is refused (a quote never closed)
CSV_TEXT = [
    ('a,"b, c","d ""e"""\r\n\r\n1,2,\r\n', [["a", "b, c", 'd "e"'], ["1", "2", ""]]),
    ('Name,Frequency\nTower 5" mast,155.02\nBravo,155.03\n', [["Name", "Frequency"], ['Tower 5" mast', "155.02"],
                                                              ["Bravo", "155.03"]]),
    ('Frequency,Name\n155.02,Tower 5"\n155.03,Bravo\n', [["Frequency", "Name"], ["155.02", 'Tower 5"'],
                                                          ["155.03", "Bravo"]]),
    ('a;"b\nc"\rd;e', [["a", "b\nc"], ["d", "e"]]),
    ('"a"b"c,d', [['ab"c', "d"]]),
    ('a, "b",c', [["a", ' "b"', "c"]]),
    ('a\t"b"\t\n""\n', [["a", "b", ""]]),
    ("\ufeffa,b", [["a", "b"]]),
    ("", []),
    ('a,b\n"c,d\ne,f\n', None),
]

FREQUENCIES = [
    ("462.5625", 462_562_500), ("155", 155_000_000), ("155370", 155_370_000), ("851012500", 851_012_500),
    ("851.01250c", 851_012_500), (" 146.52 MHz", 146_520_000), ("155.000100", None), ("abc", None), ("0", None),
    ("146.5200001", None),
]

SQUELCH = [
    ("146.2", "ctcss:146.2", 0), ("146.2 PL", "ctcss:146.2", 0), ("D023N", "dcs:023", 0), ("023", "dcs:023", 0),
    ("CSQ", "none", 0), ("", "none", 0), ("ctcss:88.5", "ctcss:88.5", 0), ("NAC:293", "nac:293", 0),
    ("107 NAC", "nac:107", 0), ("NAC 293", "nac:293", 0), ("0x293 nac", "nac:293", 0),
    ("$293", "nac:293", 0), ("0x293", "nac:293", 0), ("$29", "nac:29", 0), ("NAC $293", "nac:293", 0), ("0X1A", "nac:1a", 0),
    ("NAC $F7E", "search", 0), ("$f7e", "search", 0), ("0xF7E", "search", 0), ("NAC F7E", "search", 0), ("F7E NAC", "search", 0),
    ("nac:f7e", "nac:f7e", 0), ("NAC:F7E", "nac:f7e", 0), ("$1000", "none", 1),
    ("99.9", "none", 1), ("D023I", "none", 1), ("D999", "none", 1), ("what", "none", 1), ("NAC 1000", "none", 1),
]


def chirp_cells(tone, **extra):
    cells = dict(chirp_tone=tone, chirp_rtone="100.0", chirp_ctone="141.3", chirp_dtcs="743", chirp_polarity="NN",
                 chirp_rx_dtcs="125", chirp_cross="Tone->Tone")
    cells.update(extra)
    return cells


CHIRP_SQUELCH = [
    (chirp_cells(""), False, "none", 0),
    (chirp_cells("Tone"), False, "none", 0),
    (chirp_cells("Tone"), True, "ctcss:100.0", 0),
    (chirp_cells("TSQL"), False, "ctcss:141.3", 0),
    (chirp_cells("DTCS"), False, "dcs:743", 0),
    (chirp_cells("DTCS", chirp_polarity="NR"), False, "none", 1),
    (chirp_cells("DTCS", chirp_polarity="RN"), False, "dcs:743", 0),
    (chirp_cells("Cross", chirp_cross="DTCS->DTCS"), False, "dcs:125", 0),
    (chirp_cells("Cross", chirp_cross="DTCS->Tone"), False, "ctcss:141.3", 0),
    (chirp_cells("Cross", chirp_cross="Tone->"), False, "none", 0),
    (chirp_cells("Cross", chirp_cross="Tone->Odd"), False, "none", 1),
    (chirp_cells("Weird"), False, "none", 1),
]

CHIRP_ROWS = rows(
    CHIRP_HEADER,
    chirp(1, "RPT ONE", "146.940000", "-", "0.600000", "Tone", "100.0", "88.5", "023", "NN", "023", "Tone->Tone"),
    chirp(2, "RPT TWO", "444.100000", "+", "5.000000", "TSQL", "88.5", "141.3", "023", "NN", "023", "Tone->Tone"),
    chirp(3, "DCS ONE", "462.600000", "", "0.000000", "DTCS", "88.5", "88.5", "743", "NN", "023", "Tone->Tone"),
    chirp(4, "DCS REV", "462.625000", "", "0.000000", "DTCS", "88.5", "88.5", "023", "NR", "023", "Tone->Tone"),
    chirp(5, "CROSS RX", "462.650000", "", "0.000000", "Cross", "88.5", "88.5", "051", "NN", "125", "DTCS->DTCS"),
    chirp(6, "SIMPLEX", "146.520000", "", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "NFM", "S"),
    chirp(7, "AIR", "122.100000", "off", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "AM"),
    chirp(8, "DIGITAL", "145.000000", "", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "DV"),
    chirp(9, "SPLIT", "155.000000", "split", "160.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone"),
    chirp(10, "TWICE", "146.520000", "", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "NFM"),
)

RR_ROWS = rows(
    "Frequency,Input,Tone,Mode,Description,Tag",
    "151.100000,155.200000,131.8,FMN,Example County Sheriff Dispatch,Law Dispatch",
    "462.562500,,141.3 PL,FM,,Interoperability",
    "152.000000,,D023N,FM,DCS Example,Business",
    "153.000000,,99.9,AM,Odd Tone,Other",
    "154.000000,,,P25,Digital Example,Law",
    "154.100000,,,DMR,Other Digital,Law",
    "155.000100,,,FM,Off Grid,Other",
)

# the second conventional layout, as in a real download the owner imported (2026-12-10); made-up rows
RR_ROWS_2 = rows(
    "Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,PL Output Tone,"
    "PL Input Tone,Mode,Class Station Code,Tag",
    "151.100000,155.200000,WXX000,Example County Fire,Example County Fire Dispatch,EXCO FIRE DISP,131.8 PL,"
    "131.8 PL,FMN,FB2,Fire Dispatch",
    "453.250000,,,Example City,Example City Public Works,,D023 DPL,,FM,FB,Public Works",
    "155.475000,,,Statewide,Interop Example,INTEROP,CSQ,,FM,FB,Interop",
    "460.100000,,,Example City,Digital Example,EXCITY PD,NAC 293,,P25,FB2,Law Dispatch",
    "155.010000,159.010000,,,EXPD,EXPD,107 NAC,,P25,BM,Law",
)

# a county list: no input is 0.00000, and trunked systems' frequencies are in it too
COUNTY_ROWS = rows(
    "Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,PL Output Tone,"
    "PL Input Tone,Mode,Class Station Code,Tag",
    "119.400000,0.00000,,Example Airport,Tower,Tower,CSQ,,AM,BM,Aircraft",
    "154.032500,0.00000, ,Example System,Site 001 North Simulcast With A Long Name,,,,Project 25,,TRS",
    "155.077500,153.91250,,Example City,Police 3 Tac,Ex PD 3,293 NAC,,P25,RM,Law Tac",
    "857.462500,0.00000, ,Example Manor,Site 001 Primary,,,,Motorola,,TRS",
)

RR_TALKGROUPS = rows(
    "Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category",
    "100,64,HAVE,D,Already there,Law,Example",
    "200,c8,NEW ONE,D,New,Law,Example",
    "300,12c,SECRET,DE,Encrypted,Law,Example",
    "400,190,PHASE TWO,TD,TDMA,Law,Example",
    "200,c8,AGAIN,D,Repeated,Law,Example",
    "abc,,BAD ID,D,Bad,Law,Example",
)

# RadioReference writes an LTR talkgroup as area, home repeater (2 digits) and user (3 digits) run together
LTR_TGS = rows(
    "Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category",
    "1050,41a,HOME ONE,A,x,Business,All",
    "19001,4a39,HOME NINETEEN,A,x,Business,All",
    "10040,2738,HOME TEN,A,x,Business,All",
    "1999,3e7,USER TOO BIG,A,x,Business,All",
    "100005,186a5,AREA ONE,A,x,Business,All",
)

SITES_HEADER = "Site Dec,Site Hex,Description,County Name,Lat,Lon,Range,Frequencies"
RR_SITES = dict(
    ltr=SITES_HEADER + "\n001,1,Example LTR,Example,1,1,1,452.500000,454.025000,460.900000,0.000000,462.512500,452.800000\n",
    edacs="Region,Site Dec,Site Hex,Description,County Name,Lat,Lon,Range,Frequencies\n"
          "2,001,1,Example North Peak,Example,1,1,25,851.275000,851.575000c,851.900000,853.250000\n"
          "3,001,1,Example North Peak,Example,1,1,25,856.262500c,857.262500,858.262500\n"
          "3,002,2,Other Site,Example,1,1,25,851.100000c,851.200000\n",
    moto=SITES_HEADER + "\n"
         + "\n".join(f"{n:03d},{n:x},Example Site {n},Example,1,1,1,"
                      + ",".join((f"{851 + n + k * 0.025:.6f}" + ("c" if k == 0 else "")) for k in range(12))
                      for n in (1, 2, 3)) + "\n",
)


def rr_helpers():
    """What a talkgroups file's modes say, and what a sites file says about control channels and a name."""
    mode_cases = []
    for name, table in (("RadioReference, a mix", RR_TALKGROUPS), ("all TDMA", rows(
            "Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category", "1,1,A,T,x,x,x", "2,2,B,TE,x,x,x")),
            ("no Mode column", rows("Decimal,Alpha Tag", "1,A"))):
        settings = ci.start_settings("talkgroups", table)
        mode_cases.append(dict(name=name, rows=table, expected=ci.mode_counts(table, settings)))
    site_cases = []
    same_county = SITES_HEADER + "\n001,1,North Site,Example County,1,1,1,851.0125c,851.5125\n002,2,South Site,Example County,1,1,1,852.0125,852.5125\n"
    mixed = SITES_HEADER + "\n001,1,North Site,Example County,1,1,1,851.0125,851.5125\n002,2,South Site,Other County,1,1,1,852.0125,852.5125\n"
    for name, text in (("two sites in one county, one control channel marked", same_county),
                       ("two sites in different counties, none marked", mixed),
                       ("one site with a long description", SITES_HEADER + "\n001,1,A Very Long Site Description,Example,1,1,1,851.0125\n")):
        sites = rr.read_sites(text).sites
        site_cases.append(dict(name=name, sites=text, controlMarks=rr.has_control_marks(sites),
                               combinedName=rr.combined_system_name(sites)))
    assert [c["combinedName"] for c in site_cases] == ["Example County", "North Site", "A Very Long Site"]
    assert [c["controlMarks"] for c in site_cases] == [True, False, False]
    assert [c["expected"] for c in mode_cases][1] == dict(total=2, tdma=2, encrypted=1)
    assert [c["expected"] for c in mode_cases][2] == dict(total=0, tdma=0, encrypted=0)
    return dict(modes=mode_cases, sites=site_cases)


def rr_systems():
    """Systems made from sites files: EDACS and LTR keep file order and blanks, one system for each site,
    and a combined Motorola system with more frequencies than it holds."""
    cases = []
    for name, key, system_type, choose, per_site in (
            ("LTR keeps each frequency at its LCN, blank included", "ltr", 6, None, False),
            ("EDACS keeps the file's order, with the control channel where the file puts it", "edacs", 4, ["2.1"], False),
            ("one EDACS system for each site, names made unique", "edacs", 4, None, True),
            ("Motorola, combined: control channels first, the rest left out", "moto", 0, None, False),
            ("Motorola, one system for each site keeps every frequency", "moto", 0, None, True)):
        read = rr.read_sites(RR_SITES[key])
        sites = read.sites
        if choose:
            sites = [x for x in sites if f"{x.rfss}.{x.site_dec.lstrip('0')}" in choose]
        base = csvio_base()
        if per_site:
            made = rr.make_systems(base, system_type, sites)
            systems = [dict(name=n, frequenciesHz=f.frequencies_hz[:16], dropped=f.dropped)
                       for n, f in zip(made.names, made.frequencies)]
        else:
            made = rr.make_system(base, "COMBINED", system_type, sites)
            systems = [dict(name="COMBINED", frequenciesHz=made.frequencies.frequencies_hz[:16],
                            dropped=made.frequencies.dropped)]
        cases.append(dict(name=name, sites=RR_SITES[key], type=system_type, choose=choose or [], perSite=per_site,
                          systems=systems))
    return cases


DETECT = [
    ("channels", CHIRP_ROWS[:1]), ("channels", RR_ROWS[:1]),
    ("channels", rows("object,tag,frequency_mhz,squelch,delete")), ("channels", rows("object,tag")),
    ("channels", rows("object,tag,color")),
    ("channels", rows("Freq,Label,Tone,Whatever,Lock Out")), ("channels", rows("Fire Dispatch,154.43")),
    ("channels", rows("Frequency,Input,Tone,Mode,Alpha Tag,Description,Tag")), ("channels", RR_ROWS_2[:1]),
    ("channels", rows("Where,What,Notes", "155.3400,MED ONE,x")), ("channels", rows("Label,Notes,Other", "MED ONE,155.34,x")),
    ("talkgroups", RR_TALKGROUPS[:1]),
    ("talkgroups", rows("Object,Talkgroup/Radio ID,Object Type,Alpha Tag,Delay,Delay Time,Priority,Lock-Out,"
                        "Audio Boost,Scan Lists,Alarm Type,Backlight Mode,LED Color,LED Latch,LED Flash")),
    ("talkgroups", rows("TGID,Name,Unused")), ("talkgroups", rows("500,FIVE")),
]


def settings_json(s):
    return dict(format=s.format, header=s.header, mapping=s.mapping, skipRepeats=s.skip_repeats, inputs=s.inputs,
                txTone=s.tx_tone, scanList=s.scan_list, skipEncrypted=s.skip_encrypted, skipTdma=s.skip_tdma)


def changes(before, after):
    return {str(i): f"{after[i]:02x}" for i in range(len(after)) if after[i] != before[i]} if after else {}


def plan_json(name, table, settings, plan, before, expected):
    # an expected row is (line, action, object, reason), or (line, action, reason) to leave the object out
    got = [(r.line, r.action, r.object, r.reason) if len(e) == 4 else (r.line, r.action, r.reason)
           for r, e in zip(plan.rows, expected)]
    assert len(plan.rows) == len(expected) and got == expected, (name, got)
    return dict(name=name, rows=table, settings=settings_json(settings),
                planned=[dict(line=r.line, action=r.action, object=r.object, reason=r.reason, errors=len(r.errors),
                              warnings=len(r.warnings)) for r in plan.rows],
                changed=plan.changed, unchanged=plan.unchanged, deleted=plan.deleted, added=plan.added,
                changes=changes(before, plan.image))


def channel_case(name, table, expected, fmt=None, **over):
    s = ci.start_settings("channels", table, fmt)
    for k, v in over.items():
        setattr(s, k, v)
    before = csvio_base()
    return plan_json(name, table, s, ci.plan_channel_csv(before, table, s), before, expected)


def trunk_base():
    """The channel base with a system (two talkgroups, IDs 100 and 101) added."""
    img = Image(csvio_base())
    head = img.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="SYSTEM"))
    a = img.add_talkgroup(dataclasses.replace(img.default_talkgroup(head), tag="HAVE", talkgroup_id=100))
    b = img.add_talkgroup(dataclasses.replace(img.default_talkgroup(head), tag="ALSO", talkgroup_id=101))
    other = img.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="OTHER"))
    c = img.add_talkgroup(dataclasses.replace(img.default_talkgroup(other), tag="ELSEWHERE", talkgroup_id=7))
    ltr = img.add_trunk_system(with_system_type(dataclasses.replace(default_trunk_system(), tag="LTR"), 6))
    return img.tobytes(), head, other, (a, b, c), ltr


def talkgroup_case(name, table, expected, system_key="head", **over):
    before, head, other, _, ltr = trunk_base()
    system = {"head": head, "other": other, "ltr": ltr}[system_key]
    s = ci.start_settings("talkgroups", table)
    for k, v in over.items():
        setattr(s, k, v)
    out = plan_json(name, table, s, ci.plan_talkgroup_csv(before, system, table, s), before, expected)
    out["system"] = system
    return out


def csv_text(text):
    try:
        return parse_csv(text)
    except CsvTextError:
        return None


def csvimport_vectors():
    for text, result in CSV_TEXT:
        assert csv_text(text) == result, text
    for text, hz in FREQUENCIES:
        assert ci.loose_frequency(text)[0] == hz, text
    for text, result, n in SQUELCH:
        w = []
        assert (ci.loose_squelch(text, w), len(w)) == (result, n), text
    for cells, tx, result, n in CHIRP_SQUELCH:
        w = []
        assert (ci.chirp_squelch(cells, tx, w), len(w)) == (result, n), cells

    detect = []
    for kind, table in DETECT:
        fmt = ci.detect_format(kind, table)
        header, mapping = ci.format_mapping(kind, fmt, table)
        detect.append(dict(kind=kind, rows=table, format=fmt, header=header, mapping=mapping))
    assert [d["format"] for d in detect] == ["chirp", "radioreference", "openpsr", "openpsr", "custom", "custom", "custom",
                                             "radioreference", "radioreference", "custom", "custom", "radioreference",
                                             "openpsr", "custom", "custom"]
    assert detect[8]["mapping"] == ["frequency_mhz", "input", None, None, "tag2", "tag", "squelch", None, "mode", None,
                                    None]
    assert (detect[9]["header"], detect[9]["mapping"]) == (True, ["frequency_mhz", "tag", None])
    assert (detect[10]["header"], detect[10]["mapping"]) == (True, ["tag", "frequency_mhz", None])
    assert detect[4]["mapping"] == ["object", "tag", None]
    assert detect[5]["mapping"] == ["frequency_mhz", "tag", "squelch", None, "lockout"]
    assert (detect[6]["header"], detect[6]["mapping"]) == (False, ["tag", "frequency_mhz"])
    assert detect[7]["mapping"] == ["frequency_mhz", "input", "squelch", "mode", "tag", "tag2", None]

    trunk, head, other, (a, b, c), ltr = trunk_base()
    n = len(SAMPLE_RECORDS)
    added = "the scanner already has a channel on this frequency with this tone, or an earlier row adds one"
    rr_tg = rows("Object,Talkgroup/Radio ID,Alpha Tag,Delete", f"{a},,RENAMED,", f"{b},,,yes", f"{c},,THEIRS,",
                 ",102,BRAND NEW,", f"{a},,AGAIN,")
    TRUNKED = "mode {} is a trunked system's frequency; make the system from its sites file with Import CSV on the Trunking tab"
    channel = [
        channel_case("CHIRP rows, with repeater inputs", CHIRP_ROWS, [
            (2, "add", n, None), (3, "add", n + 2, None), (4, "add", n + 4, None), (5, "add", n + 5, None),
            (6, "add", n + 6, None), (7, "skip", None, added), (8, "add", n + 7, None),
            (9, "skip", None, "mode DV is not one the scanner can receive"), (10, "add", n + 8, None),
            (11, "skip", None, added)], inputs=True),
        channel_case("CHIRP's transmit tone as the receive tone, repeats kept", CHIRP_ROWS, [
            (2, "add", n, None), (3, "add", n + 1, None), (4, "add", n + 2, None), (5, "add", n + 3, None),
            (6, "add", n + 4, None), (7, "add", n + 5, None), (8, "add", n + 6, None),
            (9, "skip", None, "mode DV is not one the scanner can receive"), (10, "add", n + 7, None),
            (11, "add", n + 8, None)], tx_tone=True, skip_repeats=False, scan_list=4),
        channel_case("RadioReference rows", RR_ROWS, [
            (2, "add", n, None), (3, "add", n + 1, None), (4, "add", n + 2, None), (5, "add", n + 3, None),
            (6, "add", n + 4, None), (7, "skip", None, "mode DMR is not one the scanner can receive"),
            (8, "bad", None, None)], scan_list=0),
        channel_case("RadioReference rows in the second layout, with inputs", RR_ROWS_2, [
            (2, "add", n, None), (3, "add", n + 2, None), (4, "add", n + 3, None), (5, "add", n + 4, None),
            (6, "add", n + 5, None)], inputs=True),
        channel_case("a county list: no notes on zero inputs or left-out rows, a clear reason for trunked rows", COUNTY_ROWS, [
            (2, "add", n, None), (3, "skip", None, TRUNKED.format("Project 25")), (4, "add", n + 1, None),
            (5, "skip", None, TRUNKED.format("Motorola"))],
            inputs=True),
        channel_case("an OpenPSR export: change, delete, add, and problems", rows(
            "object,tag,frequency_mhz,squelch,delete",
            "0,RENAMED,,,", "1,,,,yes", ",NEW,155.0,ctcss:146.2,", ",NO FREQ,,,", "2,,,ctcss:99.9,", "0,TWICE,,,",
            "3,,,,maybe"), [
            (2, "change", 0, None), (3, "delete", 1, None), (4, "add", 1, None), (5, "bad", None, None),
            (6, "bad", None, None), (7, "bad", None, None), (8, "bad", None, None)]),
        channel_case("a custom file read as custom, with an unchanged row", rows(
            "Object,Name,Freq", f"0,{SAMPLE_RECORDS[0][4:20].decode().rstrip()},", ",HUNDRED,100000"),
            [(2, "change", 0, None), (3, "add", n, None)]),
        channel_case("a channel deleted and added again by the same file", rows(
            "Object,Name,Freq,Delete", "0,,,yes", ",AGAIN,146.52,", ",TWICE,146.52,"),
            [(2, "delete", 0, None), (3, "add", 0, None), (4, "skip", None, added)]),
    ]
    talkgroup = [
        talkgroup_case("RadioReference talkgroups, TDMA and encrypted left out by default", RR_TALKGROUPS, [
            (2, "skip", "this system already has ID 100, or an earlier row adds it"),
            (3, "add", None), (4, "skip", "encrypted (Mode DE)"), (5, "skip", "TDMA (Mode TD)"),
            (6, "skip", "this system already has ID 200, or an earlier row adds it"),
            (7, "bad", None)]),
        talkgroup_case("RadioReference talkgroups, TDMA kept, on scan list 7", RR_TALKGROUPS, [
            (2, "skip", "this system already has ID 100, or an earlier row adds it"),
            (3, "add", None), (4, "skip", "encrypted (Mode DE)"), (5, "add", None),
            (6, "skip", "this system already has ID 200, or an earlier row adds it"),
            (7, "bad", None)], skip_tdma=False, scan_list=7),
        talkgroup_case("RadioReference LTR talkgroups: the decimal is area, home repeater and user run together", LTR_TGS, [
            (2, "add", None), (3, "add", None), (4, "add", None), (5, "bad", None), (6, "add", None)], "ltr"),
        talkgroup_case("object numbers change and delete this system's talkgroups only", rr_tg, [
            (2, "change", a, None), (3, "delete", b, None), (4, "bad", None), (5, "add", b, None),
            (6, "bad", None)]),
        talkgroup_case("a talkgroup deleted and added again by the same file, repeats skipped", rows(
            "Object,ID,Name,Delete", f"{a},,,yes", ",100,AGAIN,", ",100,TWICE,", ",101,STILL THERE,"), [
            (2, "delete", a, None), (3, "add", a, None),
            (4, "skip", "this system already has ID 100, or an earlier row adds it"),
            (5, "skip", "this system already has ID 101, or an earlier row adds it")], skip_repeats=True),
    ]
    return dict(csvText=[dict(text=t, rows=r) for t, r in CSV_TEXT],
                baseHex={str(i): r.hex() for i, r in enumerate(SAMPLE_RECORDS)}, header=HEADER.hex(),
                trunkChanges=changes(csvio_base(), trunk), system=head, otherSystem=other, ltrSystem=ltr,
                rrSystems=rr_systems(), rrHelpers=rr_helpers(),
                frequencies=[dict(text=t, hz=hz) for t, hz in FREQUENCIES],
                squelch=[dict(text=t, result=r, warnings=n) for t, r, n in SQUELCH],
                chirpSquelch=[dict(cells=c, txTone=tx, result=r, warnings=n) for c, tx, r, n in CHIRP_SQUELCH],
                detect=detect, channels=channel, talkgroups=talkgroup)
