# SPDX-License-Identifier: GPL-3.0-or-later
import dataclasses

import pytest

from openpsr import cli
from openpsr.radios.psr500.radio import PSR500
from openpsr.radios.psr500 import transport
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.trunking import TrunkSystem


def test_list(image_file, capsys):
    assert cli.main(["list", str(image_file)]) == 0
    out = capsys.readouterr().out
    assert "4 conventional channel(s)" in out and "TEST REPEATER" in out and "CTCSS 100.0" in out
    assert "unrecognized" not in out


def test_list_counts_the_other_kinds_instead_of_calling_them_unrecognized(image_file, tmp_path, capsys):
    image = Image.load(image_file)
    image.add_talkgroup(image.default_talkgroup(image.add_trunk_system(TrunkSystem(tag="TEST SYSTEM", system_type=4))))
    image.data[0x0980 + 2 * 1000:0x0980 + 2 * 1000 + 2] = bytes([0xFF, 0x5F])  # a kind nothing is known about
    p = tmp_path / "mixed.bin"
    image.save(p)
    assert cli.main(["list", str(p)]) == 0
    out = capsys.readouterr().out
    assert "4 conventional channel(s)" in out
    assert "also in this image, not listed here: 1 talkgroup, 1 trunking system (" in out
    assert "1 object table entry with an unrecognized value (first: 1000)" in out


def test_list_refuses_bad_image(tmp_path, capsys):
    p = tmp_path / "bad.bin"
    p.write_bytes(b"\x00" * 100)
    assert cli.main(["list", str(p)]) == 1
    assert "size is 100 bytes" in capsys.readouterr().out


def test_export_import_cycle(image_file, tmp_path, capsys):
    csv_path = tmp_path / "ch.csv"
    assert cli.main(["export", str(image_file), "-o", str(csv_path)]) == 0
    text = csv_path.read_text(encoding="utf-8").replace("SIMPLEX 2M", "RENAMED")
    csv_path.write_text(text, encoding="utf-8")
    out = tmp_path / "edited.bin"
    assert cli.main(["import", str(image_file), str(csv_path), "-o", str(out)]) == 0
    assert Image.load(out).get_conventional(0).tag == "RENAMED"
    # source is never modified
    assert Image.load(image_file).get_conventional(0).tag == "SIMPLEX 2M"


def test_import_refuses_to_overwrite_input(image_file, tmp_path, capsys):
    csv_path = tmp_path / "ch.csv"
    csv_path.write_text("object,tag\n0,X\n", encoding="utf-8")
    assert cli.main(["import", str(image_file), str(csv_path), "-o", str(image_file)]) == 1
    assert "refusing to overwrite" in capsys.readouterr().out


def test_import_error_writes_nothing(image_file, tmp_path, capsys):
    csv_path = tmp_path / "ch.csv"
    csv_path.write_text("object,mode\n0,SSB\n", encoding="utf-8")
    out = tmp_path / "edited.bin"
    assert cli.main(["import", str(image_file), str(csv_path), "-o", str(out)]) == 1
    assert not out.exists()


def test_upload_refuses_bad_file_before_opening_port(tmp_path, monkeypatch, capsys):
    p = tmp_path / "bad.bin"
    p.write_bytes(b"\x00" * transport.IMAGE_SIZE)  # right size, wrong header
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: (_ for _ in ()).throw(
        AssertionError("port must not be opened")))
    assert cli.main(["upload", "COM1", str(p)]) == 1
    assert "Refusing" in capsys.readouterr().out


def test_general_command(tmp_path, capsys):
    from synthetic import build_image, general_header
    from openpsr.radios.psr500.general import GENERAL_LEN
    data = bytearray(build_image())
    data[:GENERAL_LEN] = general_header()
    p = tmp_path / "g.bin"
    p.write_bytes(bytes(data))
    assert cli.main(["general", str(p)]) == 0
    out = capsys.readouterr().out
    assert "Welcome text:" in out and "contrast 16" in out and "Checksum: OK" in out
    assert "LED color presets (number and RGB): 0 #" in out and ", 7 #" in out
    assert "Scan lists enabled: 1; default list 1" in out


