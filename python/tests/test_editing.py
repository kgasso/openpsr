# SPDX-License-Identifier: GPL-3.0-or-later
"""The problem list, scan list actions, welcome alignment, moving objects, and the commands that use them."""
import dataclasses
import json

import pytest

from conftest import ROOT
from openpsr import cli
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.objects import default_conventional, default_trunk_system
from openpsr.radios.psr500.problems import find_problems
from openpsr.radios.psr500.scanlists import apply_list_action, lists_after
from openpsr.radios.psr500.trunking import TrunkSystem
from openpsr.radios.psr500.welcome import align_all
from synthetic import build_image, general_header, scene_image


def vectors(name):
    return json.loads((ROOT / "spec" / "vectors" / "psr500" / f"{name}.json").read_text(encoding="utf-8"))


def stored_image(header, stored) -> bytes:
    image = bytearray(scene_image({int(i): int.from_bytes(bytes.fromhex(h), "little") for i, h in stored["table"].items()},
                                  {int(i): bytes.fromhex(h) for i, h in stored["objects"].items()}))
    header = bytes.fromhex(header)
    image[:len(header)] = header
    return bytes(image)


PROBLEMS, SCANLISTS = vectors("problems"), vectors("scanlists")


@pytest.mark.parametrize("case", PROBLEMS["cases"], ids=lambda c: c["name"])
def test_problem_vectors(case):
    image = stored_image(PROBLEMS["headers"][case["header"]], case)
    assert [dataclasses.asdict(p) for p in find_problems(image)] == case["problems"]


def test_lists_after_vectors():
    for v in SCANLISTS["listsAfter"]:
        assert lists_after(v["lists"], v["action"], v["a"], v["b"]) == v["after"]


@pytest.mark.parametrize("case", SCANLISTS["cases"], ids=lambda c: c["name"])
def test_scan_list_vectors(case):
    base = stored_image(SCANLISTS["header"], SCANLISTS)
    image = Image(base)
    assert apply_list_action(image, case["action"], case["a"], case["b"], case["names"]) == case["changed"]
    assert {str(i): f"{b:02x}" for i, (a, b) in enumerate(zip(base, image.data)) if a != b} == case["expectedDiff"]


@pytest.mark.parametrize("case", vectors("welcome")["cases"], ids=lambda c: c["name"])
def test_welcome_vectors(case):
    assert align_all(case["lines"], case["align"]) == case["expected"]


# ------------------------------------------------------------------- commands

@pytest.fixture
def mine(tmp_path):
    """Four channels (SAMPLE_RECORDS) under a sound general header; the unknown backlight value one holds is cleared."""
    data = bytearray(build_image())
    header = general_header()
    data[:len(header)] = header
    path = tmp_path / "mine.bin"
    image = Image(bytes(data))
    for n, rec in image.conventional_objects():
        if rec.backlight == 3:
            image.set_conventional(n, dataclasses.replace(rec, backlight=0))
    image.save(path)
    return path


def tags(path):
    return {n: r.tag for n, r in Image.load(path).conventional_objects()}


def test_exports_say_when_a_value_is_no_known_setting(mine, tmp_path, capsys):
    image = Image.load(mine)
    first = image.used_indices()[0]
    head = image.add_trunk_system(dataclasses.replace(default_trunk_system(), tag="SYS"))
    image.add_talkgroup(dataclasses.replace(image.default_talkgroup(head), tag="TG", delay_tenths=13))
    image.set_conventional(first, dataclasses.replace(image.get_conventional(first), delay_enabled=True, delay_tenths=13))
    odd = tmp_path / "odd.bin"
    image.save(odd)
    for command in (["export", str(odd)], ["tg-export", str(odd), str(head)]):
        assert cli.main(command) == 0
        out, err = capsys.readouterr()
        assert "1 holds a value that is not a known setting" in err and "Note" not in out
    assert cli.main(["export", str(odd), "--objects", str(image.used_indices()[1])]) == 0
    assert capsys.readouterr().err == ""
    assert cli.main(["dump", str(odd)]) == 0      # nothing stops a write, so nothing is said
    assert capsys.readouterr().err == ""


