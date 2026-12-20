# SPDX-License-Identifier: GPL-3.0-or-later
"""Reading .gr5 files, and copying from one on the command line."""
import json

import pytest

from conftest import ROOT
from openpsr import cli
from openpsr.radios.psr500.gr5 import Gr5Error, is_gr5, read_gr5
from openpsr.radios.psr500.image import Image
from synthetic import build_image, general_header, scene_image

V = json.loads((ROOT / "spec" / "vectors" / "psr500" / "gr5.json").read_text(encoding="utf-8"))
TEXT = V["text"].encode("latin-1")


def test_vector_file():
    expected = bytearray(scene_image({int(i): int.from_bytes(bytes.fromhex(h), "little") for i, h in V["table"].items()},
                                     {int(i): bytes.fromhex(h) for i, h in V["objects"].items()}))
    expected[:2] = b"\x01\x05"
    got = read_gr5(TEXT)
    assert got.skipped == V["skipped"] and got.image == bytes(expected)
    assert is_gr5(TEXT) and not is_gr5(bytes(100))


@pytest.mark.parametrize("case", V["refused"], ids=lambda c: c["name"])
def test_refused(case):
    with pytest.raises(Gr5Error):
        read_gr5(case["text"].encode("latin-1"))


@pytest.fixture
def mine(tmp_path):
    data = bytearray(build_image())
    header = general_header()
    data[:len(header)] = header
    path = tmp_path / "mine.bin"
    path.write_bytes(bytes(data))
    return path


def test_copy_from_a_gr5_file(mine, tmp_path, capsys):
    gr5 = tmp_path / "other.gr5"
    gr5.write_bytes(TEXT)
    out = tmp_path / "out.bin"
    assert cli.main(["copy-from", str(mine), str(gr5), "--channels", "all", "--systems", "all",
                     "--searches", "all", "--sweepers", "all", "-o", str(out)]) == 0
    said = capsys.readouterr().out
    assert "this is an ARC500 file" in said and "left out, line 8 (channel BAD ALARM)" in said
    image, before = Image.load(out), Image.load(mine)
    assert len(image.used_indices()) == 8 and len(image.talkgroups()) == 4
    assert (len(image.trunk_systems()), len(image.search_objects()), len(image.sweepers())) == (3, 4, 2)
    assert image.get_general() == before.get_general()  # the file's settings are not taken


def test_list_trunking_and_search_open_a_gr5_file(tmp_path, capsys):
    gr5 = tmp_path / "other.gr5"
    gr5.write_bytes(TEXT)
    for command, expected in (("list", "4 conventional channel(s)"), ("trunking", "System "), ("search", "")):
        assert cli.main([command, str(gr5)]) == 0
        said = capsys.readouterr().out
        assert "this is an ARC500 file" in said and "left out, line 8 (channel BAD ALARM)" in said
        assert expected in said
    assert cli.main(["list", str(gr5)]) == 0
    said = capsys.readouterr().out
    image = Image(read_gr5(TEXT).image)
    assert f"{len(image.trunk_systems())} trunking systems" in said and f"{len(image.talkgroups())} talkgroups" in said


def test_a_gr5_file_of_another_version_is_refused_by_list(tmp_path, capsys):
    gr5 = tmp_path / "new.gr5"
    gr5.write_bytes(TEXT.replace(b"V1.00", b"V9.00"))
    assert cli.main(["list", str(gr5)]) == 1
    assert "not a .gr5 file this tool understands" in capsys.readouterr().out


def test_copy_from_a_gr5_file_of_another_version(mine, tmp_path, capsys):
    gr5 = tmp_path / "new.gr5"
    gr5.write_bytes(TEXT.replace(b"V1.00", b"V9.00"))
    out = tmp_path / "out.bin"
    assert cli.main(["copy-from", str(mine), str(gr5), "--channels", "all", "-o", str(out)]) == 1
    assert not out.exists() and "not a .gr5 file this tool understands" in capsys.readouterr().out
