# SPDX-License-Identifier: GPL-3.0-or-later
"""Serial transport for GRE PSR-500-family scanners.

Covers the RCIP frame format (GRE's published spec) and the memory
download/upload block protocol (derived from USB captures of the serial
wire traffic). See docs/radios/psr500/protocol.md.

Everything here works on an already open port object, so the framing and block
code can be unit tested without a radio (opening the port is in openpsr.link).
"""
from __future__ import annotations

import time
from typing import Optional, Tuple

from ...link import Progress, TransportError, WriteInterruptedError

STX, ETX = 0x02, 0x03

# Serial settings (proven on hardware): 115200 8N1, no flow control, DTR+RTS up.
DEFAULT_BAUD = 115200

# Memory image block format.
BLOCK_SYNC = b"\x55\x55"
BLOCK_DATA = 128
BLOCK_LEN = len(BLOCK_SYNC) + BLOCK_DATA + 2
EXPECTED_BLOCKS = 511
IMAGE_SIZE = EXPECTED_BLOCKS * BLOCK_DATA  # 65408

# Pause seen on the wire between the C frame, the P frame and the raw 'E'.
FRAME_GAP_S = 0.11
# Upload pacing (~47 ms per block seen on the wire; required by flash write time).
DEFAULT_UPLOAD_GAP_S = 0.05

STATUS_FIELDS = ("mode", "sq", "battL", "battH", "rssiL", "rssiH", "zmL", "zmH",
                 "ledR", "ledG", "ledB", "freq0", "freq1", "freq2", "freq3", "rxMode")

# --------------------------------------------------------------------- frames

def frame(code: bytes, data: bytes = b"") -> bytes:
    """Build an RCIP frame: STX code data ETX sum, sum = (code+data+ETX) & 0xFF."""
    body = code + data + bytes([ETX])
    return bytes([STX]) + body + bytes([sum(body) & 0xFF])


def find_frame(buf: bytes, code: bytes, data_len: int) -> Tuple[Optional[bytes], bool]:
    """Locate `STX code <data_len bytes> ETX sum` in buf.

    Returns (data, checksum_ok), or (None, False) if no complete frame is found.
    """
    total = 1 + 1 + data_len + 1 + 1
    i = buf.find(bytes([STX]) + code)
    while i != -1:
        f = buf[i:i + total]
        if len(f) == total and f[-2] == ETX:
            ok = (sum(f[1:-1]) & 0xFF) == f[-1]
            return bytes(f[2:2 + data_len]), ok
        i = buf.find(bytes([STX]) + code, i + 1)
    return None, False


def parse_status(data: bytes) -> dict:
    """Decode the 16 status bytes. The frequency is little-endian, in Hz."""
    if len(data) != 16:
        raise ValueError(f"status payload must be 16 bytes, got {len(data)}")
    out = dict(zip(STATUS_FIELDS, data))
    out["freq_raw"] = int.from_bytes(data[11:15], "little")
    return out


# Display codes outside ASCII, and the plain character that stands in for each:
# arrow pointing right, arrow pointing left, small square (a scan list not enabled).
LCD_MARKS = {0xF6: ">", 0xF7: "<", 0xCD: "."}


def parse_lcd(data: bytes) -> Tuple[str, Tuple[int, int]]:
    """Return (64 display characters (4 rows of 16), (icon0, icon1)).

    LCD_MARKS stand in for the scanner's own marks, "?" for any other non-ASCII code.
    """
    if len(data) != 66:
        raise ValueError(f"LCD payload must be 66 bytes, got {len(data)}")
    text = "".join(chr(b) if 32 <= b < 127 else LCD_MARKS.get(b, "?") for b in data[:64])
    return text, (data[64], data[65])


# --------------------------------------------------------------------- blocks

def block_check(data: bytes) -> int:
    """16-bit block check: 0xFFFF minus the byte sum of the 128 data bytes."""
    return (0xFFFF - sum(data)) & 0xFFFF


def build_blocks(image: bytes) -> list[bytes]:
    """Split an image into 511 wire blocks (`55 55 | 128 data | check`)."""
    if len(image) != IMAGE_SIZE:
        raise ValueError(f"image must be {IMAGE_SIZE} bytes, got {len(image)}")
    out = []
    for n in range(EXPECTED_BLOCKS):
        d = bytes(image[n * BLOCK_DATA:(n + 1) * BLOCK_DATA])
        out.append(BLOCK_SYNC + d + block_check(d).to_bytes(2, "big"))
    return out


def parse_blocks(raw: bytes) -> Tuple[bytes, int, int]:
    """Reassemble a download stream. Returns (image, good_blocks, bad_blocks).

    Resyncs on 55 55 after a damaged block. Bad blocks are zero-filled so later
    offsets stay correct; callers must treat bad > 0 as a failed transfer.
    """
    i = raw.find(BLOCK_SYNC)
    image = bytearray()
    good = bad = 0
    while i != -1 and i + BLOCK_LEN <= len(raw):
        blk = raw[i:i + BLOCK_LEN]
        data = blk[2:2 + BLOCK_DATA]
        if blk[:2] == BLOCK_SYNC and int.from_bytes(blk[-2:], "big") == block_check(data):
            image += data
            good += 1
            i += BLOCK_LEN
        else:
            image += bytes(BLOCK_DATA)
            bad += 1
            i = raw.find(BLOCK_SYNC, i + BLOCK_LEN)
    return bytes(image), good, bad


