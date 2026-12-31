# SPDX-License-Identifier: GPL-3.0-or-later
import json
from pathlib import Path

import pytest

from openpsr import cli
from openpsr.link import TransportError
from openpsr.radios.psr500 import vscanner as v
from openpsr.radios.psr500.image import ImageError
from openpsr.upload import UploadRefused
from synthetic import build_image

VECTORS = json.loads((Path(__file__).resolve().parents[2] / "spec" / "vectors" / "psr500" / "vscanner.json")
                     .read_text(encoding="utf-8"))
ACK, ENQ = b"\x06", b"\x05"


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    """No real waiting: the fake answers at once, so only failures run into a timeout."""
    for name, value in (("FRAME_GAP_S", 0), ("ENTER_WAIT_S", 0.01), ("ACK_WAIT_S", 0.01),
                        ("REPLY_WAIT_S", 0.01), ("IDLE_S", 0.01), ("STORE_WAIT_S", 0.01)):
        monkeypatch.setattr(v, name, value)


class FakeVScanner:
    """A scanner's folders on the far end of a serial port."""

    def __init__(self, folders=None, *, echo=False):
        self.folders = dict(folders or {})  # number -> folder bytes
        self.echo = echo
        self.tx = bytearray()
        self.log = []
        self.in_mode = False
        self.awaiting_ack = False   # after a read, until the computer acknowledges it
        self.miss_enters = 0
        self.refuse_write = False
        self.corrupt_stored = False
        self._writing = None
        self._incoming = bytearray()

    def reset_input_buffer(self):
        self.tx.clear()

    def flush(self):
        pass

    def close(self):
        pass

    def read(self, count):
        out, self.tx = bytes(self.tx[:count]), self.tx[count:]
        return out

    def write(self, data):
        data = bytes(data)
        self.log.append(data)
        if self.echo:
            self.tx += data
        if self._writing is not None:
            self._incoming += data
            if len(self._incoming) >= v.FOLDER_SIZE + 3:
                stored = bytearray(self._incoming[1:-2])
                assert bytes(self._incoming) == v.data_frame(bytes(stored))
                if self.corrupt_stored:
                    stored[100] ^= 0xFF
                self.folders[self._writing] = bytes(stored)
                self._writing = None
                self.tx += ACK
        elif data == v.enter_frame():
            if self.miss_enters:
                self.miss_enters -= 1
            else:
                self.in_mode, self.awaiting_ack = True, False
        elif data == v.leave_frame():
            self.in_mode = False
        elif not self.in_mode:
            return
        elif data == ACK:
            self.awaiting_ack = False
        elif self.awaiting_ack:
            return  # ignores everything else, as the scanner does
        elif data == ENQ:
            self.tx += ACK
        elif data[1:2] == b"R":
            n = data[2] - 0x30
            address, length = int.from_bytes(data[3:5], "big"), int.from_bytes(data[5:7], "big")
            content = self.folders.get(n, b"\xff" * v.FOLDER_SIZE)
            self.tx += ACK + v.data_frame(content[address:address + length])
            self.awaiting_ack = True
        elif data[1:2] == b"W":
            if not self.refuse_write:
                self._writing, self._incoming = data[2] - 0x30, bytearray()
                self.tx += ACK
        elif data[1:2] == b"E":
            self.folders.pop(data[2] - 0x30, None)
            self.tx += ACK


def folder(name="OLD ONE", seed=2):
    return v.folder_from_image(build_image(noise_seed=seed), name)


def sent_write(scanner):
    return any(d[1:2] == b"W" for d in scanner.log)


# ------------------------------------------------------------ known answers

def test_request_frames():
    f = VECTORS["frames"]
    assert v.enter_frame().hex() == f["enter"] and v.leave_frame().hex() == f["leave"]
    for r in f["read"]:
        assert v.read_frame(r["folder"], r["address"], r["length"]).hex() == r["hex"]
    for w in f["write"]:
        assert v.write_frame(w["folder"], w["length"]).hex() == w["hex"]
    for e in f["erase"]:
        assert v.erase_frame(e["folder"]).hex() == e["hex"]
    for d in f["data"]:
        assert v.data_frame(bytes.fromhex(d["dataHex"])).hex() == d["hex"]
    for n in f["badFolders"]:
        with pytest.raises(ValueError):
            v.folder_letter(n)