def test_dump_and_convert_say_when_the_image_cannot_be_written(mine, tmp_path, capsys):
    data = bytearray(mine.read_bytes())
    data[0x0A] ^= 0x01
    damaged = tmp_path / "damaged.bin"
    damaged.write_bytes(bytes(data))
    for command in ("dump", "convert"):
        assert cli.main([command, str(damaged), "-o", str(tmp_path / command)]) == 0
        assert "cannot be written to a scanner until 1 error is fixed" in capsys.readouterr().err
        assert (tmp_path / command).exists()


def test_repair_checksum_makes_a_damaged_image_writable_again(mine, tmp_path, capsys):
    data = bytearray(mine.read_bytes())
    data[0x0A] ^= 0x01
    damaged, out = tmp_path / "damaged.bin", tmp_path / "repaired.bin"
    damaged.write_bytes(bytes(data))
    assert cli.main(["check", str(damaged)]) == 1
    assert "checksum is wrong" in capsys.readouterr().out
    assert cli.main(["repair-checksum", str(damaged), "-o", str(out)]) == 0
    assert out.read_bytes()[:0x6FB] == bytes(data[:0x6FB]) and out.read_bytes()[0x6FD:] == bytes(data[0x6FD:])
    capsys.readouterr()
    assert cli.main(["check", str(out)]) == 0
    assert cli.main(["repair-checksum", str(out), "-o", str(tmp_path / "again.bin")]) == 1
    assert "already right" in capsys.readouterr().out and not (tmp_path / "again.bin").exists()


def test_check_reports_nothing_warnings_and_errors(mine, tmp_path, capsys):
    assert cli.main(["check", str(mine)]) == 0
    assert capsys.readouterr().out == "No problems found.\n"

    image = Image.load(mine)
    image.add_conventional(dataclasses.replace(default_conventional(), tag="EMPTY"))
    image.save(tmp_path / "warned.bin")
    assert cli.main(["check", str(tmp_path / "warned.bin")]) == 0  # advice does not fail the command
    out = capsys.readouterr().out
    assert "warning  conventional  Channel 4 has no frequency." in out and out.endswith("1 warning\n")

    head = image.add_trunk_system(TrunkSystem(tag="GONE", system_type=4))
    talkgroup = image.add_talkgroup(image.default_talkgroup(head))
    image.data[0x0980 + 2 * head:0x0980 + 2 * head + 2] = b"\xff\xff"  # the system's first object, freed
    image.save(tmp_path / "broken.bin")
    assert cli.main(["check", str(tmp_path / "broken.bin")]) == 1
    out = capsys.readouterr().out
    assert f"(object {talkgroup}) belongs to system {head}, which does not exist." in out
    assert "1 error, 1 warning" in out


def test_duplicate_several(mine, tmp_path, capsys):
    out = tmp_path / "out.bin"
    assert cli.main(["duplicate", str(mine), "2", "0", "2", "-o", str(out)]) == 0
    assert tags(out)[4] == tags(mine)[0] and tags(out)[5] == tags(mine)[2] and len(tags(out)) == 6
    said = capsys.readouterr().out
    assert "duplicated channel 0 as 4" in said and "duplicated channel 2 as 5" in said


def test_duplicate_writes_nothing_if_one_object_is_missing(mine, tmp_path, capsys):
    out = tmp_path / "out.bin"
    assert cli.main(["duplicate", str(mine), "0", "900", "-o", str(out)]) == 1
    assert not out.exists() and "there is no object 900" in capsys.readouterr().out


def exported(mine, tmp_path, *extra):
    out = tmp_path / "ch.csv"
    assert cli.main(["export", str(mine), "-o", str(out), "--force", *extra]) == 0
    return [line.split(",")[0] for line in out.read_text(encoding="utf-8").splitlines()[1:]]


def test_export_chosen_channels(mine, tmp_path):
    assert exported(mine, tmp_path) == ["0", "1", "2", "3"]
    assert exported(mine, tmp_path, "--objects", "3", "1") == ["1", "3"]
    assert exported(mine, tmp_path, "--list", "2") == ["1"]  # only TEST REPEATER is on list 2
    assert exported(mine, tmp_path, "--list", "9") == []
    assert exported(mine, tmp_path, "--list", "sky") == exported(mine, tmp_path, "--list", "skywarn")


@pytest.mark.parametrize("extra, said", [(["--objects", "900"], "object 900 is not a conventional channel"),
                                         (["--list", "21"], "bad scan list '21'")])
