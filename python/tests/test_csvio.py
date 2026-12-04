# SPDX-License-Identifier: GPL-3.0-or-later
import io

import pytest

from openpsr.radios.psr500.csvio import COLUMNS, CsvError, export_csv, import_csv
from openpsr.radios.psr500.image import Image


def _export(image):
    buf = io.StringIO()
    n = export_csv(image, buf)
    return buf.getvalue(), n


def test_export_header_and_rows(image_bytes):
    text, n = _export(Image(image_bytes))
    lines = text.splitlines()
    assert lines[0] == ",".join(COLUMNS) and n == len(lines) - 1 == 4
    assert "TEST REPEATER,147.300000,FM,ctcss:100.0" in text
    assert "nac:293" in text and "dcs:023" in text


def test_led_color_is_written_as_a_preset_number(image_bytes):
    img = _imp(image_bytes, ["object,led_color", "0,3"])
    text, _ = _export(img)
    header, first = (line.split(",") for line in text.splitlines()[:2])
    assert first[header.index("led_color")] == "3"


def test_export_import_round_trip_is_byte_identical(image_bytes):
    img = Image(image_bytes)
    text, _ = _export(img)
    done = import_csv(img, io.StringIO(text))
    assert (done.updated, done.added, done.deleted) == ([0, 1, 2, 3], [], [])
    assert img.tobytes() == image_bytes


def _imp(image_bytes, rows):
    img = Image(image_bytes)
    csv_text = "\n".join(rows) + "\n"
    import_csv(img, io.StringIO(csv_text))
    return img


def test_sparse_edit_changes_only_named_fields(image_bytes):
    img = _imp(image_bytes, ["object,tag,frequency_mhz", "0,NEW TAG,146.550"])
    r = img.get_conventional(0)
    assert (r.tag, r.frequency_hz) == ("NEW TAG", 146_550_000)
    orig = Image(image_bytes).get_conventional(0)
    assert r.mode == orig.mode and r.scan_lists == orig.scan_lists
    new = img.tobytes()
    assert sum(a != b for a, b in zip(new, image_bytes)) <= 20


def test_squelch_and_lists_and_delay_parsing(image_bytes):
    img = _imp(image_bytes, [
        "object,squelch,scan_lists,delay_s,led_color,alarm,backlight,priority",
        "0,ctcss:146.2,2 20 fav sky,25,5,DTMF,flash,yes",
        "1,nac:1ab,-,off,,,,",
    ])
    r0 = img.get_conventional(0)
    assert (r0.squelch_type, r0.squelch_value) == (1, 24)
    assert r0.scan_lists == frozenset({2, 20}) and r0.favorites and r0.skywarn
    assert r0.delay_enabled and r0.delay_tenths == 250
    assert (r0.led_color, r0.alarm, r0.backlight, r0.priority) == (5, 7, 2, True)
    r1 = img.get_conventional(1)
    assert (r1.squelch_type, r1.squelch_value) == (3, 0x1AB)
    assert r1.scan_lists == frozenset() and not r1.delay_enabled


@pytest.mark.parametrize("rows,msg", [
    (["object,tag", "99,X"], "not in use"),
    (["object,tag", "0,X", "0,Y"], "twice"),
    (["object,tag", "zero,X"], "bad object"),
    (["object,mode", "0,SSB"], "unknown mode"),
    (["object,frequency_mhz", "0,146.52001"], "multiple of"),
    (["object,frequency_mhz", "0,abc"], "bad frequency"),
    (["object,squelch", "0,ctcss:99.9"], "not in the CTCSS"),
    (["object,squelch", "0,nac:FFFF"], "12-bit"),
    (["object,squelch", "0,dcs:999"], "not in the DCS"),
    (["object,delay_s", "0,0.3"], "0.5..25"),
    (["object,delay_s", "0,30"], "0.5..25"),
    (["object,scan_lists", "0,21"], "bad scan list"),
    (["object,priority", "0,maybe"], "yes/no"),
    (["object,led_color", "0,Blue"], "preset number, 0 to 7"),
    (["object,led_color", "0,8"], "preset number, 0 to 7"),
    (["object,tag", "0,THIS NAME IS TOO LONG"], "longer than 16"),
    (["object,bogus", "0,1"], "unknown column"),
    (["tag", "X"], "'object' column"),
])
def test_bad_input_rejected_without_touching_image(image_bytes, rows, msg):
    img = Image(image_bytes)
    with pytest.raises(CsvError, match=msg):
        import_csv(img, io.StringIO("\n".join(rows) + "\n"))
    assert img.tobytes() == image_bytes


def test_bad_late_row_leaves_earlier_rows_unapplied(image_bytes):
    img = Image(image_bytes)
    with pytest.raises(CsvError):
        import_csv(img, io.StringIO("object,tag\n0,GOOD\n1,THIS NAME IS TOO LONG\n"))
    assert img.tobytes() == image_bytes
