# SPDX-License-Identifier: GPL-3.0-or-later
"""V-Scanner folders: the 21 saved copies of memory a scanner keeps beside its own.

Everything here was learned from USB captures of the serial wire traffic
(docs/radios/psr500/protocol.md, "V-Scanner folders"). Loading a folder into the
scanner's memory is done on its keys; there is no command for it here.

A folder is a 26-byte header (one byte whose meaning is unknown, FF, a 16
character name, three segment lengths and a sum of the first 24 bytes) followed
by three parts of a memory image. The TypeScript library (vscanner.ts) behaves
the same way.
"""
from __future__ import annotations

import time
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from typing import Callable, Iterator, List, Optional, Tuple

from ...link import Progress, TransportError, WriteInterruptedError
from ...upload import UploadRefused
from .checks import write_blockers
from .image import HEADER_MAGIC, ImageError, validate
from .transport import ETX, FRAME_GAP_S, IMAGE_SIZE, STX, frame

FOLDER_COUNT = 21
NAME_LENGTH = 16
HEADER_SIZE = 26
FOLDER_SIZE = 64781
# The parts of a memory image that a folder holds, in order, as (start, end).
SEGMENTS = ((0x0002, 0x06FD), (0x0980, 0x17F8), (0x1800, IMAGE_SIZE))
# Header bytes 18-23: three little-endian lengths, the same in every folder seen.
LENGTHS = bytes.fromhex("fb 06 78 0e 80 e7")
# First header byte of a new folder. Folders written from a computer held 0x11 and one the
# scanner saved itself held 0x28; the scanner loaded both. Its meaning is unknown.
WRITER_BYTE = 0x11

ENQ, ACK = 0x05, 0x06

# After leaving folder mode the scanner stays silent for 5 to 6 seconds (measured), so keep
# asking for longer than that: each try takes about 1.2 seconds.
ENTER_TRIES = 12
ENTER_WAIT_S = 1.0
ACK_WAIT_S = 3.0
REPLY_WAIT_S = 3.0    # for the first byte of a read reply
IDLE_S = 1.0          # a reply that stops this long is over
STORE_WAIT_S = 15.0   # for the acknowledgment of a written folder
CHUNK = 128


# --------------------------------------------------------------------- frames

def folder_letter(folder: int) -> bytes:
    """The byte that names a folder in a request: '0' for folder 0, and so on."""
    if not isinstance(folder, int) or not 0 <= folder < FOLDER_COUNT:
        raise ValueError(f"folder must be 0..{FOLDER_COUNT - 1}, got {folder!r}")
    return bytes([0x30 + folder])


def enter_frame() -> bytes:
    return frame(b"Z", b"\x01")


def leave_frame() -> bytes:
    return frame(b"Z", b"\x00")


def read_frame(folder: int, address: int, length: int) -> bytes:
    return frame(b"R", folder_letter(folder) + address.to_bytes(2, "big") + length.to_bytes(2, "big"))


def write_frame(folder: int, length: int) -> bytes:
    return frame(b"W", folder_letter(folder) + length.to_bytes(2, "big"))


def erase_frame(folder: int) -> bytes:
    return frame(b"E", folder_letter(folder))


def data_frame(data: bytes) -> bytes:
    """Folder bytes as sent either way: STX data ETX sum, sum = (data + ETX) & 0xFF."""
    body = bytes(data) + bytes([ETX])
    return bytes([STX]) + body + bytes([sum(body) & 0xFF])


# --------------------------------------------------------------------- format

@dataclass(frozen=True)
class FolderHeader:
    name: str
    writer: int                 # the first byte
    problems: Tuple[str, ...]   # empty when the header is one this code understands


def header_check(header: bytes) -> int:
    return sum(header[:24]) & 0xFFFF


def parse_header(data: bytes) -> Optional[FolderHeader]:
    """Decode the first 26 bytes of a folder; None for an empty folder (all FF)."""
    if len(data) < HEADER_SIZE:
        raise ValueError(f"a folder header is {HEADER_SIZE} bytes, got {len(data)}")
    head = bytes(data[:HEADER_SIZE])
    if head == b"\xff" * HEADER_SIZE:
        return None
    problems = []
    if head[1] != 0xFF:
        problems.append("the second header byte is not FF")
    if head[18:24] != LENGTHS:
        problems.append("the folder's part lengths are not the known ones")
    if int.from_bytes(head[24:26], "little") != header_check(head):
        problems.append("the header check does not match")
    name = "".join(chr(b) if 32 <= b < 127 else "?" for b in head[2:2 + NAME_LENGTH]).rstrip(" ")
    return FolderHeader(name, head[0], tuple(problems))