@pytest.mark.parametrize("case", VECTORS["headers"], ids=lambda c: c["case"])
def test_headers(case):
    header = v.parse_header(bytes.fromhex(case["hex"]))
    assert (header.name, header.writer, not header.problems) == (case["name"], case["writer"], case["ok"])


def test_empty_header():
    assert v.parse_header(bytes.fromhex(VECTORS["emptyHeader"])) is None


def test_mapping_between_image_and_folder():
    m = VECTORS["mapping"]
    image = bytearray(build_image())
    for i, (offset, _) in enumerate(m["stored"]):
        image[offset] = 0xA0 + i
    data = v.folder_from_image(bytes(image), "MAPPING")
    assert len(data) == m["size"] == v.FOLDER_SIZE
    for i, (_, at) in enumerate(m["stored"]):
        assert data[at] == 0xA0 + i
    name, back = v.image_from_folder(data)
    assert name == "MAPPING" and len(back) == len(image)
    for offset, byte in m["notStored"]:
        assert back[offset] == byte
    for start, end in v.SEGMENTS:
        assert back[start:end] == bytes(image[start:end])


def test_names():
    image = build_image()
    for name in VECTORS["names"]["accept"]:
        assert v.parse_header(v.folder_from_image(image, name)).name == name
    for name in VECTORS["names"]["reject"]:
        with pytest.raises(ValueError):
            v.folder_from_image(image, name)


def test_rebuilding_over_a_folder_is_byte_identical():
    data = bytearray(folder("KEEP ME"))
    data[0] = 0x28                    # as the scanner saves it
    data[17] = 0x01                   # a name byte that does not show as itself
    data[24:26] = v.header_check(data).to_bytes(2, "little")
    data = bytes(data)
    name, image = v.image_from_folder(data)
    assert v.folder_from_image(image, name, data) == data


def test_a_damaged_folder_is_refused():
    data = bytearray(folder())
    data[24] ^= 1
    with pytest.raises(ImageError):
        v.image_from_folder(bytes(data))
    with pytest.raises(ImageError):
        v.image_from_folder(b"\xff" * v.FOLDER_SIZE)
    with pytest.raises(ImageError):
        v.folder_from_image(bytes(100), "SHORT")


# ------------------------------------------------------------------- serial

def test_listing_and_reading():
    s = FakeVScanner({3: folder("THIRD")})
    with v.session(s):
        headers = v.list_folders(s)
        assert [h.name if h else None for h in headers] == [None, None, None, "THIRD"] + [None] * 17
        assert v.read_folder(s, 0) is None
        assert v.read_folder(s, 3) == s.folders[3]
        assert v.read_folder(s, 3) == s.folders[3]  # acknowledged, so a second read is answered
    assert not s.in_mode and s.log[-1] == v.leave_frame()
    assert not any(d[1:2] == b"P" for d in s.log)    # main memory is never asked for


def test_reading_all_folders_in_one_session():
    s = FakeVScanner({3: folder("THIRD"), 20: folder("LAST")})
    seen, started = [], []
    with v.session(s):
        out = v.read_all_folders(s, on_folder=lambda n, c: seen.append((n, c)), on_start=started.append)
    assert len(out) == v.FOLDER_COUNT and started == list(range(v.FOLDER_COUNT))
    assert [n for n, c in seen if c is not None] == [3, 20]
    assert out[3] == s.folders[3] and out[20] == s.folders[20] and out[0] is None
    assert sum(1 for d in s.log if d == v.enter_frame()) == 1  # one session, not one per folder
    assert not any(d[1:2] == b"P" for d in s.log)  # reads only, main memory untouched
    assert not any(d[1:2] == b"W" or d[1:2] == b"E" for d in s.log)


def test_reading_all_folders_can_be_stopped_and_keeps_what_was_read():
    s = FakeVScanner({1: folder("ONE"), 5: folder("FIVE")})
    kept = {}
    with v.session(s):
        out = v.read_all_folders(s, on_folder=lambda n, c: kept.__setitem__(n, c),
                                 stop=lambda: len(kept) >= 3)
    assert len(out) == 3 and kept[1] == s.folders[1] and 5 not in kept


