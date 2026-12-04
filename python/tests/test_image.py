# SPDX-License-Identifier: GPL-3.0-or-later
import dataclasses

import pytest

from openpsr.radios.psr500.image import MAX_OBJECTS, Image, ImageError, validate

from synthetic import OBJECT_BASE, SAMPLE_RECORDS, build_image


def test_validate_rejects_bad_size_and_header():
    assert validate(build_image()) == []
    assert any("size" in p for p in validate(b"\x01\x05\x3f\x00" + bytes(10)))
    wrong_header = b"\x09" + build_image()[1:]
    assert any("header" in p for p in validate(wrong_header))
    with pytest.raises(ImageError):
        Image(wrong_header)


def test_used_indices_and_states(image_bytes):
    img = Image(image_bytes)
    assert img.used_indices() == list(range(len(SAMPLE_RECORDS)))
    assert img.object_state(len(SAMPLE_RECORDS)) == "free"
    odd = bytearray(image_bytes)
    odd[0x980 + 2 * 10:0x980 + 2 * 10 + 2] = b"\x12\x34"
    assert Image(odd).object_state(10) == "unknown"
    assert 10 not in Image(odd).used_indices()
    with pytest.raises(IndexError):
        img.object_state(MAX_OBJECTS)


def test_decode_all_and_noop_reencode_is_identical(image_bytes):
    img = Image(image_bytes)
    for n, rec in img.conventional_objects():
        img.set_conventional(n, rec)
    assert img.tobytes() == image_bytes


def test_edit_changes_only_that_record(image_bytes):
    img = Image(image_bytes)
    rec = img.get_conventional(1)
    img.set_conventional(1, dataclasses.replace(rec, tag="CHANGED", mode=0))
    new = img.tobytes()
    diff = [i for i in range(len(new)) if new[i] != image_bytes[i]]
    lo, hi = OBJECT_BASE + 32, OBJECT_BASE + 64
    assert diff and all(lo <= i < hi for i in diff)
    assert Image(new).get_conventional(1).tag == "CHANGED"


def test_cannot_edit_or_read_free_object(image_bytes):
    img = Image(image_bytes)
    n = len(SAMPLE_RECORDS)
    with pytest.raises(ValueError, match="not in use"):
        img.get_conventional(n)
    with pytest.raises(ValueError, match="add_conventional"):
        img.set_conventional(n, img.get_conventional(0))


def test_save_load(tmp_path, image_bytes):
    p = tmp_path / "x.bin"
    Image(image_bytes).save(p)
    assert Image.load(p).tobytes() == image_bytes