def encode_name(name: str) -> bytes:
    if not name.strip(" "):
        raise ValueError("a folder needs a name")
    if len(name) > NAME_LENGTH or any(not 32 <= ord(c) < 127 for c in name):
        raise ValueError(f"a folder name is up to {NAME_LENGTH} plain ASCII characters, got {name!r}")
    return name.ljust(NAME_LENGTH).encode("ascii")


def folder_from_image(image: bytes, name: str, base: Optional[bytes] = None) -> bytes:
    """Build a folder from a memory image.

    With `base` (a folder), its first two bytes are kept, and so is its name field
    when `name` is the name it already shows.
    """
    problems = validate(image)
    if problems:
        raise ImageError("; ".join(problems))
    old = None if base is None else parse_header(base)
    if old is not None and old.name == name:
        field = bytes(base[2:2 + NAME_LENGTH])
    else:
        field = encode_name(name)
    first = bytes([WRITER_BYTE, 0xFF]) if old is None else bytes(base[:2])
    head = first + field + LENGTHS
    head += header_check(head).to_bytes(2, "little")
    return head + b"".join(bytes(image[a:b]) for a, b in SEGMENTS)


def image_from_folder(folder: bytes) -> Tuple[str, bytes]:
    """Return (name, memory image). The bytes a folder does not hold are set to FF."""
    if len(folder) != FOLDER_SIZE:
        raise ImageError(f"a folder is {FOLDER_SIZE} bytes, got {len(folder)}")
    header = parse_header(folder)
    if header is None:
        raise ImageError("the folder is empty")
    if header.problems:
        raise ImageError("; ".join(header.problems))
    image = bytearray(b"\xff" * IMAGE_SIZE)
    image[:len(HEADER_MAGIC)] = HEADER_MAGIC
    at = HEADER_SIZE
    for start, end in SEGMENTS:
        image[start:end] = folder[at:at + end - start]
        at += end - start
    return header.name, bytes(image)


# --------------------------------------------------------------------- serial

def _send(s, data: bytes) -> None:
    s.write(data)
    s.flush()


def _receive(s, count: int, sent: bytes, first_wait: float, idle: float,
             progress: Optional[Progress] = None) -> bytes:
    """Collect `count` bytes of reply to `sent`, skipping a cable's echo of it. Short on timeout."""
    got = bytearray()
    start = last = time.time()
    while True:
        if got.startswith(sent):
            body = got[len(sent):]
        elif sent.startswith(bytes(got)):
            body = bytearray()  # still only the echo, perhaps
        else:
            body = got
        if progress and body:
            progress(min(len(body), count), count)
        if len(body) >= count:
            return bytes(body[:count])
        waiting = getattr(s, "in_waiting", None)
        chunk = s.read(4096 if waiting is None else max(1, waiting))
        now = time.time()
        if chunk:
            got += chunk
            last = now
        elif (got and now - last > idle) or (not got and now - start > first_wait):
            return bytes(body)


def _acknowledged(s, sent: bytes, wait: float) -> bool:
    s.reset_input_buffer()
    _send(s, sent)
    return _receive(s, 1, sent, wait, wait) == bytes([ACK])


def enter(s) -> None:
    """Put the scanner in folder mode, retrying while it is not yet answering."""
    s.reset_input_buffer()
    _send(s, frame(b"C", b"\x00"))
    time.sleep(FRAME_GAP_S)
    for _ in range(ENTER_TRIES):
        _send(s, enter_frame())
        time.sleep(FRAME_GAP_S)
        if _acknowledged(s, bytes([ENQ]), ENTER_WAIT_S):
            return
    raise TransportError(
        "the scanner did not answer. Check the cable with 'status' first; "
        "the scanner must be on its normal scan/hold screen.")


def leave(s) -> None:
    _send(s, leave_frame())  # no reply