def test_a_failing_keeper_ends_the_run():
    s = FakeVScanner({0: folder("ZERO"), 1: folder("ONE")})

    def keep(n, content):
        raise OSError("disk full")
    with pytest.raises(OSError):
        with v.session(s):
            v.read_all_folders(s, on_folder=keep)
    assert not s.in_mode  # still left folder mode


def test_entering_is_retried():
    s = FakeVScanner()
    s.miss_enters = 6  # about what a real one needs just after leaving folder mode
    v.enter(s)
    assert s.in_mode
    s = FakeVScanner()
    s.miss_enters = v.ENTER_TRIES
    with pytest.raises(TransportError):
        v.enter(s)


def test_a_cable_that_echoes():
    s = FakeVScanner({1: folder()}, echo=True)
    result = v.safe_write_folder(s, 1, build_image(), "NEW ONE", on_backup=lambda b: None)
    assert result.status == "verified" and result.replaced == "OLD ONE"


# ------------------------------------------------------------------- writes

def test_write_needs_a_backup_choice_and_a_sound_image():
    s = FakeVScanner()
    with pytest.raises(UploadRefused):
        v.safe_write_folder(s, 1, build_image(), "NEW")
    with pytest.raises(UploadRefused):
        v.safe_write_folder(s, 1, bytes(v.IMAGE_SIZE), "NEW", skip_backup=True)
    assert s.log == []


def test_write_into_an_empty_folder():
    s, backups, phases = FakeVScanner(), [], []
    image = build_image()
    result = v.safe_write_folder(s, 4, image, "NEW", on_backup=backups.append, on_phase=phases.append)
    assert (result.status, result.replaced, backups, phases) == ("verified", None, [], ["write", "verify"])
    assert s.folders[4] == v.folder_from_image(image, "NEW") and not s.in_mode


def test_replacing_a_folder_backs_it_up_first():
    old = folder()
    s, backups, asked = FakeVScanner({2: old}), [], []
    result = v.safe_write_folder(s, 2, build_image(), "NEW", on_backup=backups.append,
                                 confirm=lambda name: asked.append(name) or True)
    assert result.status == "verified" and backups == [old] and asked == ["OLD ONE"]


def test_nothing_is_written_when_it_should_not_be():
    old = folder()

    s = FakeVScanner({2: old})
    assert v.safe_write_folder(s, 2, build_image(), "NEW", skip_backup=True,
                               confirm=lambda name: False).status == "canceled"
    assert not sent_write(s) and s.folders[2] == old

    s = FakeVScanner({2: old})
    same = v.image_from_folder(old)[1]
    assert v.safe_write_folder(s, 2, same, "OLD ONE", on_backup=lambda b: None).status == "unchanged"
    assert not sent_write(s)

    def full_disk(_):
        raise OSError("disk full")

    s = FakeVScanner({2: old})
    with pytest.raises(OSError):
        v.safe_write_folder(s, 2, build_image(), "NEW", on_backup=full_disk)
    assert not sent_write(s) and not s.in_mode

    s = FakeVScanner({2: old})
    s.refuse_write = True
    with pytest.raises(TransportError, match="nothing was written"):
        v.safe_write_folder(s, 2, build_image(), "NEW", skip_backup=True)
    assert s.folders[2] == old and not s.in_mode


def test_read_back_results():
    s = FakeVScanner()
    s.corrupt_stored = True
    assert v.safe_write_folder(s, 0, build_image(), "NEW", skip_backup=True).status == "mismatch"
    s = FakeVScanner()
    assert v.safe_write_folder(s, 0, build_image(), "NEW", skip_backup=True, verify=False).status == "unverified"


def test_erase():
    old = folder()
    s, backups = FakeVScanner({7: old}), []
    with pytest.raises(UploadRefused):
        v.safe_erase_folder(s, 7)
    assert v.safe_erase_folder(s, 7, skip_backup=True, confirm=lambda n: False).status == "canceled"
    assert s.folders[7] == old
    result = v.safe_erase_folder(s, 7, on_backup=backups.append)
    assert (result.status, result.replaced, backups) == ("verified", "OLD ONE", [old])
    assert 7 not in s.folders
    assert v.safe_erase_folder(s, 7, skip_backup=True).status == "unchanged"


