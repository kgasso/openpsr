# SPDX-License-Identifier: GPL-3.0-or-later
"""Extra checks against real downloads in the gitignored research/ folder.

Skipped automatically when the images are absent (e.g. a fresh clone). Only
object 6 (the owner's disposable "TEST OBJECT") is asserted by value; every
in-use object is checked for a byte-identical decode/encode round trip.
"""
import pytest

from openpsr.radios.psr500.image import Image

from conftest import RESEARCH_IMAGES

DIFFS = RESEARCH_IMAGES / "diffs"
real = pytest.mark.skipif(not RESEARCH_IMAGES.is_dir(), reason="research/images not present")


def _all_images():
    if not RESEARCH_IMAGES.is_dir():
        return []
    return sorted(RESEARCH_IMAGES.glob("*.bin")) + sorted(DIFFS.glob("*.bin"))


@real
@pytest.mark.parametrize("path", _all_images(), ids=lambda p: p.name)
def test_round_trip_every_in_use_object(path):
    img = Image.load(path)
    original = img.tobytes()
    used = img.used_indices()
    assert used, "no objects in use"
    for n in used:
        rec = img.get_conventional(n)
        assert rec.encode(img.raw_record(n)) == img.raw_record(n), f"object {n}"
        img.set_conventional(n, rec)
    assert img.tobytes() == original


@real
@pytest.mark.parametrize("name,check", [
    ("00_add_obj6.bin", lambda r: (r.tag, r.frequency_hz, r.mode, r.delay_seconds)
        == ("TEST OBJECT", 147_300_000, 3, 1.0)),
    ("01_mode_am.bin", lambda r: r.mode == 0),
    ("02_mode_fm.bin", lambda r: r.mode == 1),
    ("03_mode_nfm.bin", lambda r: r.mode == 2),
    ("04_delay_off.bin", lambda r: not r.delay_enabled),
    ("05_delay_25.bin", lambda r: r.delay_enabled and r.delay_seconds == 25.0),
    ("06_priority.bin", lambda r: r.priority),
    ("07_lockout.bin", lambda r: r.lockout),
    ("08_supertrack_off.bin", lambda r: not r.super_track),
    ("09_audioboost.bin", lambda r: r.audio_boost),
    ("10_dagc_off.bin", lambda r: not r.digital_agc),
    ("11_atten.bin", lambda r: r.attenuator),
    ("12_alarm_dtmf.bin", lambda r: r.alarm == 7),
    ("13_led_5.bin", lambda r: r.led_color == 5),
    ("14_led_latch.bin", lambda r: r.led_latch),
    ("15_led_flash.bin", lambda r: r.led_flash),
    ("16_backlight.bin", lambda r: r.backlight == 2),
    ("17_ctcss.bin", lambda r: (r.squelch_type, r.squelch_value) == (1, 13)),
    ("18_dcs.bin", lambda r: (r.squelch_type, r.squelch_value) == (2, 6)),
    ("19_nac.bin", lambda r: (r.squelch_type, r.squelch_value) == (3, 0x293)),
    ("20_scanlists.bin", lambda r: (r.scan_lists, r.favorites, r.skywarn)
        == (frozenset({2, 20}), True, True)),
    ("21_backlight_flash-to-on.bin", lambda r: r.backlight == 1),
    ("22_backlight_on-to-off.bin", lambda r: r.backlight == 0),
    ("23_list20_only.bin", lambda r: (r.scan_lists, r.favorites, r.skywarn)
        == (frozenset({20}), False, False)),
])
def test_diff_series_object_6(name, check):
    path = DIFFS / name
    if not path.exists():
        pytest.skip(f"{name} not present")
    assert check(Image.load(path).get_conventional(6))


@real
def test_noop_images_identical():
    a, b = DIFFS / "24_noop.bin", DIFFS / "25_noop2.bin"
    if not (a.exists() and b.exists()):
        pytest.skip("noop images not present")
    assert a.read_bytes() == b.read_bytes()


def _every_image():
    if not RESEARCH_IMAGES.is_dir():
        return []
    return sorted(RESEARCH_IMAGES.rglob("*.bin"))


@real
@pytest.mark.parametrize("path", _every_image(), ids=lambda p: p.name)
def test_general_checksum_and_round_trip(path):
    """The checksum rule holds on every real image, and decode->encode is identical."""
    from openpsr.radios.psr500.general import decode_general, encode_general, general_checksum_ok
    data = Image.load(path).tobytes()
    assert general_checksum_ok(data)
    assert encode_general(decode_general(data), data) == data
    from openpsr.radios.psr500.advanced import decode_advanced, encode_advanced
    assert encode_advanced(decode_advanced(data), data) == data
    from openpsr.radios.psr500.trunking import (decode_talkgroup, decode_trunk_system, encode_talkgroup,
                                  encode_trunk_system, list_talkgroups, list_trunk_systems)
    for head in list_trunk_systems(data):
        assert encode_trunk_system(decode_trunk_system(data, head), data, head) == data
    for i in list_talkgroups(data):
        assert encode_talkgroup(decode_talkgroup(data, i), data, i) == data


@real
@pytest.mark.parametrize("path", _every_image(), ids=lambda p: p.name)
def test_channel_csv_and_json_round_trips_change_nothing(path):
    import io
    import json
    from openpsr.radios.psr500 import config
    from openpsr.radios.psr500.csvio import export_csv, import_csv
    image = Image.load(path)
    original = image.tobytes()
    out = io.StringIO()
    export_csv(image, out)
    import_csv(image, io.StringIO(out.getvalue()))
    assert image.tobytes() == original
    assert config.apply(image, json.loads(json.dumps(config.dump(image)))) == []
    assert image.tobytes() == original