def test_stream_file_round_trip(image_file, tmp_path):
    csv_path = tmp_path / "ch.csv"
    csv_path.write_text("object,tag\n0,NEW TAG\n", encoding="utf-8")
    out = tmp_path / "edited_stream.bin"
    assert cli.main(["import", str(image_file), str(csv_path), "-o", str(out), "--psredit"]) == 0
    assert out.stat().st_size == 67452
    assert Image.load(out).get_conventional(0).tag == "NEW TAG"      # loader accepts both formats
    assert Image.load(out).to_stream_bytes() == out.read_bytes()


class _Port:
    def close(self):
        pass


@pytest.fixture
def never_open(monkeypatch):
    def fail(*a, **k):
        raise AssertionError("port must not be opened")
    monkeypatch.setattr(cli, "open_port", fail)


def test_there_is_no_model_option(never_open, capsys):
    with pytest.raises(SystemExit):
        cli.main(["download", "COM1", "--radio", "pro-652"])
    assert "unrecognized arguments" in capsys.readouterr().err


def test_upload_reaches_the_port_with_the_radios_serial_settings(image_file, monkeypatch):
    opened = []

    def opening(port, settings, baud=None):
        opened.append((port, settings.baudrate, baud))
        raise OSError("stop here")
    monkeypatch.setattr(cli, "open_port", opening)
    assert cli.main(["upload", "COM9", str(image_file), "-y"]) == 1
    assert opened == [("COM9", 115200, None)]


def test_upload_says_what_has_been_validated_before_asking(image_file, tmp_path, monkeypatch, capsys):
    current = bytearray(image_file.read_bytes())
    current[0x1804] ^= 1  # a scanner that differs from the file by one byte
    wrote = []
    monkeypatch.setattr(cli, "RADIO", dataclasses.replace(
        PSR500, read_image=lambda s, progress=None: bytes(current), write_image=lambda *a, **k: wrote.append(a)))
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: _Port())
    asked = []

    def reply(prompt):
        asked.append(capsys.readouterr().out)  # what was on screen when the question came
        return "n"
    monkeypatch.setattr("builtins.input", reply)
    assert cli.main(["upload", "COM1", str(image_file), "--backup-dir", str(tmp_path / "b")]) == 1
    assert "only the GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 have been validated" in asked[0]
    assert "1 bytes will change" in asked[0] and not wrote
    assert [p.name.startswith("openpsr_backup_2") for p in (tmp_path / "b").iterdir()] == [True]


def test_validated_models_are_named_one_brand_at_a_time():
    from openpsr.radios.base import describe_models, validated_notice
    assert PSR500.validated_on == ("GRE PSR-500", "GRE PSR-600", "RadioShack PRO-106", "RadioShack PRO-197", "RadioShack PRO-651", "RadioShack PRO-652")
    assert describe_models(("RadioShack PRO-652",)) == "RadioShack PRO-652"
    assert describe_models(PSR500.validated_on) == "GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652"
    assert describe_models(("GRE PSR-500", "GRE PSR-600", "RadioShack PRO-106")) == "GRE PSR-500 and PSR-600, and RadioShack PRO-106"
    assert describe_models(("RadioShack PRO-651", "GRE PSR-500", "RadioShack PRO-652", "Whistler WS1040")) == \
        "RadioShack PRO-651 and PRO-652, GRE PSR-500 and Whistler WS1040"
    assert validated_notice(("RadioShack PRO-652",)) == "RadioShack PRO-652 has been validated"
    assert validated_notice(PSR500.validated_on) == "GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 have been validated"


def test_import_counts_changed_bytes_of_the_image_inside_a_stream_file(image_file, tmp_path, capsys):
    stream, nothing = tmp_path / "stream.bin", tmp_path / "none.csv"
    Image.load(image_file).save_stream(stream)
    nothing.write_text("object\n", encoding="utf-8")
    assert cli.main(["import", str(stream), str(nothing), "-o", str(tmp_path / "out.bin")]) == 0
    assert "0 byte(s) changed" in capsys.readouterr().out


def test_upload_refuses_an_orphaned_talkgroup_before_opening_the_port(image_file, tmp_path, never_open, capsys):
    image = Image.load(image_file)
    head = image.add_trunk_system(TrunkSystem(tag="TEST SYSTEM", system_type=4))
    n = image.add_talkgroup(image.default_talkgroup(head))
    image.set_talkgroup(n, dataclasses.replace(image.get_talkgroup(n), system_index=1500))
    broken = tmp_path / "orphan.bin"
    image.save(broken)
    assert cli.main(["upload", "COM1", str(broken), "-y"]) == 1
    out = capsys.readouterr().out
    assert "Refusing to write this image" in out and "does not exist" in out


