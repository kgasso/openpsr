# SPDX-License-Identifier: GPL-3.0-or-later
import random

import pytest

from openpsr.radios.psr500 import transport as t


def test_known_frames():
    # Frames observed on the wire / in GRE's RCIP spec (docs/radios/psr500/protocol.md)
    assert t.frame(b"A") == bytes.fromhex("02 41 03 44")
    assert t.frame(b"L") == bytes.fromhex("02 4c 03 4f")
    assert t.frame(b"C", b"\x00") == bytes.fromhex("02 43 00 03 46")
    assert t.frame(b"P", b"\x01") == bytes.fromhex("02 50 01 03 54")
    assert t.frame(b"P", b"\x03") == bytes.fromhex("02 50 03 03 56")


def test_find_frame_checksum_and_noise():
    reply = t.frame(b"A", bytes(range(16)))
    data, ok = t.find_frame(b"\x99\x98" + reply + b"\x00", b"A", 16)
    assert ok and data == bytes(range(16))
    bad = bytearray(reply)
    bad[-1] ^= 0xFF
    data, ok = t.find_frame(bytes(bad), b"A", 16)
    assert data is not None and not ok
    assert t.find_frame(b"\x02A\x03", b"A", 16) == (None, False)


def test_parse_status_and_lcd():
    st = t.parse_status(bytes(range(16)))
    assert st["mode"] == 0 and st["freq_raw"] == int.from_bytes(bytes([11, 12, 13, 14]), "little")
    with pytest.raises(ValueError):
        t.parse_status(b"\x00")
    text, icons = t.parse_lcd(b"A" * 64 + b"\x01\x02")
    assert text == "A" * 64 and icons == (1, 2)


def _image():
    return random.Random(7).randbytes(t.IMAGE_SIZE)


def test_blocks_round_trip():
    img = _image()
    blocks = t.build_blocks(img)
    assert len(blocks) == 511 and all(len(b) == t.BLOCK_LEN for b in blocks)
    assert blocks[0][:2] == b"\x55\x55"
    out, good, bad = t.parse_blocks(b"".join(blocks))
    assert (good, bad, out) == (511, 0, img)


def test_block_check_formula():
    assert t.block_check(bytes(128)) == 0xFFFF
    assert t.block_check(b"\x01" + bytes(127)) == 0xFFFE


def test_build_blocks_wrong_size():
    with pytest.raises(ValueError):
        t.build_blocks(b"\x00" * 100)


def test_parse_blocks_flags_and_zero_fills_damage():
    img = _image()
    blocks = t.build_blocks(img)
    blocks[10] = blocks[10][:50] + b"\x00" + blocks[10][51:]  # corrupt data byte
    out, good, bad = t.parse_blocks(b"".join(blocks))
    assert bad == 1 and good == 510
    assert out[10 * 128:11 * 128] == bytes(128)       # zero-filled, offsets preserved
    assert out[11 * 128:] == img[11 * 128:]


class FakeScanner:
    """Minimal in-memory stand-in for the serial port + scanner."""

    def __init__(self, image: bytes, ready=True):
        self.image = image
        self.ready = ready
        self.rx = bytearray()       # bytes the PC wrote
        self.tx = bytearray()       # bytes waiting for the PC to read
        self.received = bytearray() # upload payload
        self.mode = None

    def reset_input_buffer(self):
        self.tx.clear()

    def flush(self):
        pass

    def write(self, data):
        self.rx += data
        if data == bytes.fromhex("02 50 01 03 54"):
            self.mode = "send"
        elif data == bytes.fromhex("02 50 03 03 56"):
            self.mode = "recv"
            if self.ready:
                self.tx += b"E"
        elif data == b"E" and self.mode == "send":
            self.tx += b"".join(t.build_blocks(self.image))
        elif self.mode == "recv" and data[:2] == b"\x55\x55":
            self.received += data[2:130]

    def read(self, n=1):
        out, self.tx = bytes(self.tx[:n]), self.tx[n:]
        return out


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    monkeypatch.setattr(t.time, "sleep", lambda s: None)


def test_read_image_against_fake_scanner():
    img = _image()
    assert t.read_image(FakeScanner(img), idle=0.01) == img


def test_read_image_silent_scanner_raises():
    fake = FakeScanner(b"\x00" * t.IMAGE_SIZE)
    fake.write = lambda data: None  # scanner never answers
    with pytest.raises(t.TransportError, match="no data"):
        t.read_image(fake, idle=0.01)


def test_write_image_against_fake_scanner():
    img = _image()
    fake = FakeScanner(b"")
    t.write_image(fake, img, gap=0)
    assert bytes(fake.received) == img


def test_write_image_not_ready_writes_nothing():
    fake = FakeScanner(b"", ready=False)
    # shrink the 2 s ready window so the test is fast
    real_time = t.time.time
    clock = iter(x * 1.0 for x in range(10_000))
    t.time.time = lambda: next(clock)
    try:
        with pytest.raises(t.TransportError, match="nothing was written"):
            t.write_image(fake, _image(), gap=0)
    finally:
        t.time.time = real_time
    assert fake.received == b""


class Unplugged(FakeScanner):
    """The cable comes loose after `blocks` blocks of a write."""

    def __init__(self, image, blocks):
        super().__init__(image)
        self.blocks = blocks

    def _check(self):
        if len(self.received) >= 128 * self.blocks:
            raise OSError("the device is gone")

    def write(self, data):
        self._check()
        super().write(data)

    def read(self, n=1):
        self._check()
        return super().read(n)


def test_a_write_cut_short_is_incomplete_and_one_that_ended_is_unverified(image_file):
    from openpsr.radios.psr500.radio import PSR500
    from openpsr.upload import safe_upload
    target = image_file.read_bytes()
    backups = []
    cut = safe_upload(PSR500, Unplugged(target[:-1] + b"\x55", 100), target, on_backup=backups.append, gap=0)
    assert cut.status == "incomplete" and "block 101 of 511" in cut.message and "write the backup back" in cut.message
    assert len(backups) == 1
    assert "backup" not in safe_upload(PSR500, Unplugged(target, 100), target, skip_backup=True, gap=0).message
    ended = safe_upload(PSR500, Unplugged(target, 511), target, skip_backup=True, gap=0)
    assert ended.status == "unverified" and "Written" in ended.message


def test_write_image_rejects_wrong_size_before_touching_radio():
    fake = FakeScanner(b"")
    with pytest.raises(ValueError):
        t.write_image(fake, b"\x00" * 10)
    assert fake.rx == b""
