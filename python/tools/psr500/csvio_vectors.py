# SPDX-License-Identifier: GPL-3.0-or-later
"""Channel CSV vectors for spec/vectors/psr500/csvio.json.

Imported by gen_vectors.py. The image, the export text and every expectation are written out by hand;
the bytes each good import changes are taken from the Python implementation and asserted against the
fields written here.
"""
import io

from openpsr.radios.psr500.csvio import CsvError, export_csv, import_csv
from openpsr.radios.psr500.image import Image
from synthetic import HEADER, SAMPLE_RECORDS, scene_image

HEAD = ("object,tag,frequency_mhz,mode,squelch,super_track,delay_s,priority,digital_agc,attenuator,"
        "backlight,lockout,audio_boost,alarm,led_color,led_latch,led_flash,scan_lists")


def base():
    n = len(SAMPLE_RECORDS)
    image = bytearray(scene_image({i: 0x0FFF for i in range(n)}, dict(enumerate(SAMPLE_RECORDS))))
    image[:len(HEADER)] = HEADER
    return bytes(image)


def lines(*rows):
    return "\n".join(rows) + "\n"


def good(name, text, updated=(), added=(), deleted=(), check=None):
    image = Image(base())
    done = import_csv(image, io.StringIO(text))
    assert (done.updated, done.added, done.deleted) == (list(updated), list(added), list(deleted)), (name, done)
    if check:
        check(image)
    before, after = base(), image.tobytes()
    changes = {str(i): f"{after[i]:02x}" for i in range(len(after)) if after[i] != before[i]}
    return dict(name=name, csv=text, updated=list(updated), added=list(added), deleted=list(deleted), changes=changes)


def bad(name, text, *said):
    image = Image(base())
    try:
        import_csv(image, io.StringIO(text))
    except CsvError as e:
        problems = str(e).split("\n")
        assert len(problems) == len(said) and all(w in p for w, p in zip(said, problems)), (name, problems)
        assert image.tobytes() == base(), name
        return dict(name=name, csv=text, problems=list(said))
    raise AssertionError(f"{name}: was accepted")


def csvio():
    out = io.StringIO()
    export_csv(Image(base()), out)

    def new_channel(image):
        r = image.get_conventional(4)
        assert (r.tag, r.frequency_hz, r.squelch_type, r.squelch_value) == ("NEW ONE", 155_000_000, 1, 24)
        assert r.scan_lists == frozenset({1}) and r.delay_enabled and r.delay_tenths == 20 and r.digital_agc

    def reuses(image):
        assert image.get_conventional(1).tag == "TAKES 1" and image.get_conventional(1).frequency_hz == 155_250_000

    return dict(
        baseHex={str(i): r.hex() for i, r in enumerate(SAMPLE_RECORDS)},
        header=HEADER.hex(),
        export=out.getvalue(),
        good=[
            good("what was exported changes nothing", out.getvalue(), updated=[0, 1, 2, 3]),
            good("sparse change", lines("object,tag,led_color", "0,RENAMED,5"), updated=[0]),
            good("every kind of cell", lines(
                "object,frequency_mhz,mode,squelch,delay_s,scan_lists,alarm,backlight,priority",
                "1,146.5225,nfm,dcs:023,off,2 20 fav sky,DTMF,flash,yes",
                "2,851.0125,auto,nac:1ab,25,-,none,#3,no"), updated=[1, 2]),
            good("a tone or code by its place in the list, up to the last", lines("object,squelch", "0,ctcss:#50", "1,dcs:#112"),
                 updated=[0, 1]),
            good("a blank object adds a channel", lines("object,tag,frequency_mhz,squelch", ",NEW ONE,155.0,ctcss:146.2"),
                 added=[4], check=new_channel),
            good("delete, then add into the freed slot", lines("object,tag,frequency_mhz,delete", ",TAKES 1,155.25,",
                                                              "1,,,yes", "0,KEPT,,no"),
                 updated=[0], added=[1], deleted=[1], check=reuses),
            good("semicolons and a byte-order mark", "\ufeffobject;tag\r\n3;SEMI\r\n", updated=[3]),
            good("blank rows are ignored", lines("object,tag", ",", " , ", "0,AFTER BLANKS"), updated=[0]),
        ],
        bad=[
            bad("no object column", lines("tag", "X"), "'object' column"),
            bad("unknown column", lines("object,color", "0,1"), "unknown column"),
            bad("channel that is not there", lines("object,tag", "99,X"), "not in use"),
            bad("object twice", lines("object,tag", "0,X", "0,Y"), "twice"),
            bad("bad object number", lines("object,tag", "zero,X"), "bad object"),
            bad("new channel without a frequency", lines("object,tag", ",NO FREQ"), "needs frequency_mhz"),
            bad("delete without a number", lines("object,delete", ",yes"), "needs its object number"),
            bad("delete cell that is not yes or no", lines("object,delete", "0,maybe"), "yes/no"),
            bad("off the frequency grid", lines("object,frequency_mhz", "0,146.52001"), "multiple of"),
            bad("tone not in the list", lines("object,squelch", "0,ctcss:99.9"), "not in the CTCSS"),
            bad("tone past the end of the list", lines("object,squelch", "0,ctcss:#51"), "past the end of the CTCSS list"),
            bad("code past the end of the list", lines("object,squelch", "0,dcs:#113"), "past the end of the DCS list"),
            bad("a place that is no number", lines("object,squelch", "0,ctcss:#-1"), "bad squelch index"),
            bad("delay out of range", lines("object,delay_s", "0,30"), "0.5..25"),
            bad("LED color by name", lines("object,led_color", "0,Blue"), "preset number"),
            bad("every bad row is listed, and none applied",
                lines("object,tag,mode", "0,FINE,", "1,,SSB", "2,THIS NAME IS TOO LONG,", ",NEW,"),
                "unknown mode", "longer than 16", "needs frequency_mhz"),
        ])
