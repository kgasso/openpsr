# SPDX-License-Identifier: GPL-3.0-or-later
"""The list of what a write changes, copying between images, and the commands that use them."""
import dataclasses
import json

import pytest

from conftest import ROOT
from openpsr import cli
from openpsr.radios.psr500.changes import describe_changes, field_changes, summary_line
from openpsr.radios.psr500.formatting import format_mhz, talkgroup_id_text
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.objects import ObjectError, default_conventional, transfer_objects
from openpsr.radios.psr500.trunking import TrunkSystem
from synthetic import build_image, general_header, scene_image


def vectors(name):
    return json.loads((ROOT / "spec" / "vectors" / "psr500" / f"{name}.json").read_text(encoding="utf-8"))


def stored_image(stored, header="0105") -> bytes:
    image = bytearray(scene_image({int(i): int.from_bytes(bytes.fromhex(h), "little") for i, h in stored["table"].items()},
                                  {int(i): bytes.fromhex(h) for i, h in stored["objects"].items()}))
    header = bytes.fromhex(header)
    image[:len(header)] = header
    return bytes(image)


CHANGES, TRANSFER = vectors("changes"), vectors("transfer")


@pytest.mark.parametrize("case", CHANGES["cases"], ids=lambda c: c["name"])
def test_change_vectors(case):
    before = stored_image(CHANGES["before"], CHANGES["before"]["header"])
    got = describe_changes(before, stored_image(case["after"], case["after"]["header"]))
    assert [dataclasses.asdict(g) for g in got.groups] == case["groups"]
    assert (got.hit_counts, got.notes, summary_line(got)) == (case["hitCounts"], [], case["summary"])


def run(dest, spec):
    return transfer_objects(dest, stored_image(TRANSFER["source"]), spec["channels"], spec["systems"],
                            [(g["indices"], g["into"]) for g in spec["talkgroups"]], spec["searches"], spec["sweepers"])


@pytest.mark.parametrize("case", TRANSFER["cases"], ids=lambda c: c["name"])
def test_transfer_vectors(case):
    dest = stored_image(TRANSFER["dest"])
    made = run(dest, case["spec"])
    assert made.channels == case["channels"] and made.talkgroups == case["talkgroups"]
    assert made.searches == case["searches"] and made.sweepers == case["sweepers"]
    assert [dict(source=a, head=b, talkgroups=t) for a, b, t in made.systems] == case["systems"]
    assert {str(i): f"{b:02x}" for i, (a, b) in enumerate(zip(dest, made.image)) if a != b} == case["expectedDiff"]


@pytest.mark.parametrize("case", TRANSFER["invalid"], ids=lambda c: c["name"])
def test_transfer_refuses(case):
    with pytest.raises((ObjectError, ValueError)):
        run(stored_image(TRANSFER[case["dest"]]), case["spec"])


def test_values_as_text():
    assert [format_mhz(hz) for hz in (146_520_000, 851_012_500, 151_015_625)] == ["146.520", "851.0125", "151.01563"]
    assert talkgroup_id_text(4, 100) == "100  (00-124)" and talkgroup_id_text(6, 0x2105) == "8453  (1-01-005)"
    many = {f"k{i}": i for i in range(9)}
    other = {f"k{i}": i + 1 for i in range(9)}
    assert field_changes(many, other)[-1] == "and 3 more"
    assert describe_changes(b"", b"").notes[0].startswith("The two memories could not be compared")


# ------------------------------------------------------------------- commands

def saved(tmp_path, name, image: Image):
    path = tmp_path / name
    image.save(path)
    return path


def sound_image() -> Image:
    data = bytearray(build_image())
    header = general_header()
    data[:len(header)] = header
    return Image(bytes(data))


@pytest.fixture
def two_files(tmp_path):
    """`mine` has the four sample channels and a system; `other` a channel and a system with two talkgroups."""
    mine = sound_image()
    my_system = mine.add_trunk_system(TrunkSystem(tag="MY SYS", system_type=4))
    other = sound_image()
    other.set_conventional(0, dataclasses.replace(other.get_conventional(0), tag="FROM OTHER"))
    system = other.add_trunk_system(TrunkSystem(tag="THEIRS", system_type=4))
    talkgroups = []
    for tag in ("ONE", "TWO"):
        talkgroups.append(other.add_talkgroup(dataclasses.replace(other.default_talkgroup(system), tag=tag)))
    return (saved(tmp_path, "mine.bin", mine), saved(tmp_path, "other.bin", other), my_system, system, talkgroups)


def test_copy_from(two_files, tmp_path, capsys):
    mine, other, my_system, system, talkgroups = two_files
    before = other.read_bytes()
    out = tmp_path / "out.bin"
    assert cli.main(["copy-from", str(mine), str(other), "--channels", "0", "--systems", str(system),
                     "--talkgroups", str(talkgroups[1]), "--into", str(my_system), "-o", str(out)]) == 0
    image = Image.load(out)
    assert image.get_conventional(4).tag == "FROM OTHER"
    assert sorted((image.get_trunk_system(h).tag) for h in image.trunk_systems()) == ["MY SYS", "THEIRS"]
    owners = sorted((image.get_trunk_system(image.get_talkgroup(n).system_index).tag, image.get_talkgroup(n).tag)
                    for n in image.talkgroups())
    assert owners == [("MY SYS", "TWO"), ("THEIRS", "ONE"), ("THEIRS", "TWO")]
    assert other.read_bytes() == before
    said = capsys.readouterr().out
    assert "copied channel 0 as 4" in said and "with 2 talkgroup(s)" in said


@pytest.mark.parametrize("args, said", [
    ([], "give --channels, --systems, --talkgroups, --searches or --sweepers"),
    (["--channels", "some"], "object numbers or all"),
    (["--talkgroups", "4"], "--talkgroups and --into go together"),
    (["--channels", "0", "--into", "5"], "--talkgroups and --into go together"),
    (["--channels", "900"], "is not a conventional channel"),
])
def test_copy_from_refuses(two_files, tmp_path, capsys, args, said):
    mine, other, *_ = two_files
    out = tmp_path / "out.bin"
    assert cli.main(["copy-from", str(mine), str(other), *args, "-o", str(out)]) == 1
    assert not out.exists() and said in capsys.readouterr().out


def test_copy_from_refuses_a_file_that_is_not_an_image(two_files, tmp_path, capsys):
    mine = two_files[0]
    bad = tmp_path / "bad.bin"
    bad.write_bytes(bytes(65408))
    out = tmp_path / "out.bin"
    assert cli.main(["copy-from", str(mine), str(bad), "--channels", "0", "-o", str(out)]) == 1
    assert not out.exists() and "bad.bin" in capsys.readouterr().out


def test_the_upload_listing_is_short_and_printable(capsys):
    before = sound_image()
    after = Image(before.tobytes())
    after.set_conventional(0, dataclasses.replace(after.get_conventional(0), tag="RENAMED"))
    for i in range(45):
        after.add_conventional(dataclasses.replace(default_conventional(), tag=f"NEW {i}", frequency_hz=150_000_000))
    cli._print_changes(before.tobytes(), after.tobytes())
    out = capsys.readouterr().out
    assert "What will change: 45 channels added, 1 channel changed." in out
    assert 'Tag: "SIMPLEX 2M" -> "RENAMED"' in out and "→" not in out
    assert out.count("added    150.000 NEW") == 40 and "added    and 5 more" in out