def test_export_refuses_a_bad_choice_and_keeps_the_old_file(mine, tmp_path, capsys, extra, said):
    out = tmp_path / "ch.csv"
    out.write_text("keep me", encoding="utf-8")
    assert cli.main(["export", str(mine), "-o", str(out), *extra]) == 1
    assert out.read_text(encoding="utf-8") == "keep me" and said in capsys.readouterr().out


@pytest.mark.parametrize("command", [["export"], ["dump"], ["tg-export", "SYSTEM"], ["convert"], ["welcome", "left"],
                                     ["duplicate", "0"]], ids=lambda c: c[0])
def test_an_output_file_is_only_replaced_with_force_and_never_the_input(mine, tmp_path, capsys, command):
    image = Image.load(mine)
    head = image.add_trunk_system(TrunkSystem(tag="TEST SYSTEM", system_type=4))
    source, out = tmp_path / "source.bin", tmp_path / "there.out"
    image.save(source)
    before = source.read_bytes()
    out.write_text("keep me", encoding="utf-8")
    line = [command[0], str(source), *(str(head) if w == "SYSTEM" else w for w in command[1:])]
    assert cli.main([*line, "-o", str(out)]) == 1
    assert "already exists; choose another --out or pass --force" in capsys.readouterr().out
    assert out.read_text(encoding="utf-8") == "keep me"
    assert cli.main([*line, "-o", str(source), "--force"]) == 1
    assert "refusing to overwrite the input image" in capsys.readouterr().out and source.read_bytes() == before
    assert cli.main([*line, "-o", str(out), "--force"]) == 0
    assert out.read_bytes() != b"keep me"


def test_move(mine, tmp_path, capsys):
    out = tmp_path / "out.bin"
    before = tags(mine)
    assert cli.main(["move", str(mine), "3", "up", "--by", "2", "-o", str(out)]) == 0
    assert tags(out) == {0: before[0], 1: before[3], 2: before[1], 3: before[2]}
    assert "channel 3 is now object 1" in capsys.readouterr().out


@pytest.mark.parametrize("args, said", [(["0", "up"], "channel 0 is already the first"),
                                        (["3", "down"], "channel 3 is already the last"),
                                        (["2", "down", "--by", "5"], "can only move 1 place(s) down"),
                                        (["2", "down", "--by", "0"], "--by must be 1 or more")])
def test_move_refuses_to_go_past_an_end(mine, tmp_path, capsys, args, said):
    out = tmp_path / "out.bin"
    assert cli.main(["move", str(mine), *args, "-o", str(out)]) == 1
    assert not out.exists() and said in capsys.readouterr().out


def test_scanlist(mine, tmp_path, capsys):
    out = tmp_path / "out.bin"
    assert cli.main(["scanlist", str(mine), "swap", "1", "2", "--names", "-o", str(out)]) == 0
    image = Image.load(out)
    assert image.get_general().scan_list_names[:2] == ["Scan List 02", "Scan List 01"]
    assert sorted(image.get_conventional(0).scan_lists) == [2]  # SIMPLEX 2M was on list 1
    assert "object(s) changed scan lists" in capsys.readouterr().out


@pytest.mark.parametrize("args, said", [(["copy", "1", "1"], "choose two different lists"),
                                        (["copy", "1", "21"], "numbered 1 to 20"),
                                        (["move", "1", "2", "--names"], "--names applies to copy and swap")])
def test_scanlist_refuses(mine, tmp_path, capsys, args, said):
    out = tmp_path / "out.bin"
    assert cli.main(["scanlist", str(mine), *args, "-o", str(out)]) == 1
    assert not out.exists() and said in capsys.readouterr().out


def test_welcome(mine, tmp_path, capsys):
    out = tmp_path / "out.bin"
    assert cli.main(["welcome", str(mine), "left", "-o", str(out)]) == 0
    assert Image.load(out).get_general().welcome == ["- Welcome To -", "Object Oriented", "Digital Trunking",
                                                     "RADIOSHACK"]
    assert "|RADIOSHACK      |" in capsys.readouterr().out
    again = tmp_path / "again.bin"
    assert cli.main(["welcome", str(out), "left", "-o", str(again)]) == 0
    assert again.read_bytes() == out.read_bytes()