# --------------------------------------------------------------------- serial

def transact(s, pkt: bytes, expect_len: int, wait: float = 1.0, done=None) -> Tuple[bytes, bool]:
    """Send pkt, collect the reply, stripping local echo if the cable echoes.

    Stops as soon as `done` accepts what has arrived; otherwise after `wait` seconds,
    or once enough bytes for an echo and the reply are in.
    """
    s.reset_input_buffer()
    s.write(pkt)
    s.flush()
    buf = bytearray()
    end = time.time() + wait
    while time.time() < end and len(buf) < expect_len + len(pkt) and not (done and done(bytes(buf))):
        waiting = getattr(s, "in_waiting", None)  # ask for what is there, so a read does not sit out its timeout
        buf += s.read(512 if waiting is None else max(1, waiting))
    echoed = buf.startswith(pkt)
    if echoed:
        buf = buf[len(pkt):]
    return bytes(buf), echoed


def _request(s, code: bytes, data_len: int, wait: float = 1.0) -> Optional[bytes]:
    """Send a request and return the data of its reply, as soon as one with a good checksum is in."""
    buf, _ = transact(s, frame(code), data_len + 4, wait, lambda got: find_frame(got, code, data_len)[1])
    data, ok = find_frame(buf, code, data_len)
    return data if ok else None


def get_status(s) -> Optional[dict]:
    """Send Get Status. Returns the parsed status, or None if no valid reply."""
    data = _request(s, b"A", 16)
    return None if data is None else parse_status(data)


def get_lcd(s) -> Optional[Tuple[str, Tuple[int, int]]]:
    data = _request(s, b"L", 66)
    return None if data is None else parse_lcd(data)


def wait_for_scanner(s, timeout: float = 20.0) -> bool:
    """Poll Get Status until the scanner answers (e.g. after an upload)."""
    end = time.time() + timeout
    while time.time() < end:
        if _request(s, b"A", 16, wait=0.5) is not None:
            return True
        time.sleep(0.5)
    return False


def read_image(s, idle: float = 3.0, progress: Optional[Progress] = None) -> bytes:
    """Download the memory image (scanner in its normal scan/hold state).

    Raises TransportError unless exactly 511 good blocks arrive.
    """
    s.reset_input_buffer()
    for pkt in (frame(b"C", b"\x00"), frame(b"P", b"\x01"), b"E"):
        s.write(pkt)
        s.flush()
        if pkt != b"E":
            time.sleep(FRAME_GAP_S)
    raw = bytearray()
    want = EXPECTED_BLOCKS * BLOCK_LEN
    start = last = time.time()
    while len(raw) < want + 64:
        chunk = s.read(4096)
        now = time.time()
        if chunk:
            raw += chunk
            last = now
            if progress:
                progress(min(len(raw), want), want)
        elif (raw and now - last > idle) or (not raw and now - start > 5):
            break
    if not raw:
        raise TransportError(
            "no data from the scanner. Check the crossover cable with 'status' "
            "first; the scanner must be on its normal scan/hold screen, not a clone menu.")
    image, good, bad = parse_blocks(bytes(raw))
    if good != EXPECTED_BLOCKS or bad:
        raise TransportError(
            f"download incomplete: {good} good / {bad} bad blocks "
            f"(expected {EXPECTED_BLOCKS} good)")
    return image


def write_image(s, image: bytes, gap: float = DEFAULT_UPLOAD_GAP_S,
                progress: Optional[Progress] = None) -> None:
    """Upload a memory image. Does NOT back up or verify: use the CLI's
    `upload`, or do backup -> write -> read-back yourself.

    Nothing is written unless the scanner answers 'E' (ready) within ~2 s.
    """
    blocks = build_blocks(image)  # size check happens before touching the radio
    s.reset_input_buffer()
    s.write(frame(b"C", b"\x00"))
    s.flush()
    time.sleep(FRAME_GAP_S)
    s.write(frame(b"P", b"\x03"))
    s.flush()
    ready = bytearray()
    end = time.time() + 2.0
    while time.time() < end and b"E" not in ready:
        ready += s.read(16)
    if b"E" not in ready:
        raise TransportError(
            f"scanner didn't say ready (got {bytes(ready).hex(' ') or 'nothing'}); "
            "nothing was written")
    for n, blk in enumerate(blocks):
        t0 = time.time()
        try:
            s.write(blk)
            s.flush()
        except OSError as e:  # pyserial's errors are OSErrors
            raise WriteInterruptedError(f"the link failed at block {n + 1} of {len(blocks)} ({e})") from e
        rest = gap - (time.time() - t0)
        if rest > 0:
            time.sleep(rest)
        if progress:
            progress(n + 1, len(blocks))
