# SPDX-License-Identifier: GPL-3.0-or-later
import dataclasses
import json

import pytest

from conftest import ROOT
from openpsr.link import TransportError
from openpsr.radios.psr500.checks import CHECKSUM_FAULT, image_faults
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.radio import PSR500
from openpsr.upload import UploadRefused, safe_upload
from openpsr import upload
from synthetic import build_image, scene_image

CASES = json.loads((ROOT / "spec" / "vectors" / "psr500" / "checks.json").read_text(encoding="utf-8"))["cases"]


def image_of(case):
    image = bytearray(scene_image({int(i): int.from_bytes(bytes.fromhex(h), "little") for i, h in case["table"].items()},
                                  {int(i): bytes.fromhex(h) for i, h in case["objects"].items()}))
    image[:2] = bytes.fromhex(case["header"])
    image[0x6FB:0x6FD] = bytes.fromhex(case["checksum"])
    return bytes(image)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_fault_vectors(case):
    assert [dataclasses.asdict(f) for f in image_faults(image_of(case))] == case["faults"]
    assert len(PSR500.write_blockers(image_of(case))) == len(case["faults"])


def test_repairing_the_checksum_changes_only_its_two_bytes_and_lets_the_image_be_written():
    damaged = bytearray(build_image())
    damaged[0x0A] ^= 0x01
    assert PSR500.write_blockers(damaged) == [CHECKSUM_FAULT]
    image = Image(damaged)
    image.repair_checksum()
    assert PSR500.write_blockers(image.data) == []
    assert [i for i, (x, y) in enumerate(zip(damaged, image.data)) if x != y] in ([0x6FB], [0x6FB, 0x6FC])


# ------------------------------------------------------------------ safe_upload

class Scanner:
    """Stands in for the radio definition's transfer functions."""

    def __init__(self, memory):
        self.memory = bytes(memory)
        self.writes = []
        self.reads = 0
        self.answers = True
        self.keeps = True            # False: a write is silently lost
        self.fail_read = None        # number of the read that fails

    def radio(self):
        return dataclasses.replace(PSR500, read_image=self.read, write_image=self.write,
                                   wait_for_scanner=lambda s: self.answers)

    def read(self, s, progress=None):
        self.reads += 1
        if self.reads == self.fail_read:
            raise TransportError("no data")
        return self.memory

    def write(self, s, image, gap=None, progress=None):
        self.writes.append(bytes(image))
        if self.keeps:
            self.memory = bytes(image)


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    monkeypatch.setattr(upload.time, "sleep", lambda s: None)


OLD, NEW = build_image(noise_seed=1), build_image(noise_seed=2)


def run(scanner, image=NEW, **kw):
    kw.setdefault("on_backup", lambda b: None)
    return safe_upload(scanner.radio(), None, image, **kw)


def test_backs_up_writes_and_verifies():
    scanner, kept, phases = Scanner(OLD), [], []
    r = run(scanner, on_backup=kept.append, on_phase=phases.append)
    assert (r.status, kept, scanner.memory) == ("verified", [OLD], NEW)
    assert r.changed_bytes > 0 and phases == ["backup", "write", "verify"]


def test_writes_nothing_when_unchanged_canceled_or_the_backup_fails():
    scanner = Scanner(OLD)
    assert run(scanner, image=OLD).status == "unchanged"
    assert run(scanner, confirm=lambda n: False).status == "canceled"

    def full(backup):
        raise OSError("disk full")
    with pytest.raises(OSError, match="disk full"):
        run(scanner, on_backup=full)
    scanner.fail_read = scanner.reads + 1
    with pytest.raises(TransportError):
        run(scanner)
    assert scanner.writes == []


@pytest.mark.parametrize("kw,match", [(dict(on_backup=None), "no backup handler"),
                                      (dict(image=b"\x00" * len(NEW)), "signature")])
def test_refuses_before_talking_to_the_scanner(kw, match):
    scanner = Scanner(OLD)
    with pytest.raises(UploadRefused, match=match):
        run(scanner, **kw)
    assert (scanner.reads, scanner.writes) == (0, [])


def test_refuses_a_faulty_image_even_without_a_backup():
    scanner = Scanner(OLD)
    broken = image_of(next(c for c in CASES if c["name"] == "talkgroup whose system does not exist"))
    with pytest.raises(UploadRefused, match="does not exist"):
        run(scanner, image=broken, on_backup=None, skip_backup=True)
    assert (scanner.reads, scanner.writes) == (0, [])


def test_skipping_the_backup_or_the_read_back_is_explicit_and_reported():
    scanner = Scanner(OLD)
    r = run(scanner, on_backup=None, skip_backup=True)
    assert (r.status, r.changed_bytes, scanner.reads) == ("verified", None, 1)
    r = run(Scanner(OLD), verify=False)
    assert r.status == "unverified" and "verification was turned off" in r.message


def test_reports_a_lost_write_and_a_scanner_that_cannot_be_read_back():
    lost = Scanner(OLD)
    lost.keeps = False
    r = run(lost)
    assert r.status == "mismatch" and r.mismatch_bytes > 0
    silent = Scanner(OLD)
    silent.answers = False
    assert run(silent).status == "unverified"
    deaf = Scanner(OLD)
    deaf.fail_read = 2
    assert run(deaf).status == "unverified"
