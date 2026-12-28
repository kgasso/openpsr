# SPDX-License-Identifier: GPL-3.0-or-later
import dataclasses
import random

import pytest

from openpsr.radios.psr500.conventional import Conventional, describe_lists, describe_squelch

from synthetic import SAMPLE_RECORDS, raw_record


def test_decode_known_fields():
    r = Conventional.decode(SAMPLE_RECORDS[1])
    assert r.tag == "TEST REPEATER"
    assert r.frequency_hz == 147_300_000
    assert (r.mode, r.squelch_type, r.squelch_value) == (1, 1, 13)  # FM, CTCSS idx 13
    assert describe_squelch(r) == "CTCSS 100.0"
    assert r.priority and r.digital_agc and r.delay_enabled and r.backlight == 1
    assert r.scan_lists == frozenset({1, 2})
    assert r.delay_seconds == 2.0


def test_decode_p25_record():
    r = Conventional.decode(SAMPLE_RECORDS[3])
    assert describe_squelch(r) == "NAC 293"
    assert r.alarm == 7 and r.led_latch and r.led_color == 5 and r.led_flash
    assert r.scan_lists == frozenset({1, 20}) and r.favorites and r.skywarn
    assert describe_lists(r) == "01 20 Fav Sky"
    assert r.delay_seconds == 25.0


@pytest.mark.parametrize("raw", SAMPLE_RECORDS)
def test_round_trip_is_byte_identical(raw):
    assert Conventional.decode(raw).encode(raw) == raw


def test_round_trip_arbitrary_bytes():
    """Unknown bits and bytes (incl. +0x14, +0x18, spare bits) must survive."""
    rng = random.Random(42)
    for _ in range(2000):
        raw = rng.randbytes(32)
        assert Conventional.decode(raw).encode(raw) == raw


def test_unknown_bytes_preserved_on_edit():
    raw = raw_record(unknown_18=b"\xab\xcd", terminator=0x7E, mode_sq=0x03 | 0x80 | 0x0C)
    r = dataclasses.replace(Conventional.decode(raw), frequency_hz=155_000_000)
    new = r.encode(raw)
    assert new[0x18:0x1A] == b"\xab\xcd" and new[0x14] == 0x7E
    assert new[0x1D] & 0x0C == 0x0C
    assert new[0x1A:0x1D] == (155_000_000 // 625).to_bytes(3, "little")
    changed = {i for i in range(32) if new[i] != raw[i]}
    assert changed <= {0x1A, 0x1B, 0x1C} and changed  # only frequency bytes move


# Known answers: the byte each single-setting change altered on a scanner download
# (record layout in docs/radios/psr500/memory-map.md).
def _enc():
    base = raw_record(flags_a=0x42, alert=0, mode_sq=0x03 | 0x80)
    return Conventional.decode(base), base, None


@pytest.mark.parametrize("change,offset,expected", [
    ({"mode": 0}, 0x1D, 0x80),                                  # AM
    ({"mode": 2}, 0x1D, 0x82),                                  # NFM
    ({"priority": True}, 0x15, 0x43),
    ({"lockout": True}, 0x15, 0x62),
    ({"super_track": False}, 0x1D, 0x03),
    ({"audio_boost": True}, 0x15, 0xC2),
    ({"digital_agc": False}, 0x15, 0x40),
    ({"attenuator": True}, 0x15, 0x46),
    ({"backlight": 2}, 0x15, 0x52),
    ({"alarm": 7}, 0x16, 0x07),
    ({"led_color": 5}, 0x16, 0x50),
    ({"led_latch": True}, 0x16, 0x08),
    ({"led_flash": True}, 0x16, 0x80),
    ({"delay_tenths": 250}, 0x17, 0xFA),
    ({"delay_enabled": False}, 0x15, 0x02),
    ({"squelch_type": 1, "squelch_value": 13}, 0x1D, 0x93),    # CTCSS 100.0
    ({"squelch_type": 2, "squelch_value": 6}, 0x1D, 0xA3),     # DCS idx 6
    ({"squelch_type": 3, "squelch_value": 0x293}, 0x1D, 0xB3), # NAC 293
])
def test_single_field_edits(change, offset, expected):
    rec, base, _ = _enc()
    rec = dataclasses.replace(rec, **change)
    new = rec.encode(base)
    assert new[offset] == expected
    assert sum(a != b for a, b in zip(new, base)) <= 3


def test_nac_value_bytes():
    rec, base, _ = _enc()
    new = dataclasses.replace(rec, squelch_type=3, squelch_value=0x293).encode(base)
    assert new[0x1E:0x20] == b"\x93\x02"


def test_scan_list_bits():
    rec, base, _ = _enc()
    new = dataclasses.replace(rec, scan_lists=frozenset({2, 20}), favorites=True,
                              skywarn=True).encode(base)
    assert new[0:4] == bytes.fromhex("00 02 00 38")
    new = dataclasses.replace(rec, scan_lists=frozenset({20}), favorites=False,
                              skywarn=False).encode(base)
    assert new[0:4] == bytes.fromhex("00 00 00 08")


def test_scan_list_unowned_bits_preserved():
    # byte 0 (object kind) and bits 6-7 of byte 3 are not scan list bits
    base = bytearray(raw_record(lists_lo=0, lists_hi=0x00C0))
    base[0] = 0x5A
    base = bytes(base)
    rec = Conventional.decode(base)
    assert rec.scan_lists == frozenset() and not rec.favorites
    new = dataclasses.replace(rec, favorites=True, scan_lists=frozenset({9, 16})).encode(base)
    assert new[0:4] == bytes([0x5A, 0x00, 0x81, 0xD0])


def test_tag_edit_and_untouched_padding():
    rec, base, _ = _enc()
    new = dataclasses.replace(rec, tag="NEW NAME").encode(base)
    assert new[4:0x14] == b"NEW NAME        "
    # an unchanged tag keeps its original bytes even if padding was unusual
    odd = bytearray(base)
    odd[4:0x14] = b"AB\x00\x00" + b" " * 12
    r2 = Conventional.decode(bytes(odd))
    assert r2.encode(bytes(odd)) == bytes(odd)


@pytest.mark.parametrize("change", [
    {"tag": "X" * 17}, {"tag": "café"}, {"tag": "A\tB"}, {"tag": "A\x7f"}, {"frequency_hz": 146_520_001},
    {"mode": 4}, {"scan_lists": frozenset({21})}, {"scan_lists": frozenset({0})},
    {"led_color": 8}, {"delay_tenths": 256}, {"backlight": 4},
])
def test_invalid_values_rejected(change):
    rec, base, _ = _enc()
    with pytest.raises(ValueError):
        dataclasses.replace(rec, **change).encode(base)


def test_bad_record_sizes():
    with pytest.raises(ValueError):
        Conventional.decode(b"\x00" * 31)
    with pytest.raises(ValueError):
        Conventional().encode(b"\x00" * 31)


def test_dcs_code_list_order():
    from openpsr.radios.psr500.conventional import DCS_CODES
    assert len(DCS_CODES) == 113 and DCS_CODES[0] is None
    assert DCS_CODES[6] == "023" and DCS_CODES[-1] == "754"
    assert list(DCS_CODES[1:]) == sorted(DCS_CODES[1:])
    r = Conventional.decode(SAMPLE_RECORDS[3])
    assert describe_squelch(dataclasses.replace(r, squelch_type=2, squelch_value=6)) == "DCS 023"
    assert describe_squelch(dataclasses.replace(r, squelch_type=2, squelch_value=200)) == "DCS #200"