@pytest.mark.parametrize("extra,keeps,code,said", [
    ([], True, 0, "verify OK"),
    ([], False, 1, "MISMATCH"),
    (["--no-verify"], True, 0, "Skipped verification"),
])
def test_upload_writes_and_reports(image_file, tmp_path, monkeypatch, capsys, extra, keeps, code, said):
    current = bytearray(image_file.read_bytes())
    current[0x1804] ^= 1
    memory = [bytes(current)]

    def write(s, image, gap=None, progress=None):
        if keeps:
            memory[0] = bytes(image)
    monkeypatch.setattr(cli, "RADIO", dataclasses.replace(
        PSR500, read_image=lambda s, progress=None: memory[0], write_image=write, wait_for_scanner=lambda s: True))
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: _Port())
    monkeypatch.setattr("time.sleep", lambda s: None)
    folder = tmp_path / "b"
    assert cli.main(["upload", "COM1", str(image_file), "-y", "--backup-dir", str(folder), *extra]) == code
    out = capsys.readouterr().out
    assert said in out and "1 bytes will change" in out
    assert out.index("What will change: 1 channel changed.") < out.index("1 bytes will change")
    assert [p.read_bytes() for p in folder.iterdir()] == [bytes(current)]


def test_ctrl_c_during_a_write_names_the_backup(image_file, tmp_path, monkeypatch, capsys):
    def interrupted(s, image, gap=None, progress=None):
        raise KeyboardInterrupt
    monkeypatch.setattr(cli, "RADIO", dataclasses.replace(
        PSR500, read_image=lambda s, progress=None: b"\x01\x05" + bytes(transport.IMAGE_SIZE - 2), write_image=interrupted))
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: _Port())
    folder = tmp_path / "b"
    assert cli.main(["upload", "COM1", str(image_file), "-y", "--backup-dir", str(folder)]) == 130
    out = capsys.readouterr().out
    assert "may be incomplete" in out and str(next(folder.iterdir())) in out


CHIRP_SAMPLE = (
    "Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,"
    "Mode,TStep,Skip,Power,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE\n"
    "1,RPT ONE,146.940000,-,0.600000,TSQL,88.5,100.0,023,NN,023,Tone->Tone,FM,5.00,,5.0W,,,,,\n"
    "2,DIGITAL,145.000000,,0.000000,,88.5,88.5,023,NN,023,Tone->Tone,DV,5.00,,5.0W,,,,,\n"
    "3,REVERSED,462.625000,,0.000000,DTCS,88.5,88.5,023,NR,023,Tone->Tone,FM,5.00,S,5.0W,,,,,\n")


def test_import_reads_a_chirp_file(image_file, tmp_path, capsys):
    sheet, out = tmp_path / "chirp.csv", tmp_path / "out.bin"
    sheet.write_text(CHIRP_SAMPLE, encoding="utf-8")
    assert cli.main(["import", str(image_file), str(sheet), "-o", str(out), "--inputs", "--scan-list", "5"]) == 0
    said = capsys.readouterr().out
    assert "read as CHIRP (detected)" in said and "line 3: left out: mode DV" in said and "inverted" in said
    assert "3 channel(s) added, 0 changed, 0 deleted, 1 left out" in said
    image = Image.load(out)
    got = {r.tag: r for _, r in image.conventional_objects()}
    assert got["RPT ONE"].frequency_hz == 146_940_000 and got["RPT ONE"].squelch_type == 1
    assert got["RPT ONEi"].frequency_hz == 146_340_000 and got["RPT ONE"].scan_lists == frozenset({5})
    assert got["REVERSED"].squelch_type == 0 and got["REVERSED"].lockout