def test_the_outcome_survives_a_link_that_fails_while_leaving(monkeypatch):
    def gone(s):
        raise OSError("the device is gone")
    monkeypatch.setattr(v, "leave", gone)
    with v.session(FakeVScanner()):
        pass
    with pytest.raises(v.TransportError, match="folder 3 may be incomplete"):
        with v.session(FakeVScanner()):
            raise v.TransportError("folder 3 may be incomplete")


def test_giving_up_on_entering_still_leaves(monkeypatch):
    monkeypatch.setattr(v, "ENTER_TRIES", 2)
    monkeypatch.setattr(v, "ENTER_WAIT_S", 0.01)
    s = FakeVScanner()
    s.miss_enters = 1000
    with pytest.raises(v.TransportError, match="did not answer"):
        with v.session(s):
            pass
    assert s.log[-1] == v.leave_frame()


def test_a_folder_write_cut_short_says_so():
    class Unplugged(FakeVScanner):
        def write(self, data):
            if self._writing is not None and len(self._incoming) > 1000:
                raise OSError("the device is gone")
            super().write(data)
    with pytest.raises(v.TransportError, match="folder 3 .*may be incomplete"):
        v.safe_write_folder(Unplugged(), 3, build_image(), "NEW", skip_backup=True)


# ---------------------------------------------------------------- commands

@pytest.fixture
def plugged(monkeypatch):
    """A fake scanner on the port the command opens."""
    scanner = FakeVScanner({20: folder("PANEL SAVE")})
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: scanner)
    return scanner


@pytest.fixture
def image_path(tmp_path):
    path = tmp_path / "mine.bin"
    path.write_bytes(build_image())
    return path


def test_cli_lists_folders(plugged, capsys):
    assert cli.main(["vs-list", "COM9"]) == 0
    out = capsys.readouterr().out.splitlines()
    assert len(out) == 21 and out[0] == "00  (empty)" and out[20] == "20  PANEL SAVE"


def test_cli_downloads_a_folder_as_an_image(plugged, tmp_path, capsys):
    out = tmp_path / "f.bin"
    assert cli.main(["vs-download", "COM9", "20", "-o", str(out)]) == 0
    assert out.read_bytes() == v.image_from_folder(plugged.folders[20])[1]
    assert cli.main(["vs-download", "COM9", "20", "-o", str(out)]) == 1  # will not overwrite
    assert cli.main(["vs-download", "COM9", "3", "-o", str(tmp_path / "none.bin")]) == 1
    assert "empty" in capsys.readouterr().out and not (tmp_path / "none.bin").exists()


def test_cli_downloads_all_folders_into_a_directory(plugged, tmp_path, capsys):
    plugged.folders[2] = folder("HOME BASE/1")
    target = tmp_path / "all"
    assert cli.main(["vs-download", "COM9", "--all", str(target)]) == 0
    assert sorted(p.name for p in target.iterdir()) == ["vscanner_02_HOME_BASE_1.bin", "vscanner_20_PANEL_SAVE.bin"]
    assert (target / "vscanner_20_PANEL_SAVE.bin").read_bytes() == v.image_from_folder(plugged.folders[20])[1]
    assert "Saved 2 folder(s)" in capsys.readouterr().out
    assert sum(1 for d in plugged.log if d == v.enter_frame()) == 1
    # a second run does not overwrite, says so and fails; --force replaces
    assert cli.main(["vs-download", "COM9", "--all", str(target)]) == 1
    assert "already exists" in capsys.readouterr().out
    assert cli.main(["vs-download", "COM9", "--all", str(target), "--force"]) == 0


def test_cli_download_all_needs_a_directory_alone_and_a_folder_otherwise(plugged, tmp_path, capsys):
    assert cli.main(["vs-download", "COM9", "5", "--all", str(tmp_path)]) == 1
    assert cli.main(["vs-download", "COM9"]) == 1
    assert "--all" in capsys.readouterr().out
    assert not any(d == v.enter_frame() for d in plugged.log)  # refused before touching the scanner