@contextmanager
def session(s) -> Iterator[None]:
    try:
        enter(s)  # inside: a scanner whose answers were lost may have entered all the same
        yield
    finally:
        # What happened to the work matters more than a link that failed while leaving.
        with suppress(OSError):
            leave(s)


def read_range(s, folder: int, address: int, length: int, progress: Optional[Progress] = None) -> bytes:
    """Read part of a folder (inside a session)."""
    request = read_frame(folder, address, length)
    s.reset_input_buffer()
    _send(s, request)
    reply = _receive(s, length + 4, request, REPLY_WAIT_S, IDLE_S, progress)
    if len(reply) != length + 4 or reply[0] != ACK or reply[1] != STX or reply[-2] != ETX:
        raise TransportError(f"folder {folder}: got {len(reply)} of {length + 4} bytes")
    if sum(reply[2:-1]) & 0xFF != reply[-1]:
        raise TransportError(f"folder {folder}: the reply's check does not match")
    _send(s, bytes([ACK]))  # without it the scanner ignores the next request
    return reply[2:-2]


def list_folders(s) -> List[Optional[FolderHeader]]:
    """The headers of all folders, None where a folder is empty (inside a session)."""
    if not _acknowledged(s, bytes([ENQ]), ACK_WAIT_S):
        raise TransportError("the scanner did not answer the folder listing")
    return [parse_header(read_range(s, n, 0, HEADER_SIZE)) for n in range(FOLDER_COUNT)]


def read_folder(s, folder: int, progress: Optional[Progress] = None) -> Optional[bytes]:
    """A whole folder, or None if it is empty (inside a session)."""
    if parse_header(read_range(s, folder, 0, HEADER_SIZE)) is None:
        return None
    return read_range(s, folder, 0, FOLDER_SIZE, progress)


def read_all_folders(
    s,
    on_folder: Optional[Callable[[int, Optional[bytes]], None]] = None,
    progress: Optional[Progress] = None,
    on_start: Optional[Callable[[int], None]] = None,
    stop: Optional[Callable[[], bool]] = None,
) -> List[Optional[bytes]]:
    """Read every folder in turn (inside a session). Reads only.

    `on_folder(n, content)` is called as soon as each folder is read (content is None if the
    folder is empty), so the caller can keep it at once; an exception there ends the run.
    `stop()` is asked before each folder and ends the run there if it returns True. The result
    holds the folders reached, so it is shorter than FOLDER_COUNT if `stop` ended the run.
    """
    out: List[Optional[bytes]] = []
    for n in range(FOLDER_COUNT):
        if stop is not None and stop():
            break
        if on_start is not None:
            on_start(n)
        content = read_folder(s, n, progress)
        out.append(content)
        if on_folder is not None:
            on_folder(n, content)
    return out


def write_folder(s, folder: int, data: bytes, progress: Optional[Progress] = None) -> None:
    """Send a folder (inside a session). Does NOT back up or verify: use `safe_write_folder`."""
    if len(data) != FOLDER_SIZE:
        raise ValueError(f"a folder is {FOLDER_SIZE} bytes, got {len(data)}")
    header = parse_header(data)
    if header is None or header.problems:
        raise ValueError("not a well-formed folder")
    if not _acknowledged(s, bytes([ENQ]), ACK_WAIT_S):
        raise TransportError("the scanner did not answer; nothing was written")
    if not _acknowledged(s, write_frame(folder, FOLDER_SIZE), ACK_WAIT_S):
        raise TransportError("the scanner did not accept the write; nothing was written")
    packet = data_frame(data)
    s.reset_input_buffer()
    try:
        for at in range(0, len(packet), CHUNK):
            _send(s, packet[at:at + CHUNK])
            if progress:
                progress(min(at + CHUNK, len(packet)), len(packet))
        reply = _receive(s, 1, packet, STORE_WAIT_S, STORE_WAIT_S)
    except OSError as e:
        raise WriteInterruptedError(f"the link failed while writing folder {folder} ({e}); "
                                    "the folder may be incomplete") from e
    if reply != bytes([ACK]):
        raise TransportError(f"folder {folder} was not acknowledged and may be incomplete")


def erase_folder(s, folder: int) -> None:
    """Erase a folder (inside a session). Does NOT back up: use `safe_erase_folder`."""
    if not _acknowledged(s, erase_frame(folder), ACK_WAIT_S):
        raise TransportError(f"the scanner did not acknowledge erasing folder {folder}")