def test_import_maps_columns_by_hand(image_file, tmp_path, capsys):
    sheet, out = tmp_path / "mine.csv", tmp_path / "out.bin"
    sheet.write_text("Where,What,Other\n155.3400,MED ONE,153.0000\n", encoding="utf-8")
    assert cli.main(["import", str(image_file), str(sheet), "-o", str(out)]) == 0   # guessed from the values
    assert "columns 1=frequency_mhz 2=tag" in capsys.readouterr().out
    assert cli.main(["import", str(image_file), str(sheet), "-o", str(out), "--force", "--map", "Other=frequency_mhz",
                     "--map", "1=ignore"]) == 0
    assert "1 channel(s) added" in capsys.readouterr().out
    assert any(r.tag == "MED ONE" and r.frequency_hz == 153_000_000 for _, r in Image.load(out).conventional_objects())
    assert cli.main(["import", str(image_file), str(sheet), "-o", str(out), "--force", "--map", "Where=colour"]) == 1
    assert "unknown field 'colour'" in capsys.readouterr().out


def test_system_import_from_sites_and_talkgroups(image_file, tmp_path, capsys):
    sites, tgs, out = tmp_path / "sites.csv", tmp_path / "tgs.csv", tmp_path / "out.bin"
    sites.write_text("RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies\n"
                     "1,001,01,293,Example North,Example County,,,,851.01250c,851.51250\n"
                     "1,002,02,293,Example South,Example County,,,,852.01250c,851.51250\n", encoding="utf-8")
    tgs.write_text("Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category\n100,64,DISPATCH,D,x,Law,x\n"
                   "200,c8,SECRET,DE,x,Law,x\n", encoding="utf-8")
    assert cli.main(["system-import", str(image_file), str(sites), "-o", str(out), "--talkgroups", str(tgs)]) == 0
    said = capsys.readouterr().out
    assert '"Example County" (P25 Auto) with 3 frequencies' in said  # the sites share a county
    assert "1 talkgroup(s) added, 1 left out as encrypted or TDMA" in said
    image = Image.load(out)
    head = image.trunk_systems()[-1]
    assert image.get_trunk_system(head).frequencies_hz[:3] == [851_012_500, 852_012_500, 851_512_500]
    assert cli.main(["system-import", str(image_file), str(sites), "-o", str(out), "--force", "--type", "EDACS Standard"]) == 1
    assert "choose one site" in capsys.readouterr().out


def test_report_prints_a_prefilled_link(tmp_path, capsys):
    from urllib.parse import parse_qs, urlsplit
    from openpsr import __version__
    said = tmp_path / "status.txt"
    said.write_text("Scanner answered.\n", encoding="utf-8")
    assert cli.main(["report", "--status", str(said)]) == 0
    url = capsys.readouterr().out.strip().splitlines()[-1]
    parts = urlsplit(url)
    assert parts.netloc == "github.com" and parts.path == "/kgasso/openpsr/issues/new"
    q = {k: v[0] for k, v in parse_qs(parts.query).items()}
    assert q["template"] == "compatibility-report.yml" and q["tool"] == "Command line (openpsr)"
    assert q["version"] == f"openpsr {__version__}" and "Python" in q["system"]
    assert q["link"] == "Scanner answered.\n" and "model" not in q


def test_tdma_talkgroups_are_left_out_unless_asked(image_file, tmp_path, capsys):
    sites, tgs, out = tmp_path / "sites.csv", tmp_path / "tgs.csv", tmp_path / "out.bin"
    sites.write_text("RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies\n"
                     "1,001,1,1F0,Example North,Example County,,,,851.01250c,851.51250\n", encoding="utf-8")
    tgs.write_text("Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category\n100,64,PHASE ONE,D,x,Law,x\n"
                   "200,c8,PHASE TWO,T,x,Law,x\n", encoding="utf-8")
    assert cli.main(["system-import", str(image_file), str(sites), "--talkgroups", str(tgs), "-o", str(out)]) == 0
    assert "1 talkgroup(s) added, 1 left out as encrypted or TDMA" in capsys.readouterr().out
    assert cli.main(["system-import", str(image_file), str(sites), "--talkgroups", str(tgs), "-o", str(out),
                     "--force", "--keep-tdma"]) == 0
    assert "2 talkgroup(s) added, 0 left out" in capsys.readouterr().out
    head = Image.load(out).trunk_systems()[-1]
    assert cli.main(["tg-import", str(out), str(head), str(tgs), "-o", str(tmp_path / "again.bin"), "--keep-repeats",
                     "--skip-tdma"]) == 0                      # the old flag still works
    assert "1 talkgroup(s) added" in capsys.readouterr().out


