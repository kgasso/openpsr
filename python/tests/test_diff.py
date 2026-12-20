# SPDX-License-Identifier: GPL-3.0-or-later
"""`openpsr diff`: what differs between two image files."""
import pytest

from openpsr import cli
from synthetic import build_image, general_header


@pytest.fixture
def mine(tmp_path):
    data = bytearray(build_image())
    header = general_header()
    data[:len(header)] = header
    path = tmp_path / "mine.bin"
    path.write_bytes(bytes(data))
    return path


@pytest.fixture
def plus_one(mine, tmp_path):
    out = tmp_path / "plus.bin"
    assert cli.main(["add", str(mine), "channel", "--name", "NEW ONE", "--freq", "146.52", "-o", str(out)]) == 0
    return out


def test_diff_lists_what_was_added(mine, plus_one, capsys):
    capsys.readouterr()
    assert cli.main(["diff", str(mine), str(plus_one)]) == 0
    said = capsys.readouterr().out
    assert "bytes differ" in said and "1 channel added" in said and "added    146.520 NEW ONE" in said


def test_diff_the_other_way_says_removed(mine, plus_one, capsys):
    capsys.readouterr()
    assert cli.main(["diff", str(plus_one), str(mine)]) == 0
    assert "1 channel removed" in capsys.readouterr().out


def test_identical_files(mine, capsys):
    assert cli.main(["diff", str(mine), str(mine), "--exit-code"]) == 0
    assert "identical" in capsys.readouterr().out


def test_exit_code_flag(mine, plus_one):
    assert cli.main(["diff", str(mine), str(plus_one)]) == 0
    assert cli.main(["diff", str(mine), str(plus_one), "--exit-code"]) == 1


def test_a_gr5_file_is_pointed_to_other_commands(mine, tmp_path, capsys):
    gr5 = tmp_path / "other.gr5"
    gr5.write_bytes(b"GRE file V1.00\r\n")
    assert cli.main(["diff", str(mine), str(gr5)]) == 1
    assert "holds no settings to compare" in capsys.readouterr().out


def test_a_missing_file(mine, tmp_path, capsys):
    assert cli.main(["diff", str(mine), str(tmp_path / "none.bin")]) == 1
    assert "none.bin" in capsys.readouterr().out