# --------------------------------------------------------------------- writes

@dataclass(frozen=True)
class FolderResult:
    # "unchanged": nothing to do, nothing sent      "canceled": declined, nothing changed
    # "verified": done and read back as expected    "mismatch": done, read-back differs
    # "unverified": done, but not read back
    status: str
    message: str
    replaced: Optional[str]  # the name the folder had, None if it was empty


def _require_backup_choice(what: str, on_backup, skip_backup: bool) -> None:
    if not skip_backup and on_backup is None:
        raise UploadRefused(f"refusing to {what}: no backup handler was given "
                            f"(pass skip_backup=True to {what} without a backup)")


def safe_write_folder(s, folder: int, image: bytes, name: str, *,
                      on_backup: Optional[Callable[[bytes], None]] = None,
                      skip_backup: bool = False,
                      confirm: Optional[Callable[[Optional[str]], bool]] = None,
                      verify: bool = True,
                      on_phase: Optional[Callable[[str], None]] = None,
                      progress: Optional[Progress] = None) -> FolderResult:
    """Write a memory image to a folder, with the same rules as `safe_upload`.

    `on_backup` receives the folder's current bytes before anything is written, if
    the folder holds anything; it is required unless `skip_backup` is true.
    `confirm(name_being_replaced)` may return False to cancel.
    """
    image = bytes(image)
    problems = validate(image) or write_blockers(image)
    if problems:
        raise UploadRefused("refusing to write: " + "; ".join(problems))
    data = folder_from_image(image, name)
    folder_letter(folder)
    _require_backup_choice("write", on_backup, skip_backup)
    phase = on_phase or (lambda _: None)

    with session(s):
        header = parse_header(read_range(s, folder, 0, HEADER_SIZE))
        replaced = None if header is None else header.name
        if header is not None and not skip_backup:
            phase("backup")
            old = read_range(s, folder, 0, FOLDER_SIZE)
            on_backup(old)
            if old == data:
                return FolderResult("unchanged", "The folder already holds this; nothing to do.", replaced)
        if confirm is not None and not confirm(replaced):
            return FolderResult("canceled", "Canceled; nothing was written.", replaced)
        phase("write")
        write_folder(s, folder, data, progress)
        if not verify:
            return FolderResult("unverified", "Written, but not read back (verification was turned off).", replaced)
        phase("verify")
        try:
            after = read_range(s, folder, 0, FOLDER_SIZE)
        except (TransportError, OSError) as e:
            return FolderResult("unverified", f"Written, but the read-back failed ({e}).", replaced)
    if after == data:
        return FolderResult("verified", "Verify OK: the folder matches what was sent.", replaced)
    return FolderResult("mismatch", "MISMATCH: the folder differs from what was sent. Write it again.", replaced)


def safe_erase_folder(s, folder: int, *,
                      on_backup: Optional[Callable[[bytes], None]] = None,
                      skip_backup: bool = False,
                      confirm: Optional[Callable[[Optional[str]], bool]] = None,
                      on_phase: Optional[Callable[[str], None]] = None) -> FolderResult:
    """Erase a folder after handing its contents to `on_backup` (unless `skip_backup`)."""
    folder_letter(folder)
    _require_backup_choice("erase", on_backup, skip_backup)
    phase = on_phase or (lambda _: None)

    with session(s):
        header = parse_header(read_range(s, folder, 0, HEADER_SIZE))
        if header is None:
            return FolderResult("unchanged", "The folder is already empty.", None)
        if not skip_backup:
            phase("backup")
            on_backup(read_range(s, folder, 0, FOLDER_SIZE))
        if confirm is not None and not confirm(header.name):
            return FolderResult("canceled", "Canceled; nothing was erased.", header.name)
        phase("erase")
        erase_folder(s, folder)
        phase("verify")
        try:
            after = parse_header(read_range(s, folder, 0, HEADER_SIZE))
        except (TransportError, OSError) as e:
            return FolderResult("unverified", f"Erased, but the folder could not be read back ({e}).", header.name)
    if after is None:
        return FolderResult("verified", "Erased.", header.name)
    return FolderResult("mismatch", "The folder is still not empty.", header.name)