def test_system_import_per_site_ltr_and_edacs(image_file, tmp_path, capsys):
    ltr, edacs, tgs, out = tmp_path / "ltr.csv", tmp_path / "edacs.csv", tmp_path / "tgs.csv", tmp_path / "out.bin"
    ltr.write_text("Site Dec,Site Hex,Description,County Name,Lat,Lon,Range,Frequencies\n"
                   "001,1,Example LTR,Example,1,1,1,452.500000,454.025000,0.000000,460.900000\n", encoding="utf-8")
    edacs.write_text("Region,Site Dec,Site Hex,Description,County Name,Lat,Lon,Range,Frequencies\n"
                     "2,001,1,Example Peak,Example,1,1,25,851.275000,851.575000c,851.900000\n"
                     "3,001,1,Example Peak,Example,1,1,25,856.262500c,857.262500\n", encoding="utf-8")
    tgs.write_text("Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category\n1050,41a,HOME ONE,A,x,Business,All\n"
                   "19001,4a39,HOME NINETEEN,A,x,Business,All\n", encoding="utf-8")
    # LTR: each frequency at its own LCN, the blank kept, and the IDs read as home repeater and user
    assert cli.main(["system-import", str(image_file), str(ltr), "--type", "LTR", "--talkgroups", str(tgs), "-o", str(out)]) == 0
    capsys.readouterr()
    image = Image.load(out)
    head = image.trunk_systems()[-1]
    assert image.get_trunk_system(head).frequencies_hz[:4] == [452_500_000, 454_025_000, 0, 460_900_000]
    ids = sorted(image.get_talkgroup(i).talkgroup_id for i in image.talkgroups() if image.get_talkgroup(i).system_index == head)
    assert ids == [(0 << 13) | (1 << 8) | 50, (0 << 13) | (19 << 8) | 1]
    # EDACS: several sites need --per-site, and a region picks among sites with the same number
    assert cli.main(["system-import", str(image_file), str(edacs), "--type", "EDACS Standard", "-o", str(out), "--force"]) == 1
    assert "--per-site" in capsys.readouterr().out
    assert cli.main(["system-import", str(image_file), str(edacs), "--type", "EDACS Standard", "--per-site", "-o", str(out), "--force"]) == 0
    said = capsys.readouterr().out
    assert "2 system(s) made" in said and "Example Pe 2.001" in said and "Example Pe 3.001" in said
    assert cli.main(["system-import", str(image_file), str(edacs), "--type", "EDACS Standard", "--site", "3.1", "-o", str(out), "--force"]) == 0
    assert 'system' in capsys.readouterr().out
    image = Image.load(out)
    assert image.get_trunk_system(image.trunk_systems()[-1]).frequencies_hz[:2] == [856_262_500, 857_262_500]
    # the site number may be written with its leading zeros, as the file and the listing have it
    assert cli.main(["system-import", str(image_file), str(edacs), "--type", "EDACS Standard", "--site", "2.001", "-o", str(out), "--force"]) == 0
    image = Image.load(out)
    assert image.get_trunk_system(image.trunk_systems()[-1]).frequencies_hz[0] == 851_275_000


def test_system_import_says_when_a_system_looks_like_phase_2(image_file, tmp_path, capsys):
    sites, tgs, out = tmp_path / "sites.csv", tmp_path / "tgs.csv", tmp_path / "out.bin"
    sites.write_text("RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies\n"
                     "1,001,1,1,North Simulcast,Example County,,,,851.0125,851.5125\n"
                     "1,002,2,1,South Simulcast,Example County,,,,852.0125\n", encoding="utf-8")
    tgs.write_text("Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category\n1,1,ONE,T,x,x,x\n2,2,TWO,T,x,x,x\n", encoding="utf-8")
    assert cli.main(["system-import", str(image_file), str(sites), "--talkgroups", str(tgs), "-o", str(out)]) == 0
    said = capsys.readouterr().out
    assert "All 2 talkgroups in that file are TDMA (P25 Phase 2)" in said and "none will be added" in said
    assert "marks no frequency as a control channel" in said
    assert 'system' in said and '"Example County"' in said            # their shared county names the system