def test_cli_upload_asks_backs_up_and_verifies(plugged, image_path, tmp_path, monkeypatch, capsys):
    old = plugged.folders[20]
    backups = tmp_path / "kept"
    args = ["vs-upload", "COM9", "20", str(image_path), "--name", "FROM FILE", "--backup-dir", str(backups)]
    monkeypatch.setattr("builtins.input", lambda _: "n")
    assert cli.main(args) == 1 and plugged.folders[20] == old
    monkeypatch.setattr("builtins.input", lambda _: "y")
    assert cli.main(args) == 0
    assert v.parse_header(plugged.folders[20]).name == "FROM FILE"
    kept = sorted(backups.glob("*.bin"))
    assert kept and kept[-1].read_bytes() == v.image_from_folder(old)[1]
    said = capsys.readouterr().out
    assert "'PANEL SAVE', which will be replaced" in said and "Verify OK" in said


def test_cli_upload_needs_a_usable_name(plugged, image_path, capsys):
    assert cli.main(["vs-upload", "COM9", "1", str(image_path), "--name", "x" * 17, "-y"]) == 2
    assert plugged.log == [] and "--name" in capsys.readouterr().out


def test_cli_erase(plugged, tmp_path, monkeypatch):
    monkeypatch.setattr("builtins.input", lambda _: "n")
    args = ["vs-erase", "COM9", "20", "--backup-dir", str(tmp_path)]
    assert cli.main(args) == 1 and 20 in plugged.folders
    assert cli.main(args + ["-y"]) == 0 and 20 not in plugged.folders
    assert list(tmp_path.glob("openpsr_folder20_backup_*.bin"))
    assert cli.main(args + ["-y"]) == 0  # already empty


def _ctrl_c(*args, **kwargs):
    raise KeyboardInterrupt


@pytest.mark.parametrize("at", ["write", "verify"])
def test_ctrl_c_during_a_folder_write_says_it_may_be_incomplete(plugged, image_path, tmp_path, monkeypatch, capsys, at):
    if at == "write":
        monkeypatch.setattr(v, "write_folder", _ctrl_c)
    else:
        sent = v.write_folder

        def write_then_stop(*args, **kwargs):
            sent(*args, **kwargs)
            monkeypatch.setattr(v, "read_range", _ctrl_c)
        monkeypatch.setattr(v, "write_folder", write_then_stop)
    args = ["vs-upload", "COM9", "20", str(image_path), "--name", "FROM FILE", "--backup-dir", str(tmp_path), "-y"]
    assert cli.main(args) == 130
    said = capsys.readouterr().out
    assert "Folder 20 may be incomplete. Write it again." in said
    assert list(tmp_path.glob("openpsr_folder20_backup_*.bin"))  # kept before the write began
    assert not plugged.in_mode  # the scanner is let go


@pytest.mark.parametrize("at", ["erase", "verify"])
def test_ctrl_c_during_an_erase_says_it_may_have_been_erased(plugged, tmp_path, monkeypatch, capsys, at):
    if at == "erase":
        monkeypatch.setattr(v, "erase_folder", _ctrl_c)
    else:
        erase = v.erase_folder

        def erase_then_stop(*args, **kwargs):
            erase(*args, **kwargs)
            monkeypatch.setattr(v, "read_range", _ctrl_c)
        monkeypatch.setattr(v, "erase_folder", erase_then_stop)
    assert cli.main(["vs-erase", "COM9", "20", "--backup-dir", str(tmp_path), "-y"]) == 130
    said = capsys.readouterr().out
    assert "Folder 20 may have been erased; look with vs-list." in said
    assert not plugged.in_mode


def test_ctrl_c_before_anything_is_sent_only_says_interrupted(plugged, image_path, tmp_path, monkeypatch, capsys):
    before = dict(plugged.folders)
    monkeypatch.setattr("builtins.input", _ctrl_c)  # at the question
    kept = ["--backup-dir", str(tmp_path)]
    assert cli.main(["vs-upload", "COM9", "20", str(image_path), "--name", "FROM FILE", *kept]) == 130
    assert cli.main(["vs-erase", "COM9", "20", *kept]) == 130
    said = capsys.readouterr().out
    assert said.count("Interrupted.") == 2 and "may" not in said
    assert plugged.folders == before and not plugged.in_mode


def test_cli_refuses_a_folder_number_out_of_range(plugged):
    with pytest.raises(SystemExit):
        cli.main(["vs-erase", "COM9", "21"])
    assert plugged.log == []
