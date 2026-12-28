# SPDX-License-Identifier: GPL-3.0-or-later
"""The 65,408-byte scanner memory image (docs/radios/psr500/memory-map.md).

`Image` owns a mutable buffer and only ever edits the bytes a caller asks it
to; everything else is written back exactly as downloaded.
"""
from __future__ import annotations

from pathlib import Path
from typing import Iterator, List, Optional, Union

from .conventional import RECORD_SIZE, Conventional
from .advanced import AdvancedConfig, decode_advanced, encode_advanced
from .lockouts import decode_lockouts, encode_lockouts
from .objects import (add_conventional, add_search_object, add_sweeper, add_talkgroup, add_trunk_system, clear_hit_counts,
                      default_talkgroup, delete_conventional, delete_search_object, delete_sweeper,
                      delete_talkgroup, delete_trunk_system, duplicate_conventional, duplicate_search_object,
                      duplicate_sweeper, duplicate_talkgroup, duplicate_trunk_system, move_object)
from .search import (decode_search_object, decode_sweeper, encode_search_object, encode_sweeper,
                     list_search_objects, list_sweepers)
from .general import GeneralConfig, decode_general, encode_general, repair_checksum
from .trunking import (Talkgroup, TrunkSystem, decode_talkgroup, decode_trunk_system, encode_talkgroup,
                       encode_trunk_system, list_talkgroups, list_trunk_systems)
from .transport import BLOCK_LEN, EXPECTED_BLOCKS, IMAGE_SIZE, build_blocks, parse_blocks

# Bytes 0-1 identify the format. Byte 2 and others hold settings (Digital AGC,
# Key Repeat, ...) and change with configuration, so they must not be checked.
HEADER_MAGIC = b"\x01\x05"

STREAM_FILE_SIZE = EXPECTED_BLOCKS * BLOCK_LEN  # 67,452

IN_USE_TABLE = 0x0980   # 2 bytes per object index
OBJECT_BASE = 0x1800    # 32-byte records
IN_USE = b"\xff\x0f"
FREE = b"\xff\xff"

# The table runs 0x980..0x17FF (1856 entries); the record pool runs
# 0x1800..0xFF7F (1852 records). The record pool is the limit: 1852 object blocks.
MAX_OBJECTS = min((OBJECT_BASE - IN_USE_TABLE) // 2,
                  (IMAGE_SIZE - OBJECT_BASE) // RECORD_SIZE)


class ImageError(ValueError):
    """The data is not a recognized scanner image."""


class Image:
    def __init__(self, data: Union[bytes, bytearray]):
        problems = validate(data)
        if problems:
            raise ImageError("; ".join(problems))
        self.data = bytearray(data)

    # ---- file I/O
    @classmethod
    def from_file_bytes(cls, raw: bytes) -> "Image":
        """Accepts a 65,408-byte image or a raw-stream `.bin` (the raw 511-block
        wire stream, 67,452 bytes), and returns the image either way."""
        if len(raw) == STREAM_FILE_SIZE:
            image, good, bad = parse_blocks(raw)
            if good != EXPECTED_BLOCKS or bad:
                raise ImageError(f"PSREdit500 file is damaged: {good} good / {bad} bad blocks")
            return cls(image)
        return cls(raw)

    @classmethod
    def load(cls, path: Union[str, Path]) -> "Image":
        return cls.from_file_bytes(Path(path).read_bytes())

    def to_stream_bytes(self) -> bytes:
        """The image as a raw-stream `.bin` (the block format used on the wire)."""
        return b"".join(build_blocks(bytes(self.data)))

    def save_stream(self, path: Union[str, Path]) -> None:
        Path(path).write_bytes(self.to_stream_bytes())

    def save(self, path: Union[str, Path]) -> None:
        Path(path).write_bytes(bytes(self.data))

    def tobytes(self) -> bytes:
        return bytes(self.data)

    # ---- object table
    @staticmethod
    def _check_index(n: int) -> None:
        if not 0 <= n < MAX_OBJECTS:
            raise IndexError(f"object index {n} out of range 0..{MAX_OBJECTS - 1}")

    def object_state(self, n: int) -> str:
        """'used', 'free', or 'unknown' (table entry is neither FF 0F nor FF FF)."""
        self._check_index(n)
        entry = bytes(self.data[IN_USE_TABLE + 2 * n:IN_USE_TABLE + 2 * n + 2])
        if entry == IN_USE:
            return "used"
        if entry == FREE:
            return "free"
        return "unknown"

    def in_use(self, n: int) -> bool:
        return self.object_state(n) == "used"

    def used_indices(self) -> List[int]:
        return [n for n in range(MAX_OBJECTS) if self.in_use(n)]

    def unrecognized_entries(self) -> List[int]:
        """Object table entries that are neither free, a conventional channel, nor
        part of a talkgroup, trunking system, search object or sweeper."""
        # The top four bits of an entry are the kind; kind 0 is only known as FF 0F.
        return [n for n in range(MAX_OBJECTS)
                if self.object_state(n) == "unknown" and self.data[IN_USE_TABLE + 2 * n + 1] >> 4 not in (1, 2, 3, 4)]

    # ---- conventional objects
    @staticmethod
    def record_offset(n: int) -> int:
        return OBJECT_BASE + RECORD_SIZE * n

    def raw_record(self, n: int) -> bytes:
        off = self.record_offset(n)
        return bytes(self.data[off:off + RECORD_SIZE])

    def get_conventional(self, n: int) -> Conventional:
        """Decode object n. Only meaningful for conventional objects; the other
        kinds have their own accessors."""
        self._check_index(n)
        if not self.in_use(n):
            raise ValueError(f"object {n} is not in use")
        return Conventional.decode(self.raw_record(n))

    def set_conventional(self, n: int, rec: Conventional) -> None:
        """Re-encode rec over the existing record, preserving unknown bytes."""
        self._check_index(n)
        if not self.in_use(n):
            raise ValueError(f"object {n} is not in use; use add_conventional for a new one")
        off = self.record_offset(n)
        self.data[off:off + RECORD_SIZE] = rec.encode(self.raw_record(n))

    def get_general(self) -> GeneralConfig:
        """The General Configuration settings (welcome text, flags, blink times, ...)."""
        return decode_general(self.data)

    def set_general(self, cfg: GeneralConfig) -> None:
        """Write settings back, preserving unmapped bytes; fixes the checksum."""
        self.data[:] = encode_general(cfg, bytes(self.data))

    def repair_checksum(self) -> None:
        """Make the settings checksum match the settings as they are (see checks.image_faults)."""
        repair_checksum(self.data)

    # Adding, duplicating and deleting objects. Each changes this image in place and returns the
    # index of the new object (or nothing for a delete). They raise when the codec refuses.

    def add_conventional(self, rec: Conventional) -> int:
        self.data[:], index = add_conventional(bytes(self.data), rec)
        return index

    def hit_count(self, index: int) -> int:
        """The scanner-maintained hit count of a channel, talkgroup, search object or sweeper (head index)."""
        at = OBJECT_BASE + RECORD_SIZE * index + 0x18
        return int.from_bytes(self.data[at:at + 2], "little")

    def clear_hit_counts(self, indices) -> None:
        self.data[:] = clear_hit_counts(bytes(self.data), indices)

    def duplicate_conventional(self, n: int) -> int:
        self.data[:], index = duplicate_conventional(bytes(self.data), n)
        return index

    def delete_conventional(self, n: int) -> None:
        self.data[:] = delete_conventional(bytes(self.data), n)

    def move_object(self, index: int, direction: int) -> Optional[int]:
        """Move a channel or talkgroup one place earlier (-1) or later (1); returns its new number,
        or None (and changes nothing) when it is already at that end."""
        moved = move_object(bytes(self.data), index, direction)
        if moved is None:
            return None
        self.data[:], other = moved
        return other

    def default_talkgroup(self, system_index: int) -> Talkgroup:
        """A talkgroup with the default settings for the system whose head object is `system_index`."""
        return default_talkgroup(bytes(self.data), system_index)

    def add_talkgroup(self, tg: Talkgroup) -> int:
        self.data[:], index = add_talkgroup(bytes(self.data), tg)
        return index

    def duplicate_talkgroup(self, i: int) -> int:
        self.data[:], index = duplicate_talkgroup(bytes(self.data), i)
        return index

    def delete_talkgroup(self, i: int) -> None:
        self.data[:] = delete_talkgroup(bytes(self.data), i)

    def add_trunk_system(self, sys: TrunkSystem) -> int:
        """Returns the head index of the new system."""
        self.data[:], head = add_trunk_system(bytes(self.data), sys)
        return head

    def duplicate_trunk_system(self, head: int) -> int:
        self.data[:], new = duplicate_trunk_system(bytes(self.data), head)
        return new

    def delete_trunk_system(self, head: int) -> None:
        """Also deletes the system's talkgroups."""
        self.data[:] = delete_trunk_system(bytes(self.data), head)

    def trunk_systems(self) -> List[int]:
        """Head object indices of the trunking systems."""
        return list_trunk_systems(self.data)

    def get_trunk_system(self, head: int) -> TrunkSystem:
        return decode_trunk_system(bytes(self.data), head)

    def set_trunk_system(self, head: int, cfg: TrunkSystem) -> None:
        """Edit the system in place (refuses type changes that need the chain reallocated)."""
        self.data[:] = encode_trunk_system(cfg, bytes(self.data), head)

    def talkgroups(self) -> List[int]:
        """Object indices of the trunking talkgroups."""
        return list_talkgroups(self.data)

    def get_talkgroup(self, index: int) -> Talkgroup:
        return decode_talkgroup(bytes(self.data), index)

    def set_talkgroup(self, index: int, tg: Talkgroup) -> None:
        self.data[:] = encode_talkgroup(tg, bytes(self.data), index)

    def get_advanced(self) -> AdvancedConfig:
        """The Weather/Advanced settings (WX, timers, ZeroMatic, SAME entries, ...)."""
        return decode_advanced(self.data)

    def set_advanced(self, cfg: AdvancedConfig) -> None:
        """Write them back, preserving unmapped bytes; fixes the checksum."""
        self.data[:] = encode_advanced(cfg, bytes(self.data))

    def search_objects(self) -> List[int]:
        """Head object indices of the search objects (limit and service)."""
        return list_search_objects(self.data)

    def get_search_object(self, head: int):
        return decode_search_object(self.data, head)

    def set_search_object(self, head: int, obj) -> None:
        self.data[:] = encode_search_object(obj, self.data, head)

    def add_search_object(self, obj) -> int:
        out, head = add_search_object(self.data, obj)
        self.data[:] = out
        return head

    def duplicate_search_object(self, head: int) -> int:
        out, new = duplicate_search_object(self.data, head)
        self.data[:] = out
        return new

    def delete_search_object(self, head: int) -> None:
        self.data[:] = delete_search_object(self.data, head)

    def sweepers(self) -> List[int]:
        """Head object indices of the sweepers."""
        return list_sweepers(self.data)

    def get_sweeper(self, head: int):
        return decode_sweeper(self.data, head)

    def set_sweeper(self, head: int, sw) -> None:
        self.data[:] = encode_sweeper(sw, self.data, head)

    def add_sweeper(self, sw) -> int:
        out, head = add_sweeper(self.data, sw)
        self.data[:] = out
        return head

    def duplicate_sweeper(self, head: int) -> int:
        out, new = duplicate_sweeper(self.data, head)
        self.data[:] = out
        return new

    def delete_sweeper(self, head: int) -> None:
        self.data[:] = delete_sweeper(self.data, head)

    def get_lockouts(self) -> List[int]:
        """The search/sweeper lockout frequencies in Hz, ascending."""
        return decode_lockouts(self.data)

    def set_lockouts(self, hz) -> None:
        """Replace the lockout list (sorted for you); fixes the checksum."""
        self.data[:] = encode_lockouts(hz, self.data)

    def conventional_objects(self) -> Iterator[tuple]:
        """Yield (index, Conventional) for every in-use object."""
        for n in self.used_indices():
            yield n, self.get_conventional(n)


def validate(data: Union[bytes, bytearray]) -> List[str]:
    """Return a list of reasons this is not a known image (empty = OK)."""
    problems = []
    if len(data) != IMAGE_SIZE:
        problems.append(f"size is {len(data)} bytes, expected {IMAGE_SIZE}")
    if bytes(data[:len(HEADER_MAGIC)]) != HEADER_MAGIC:
        problems.append(
            f"header {bytes(data[:2]).hex(' ')} does not match the PSR-500-family "
            f"signature {HEADER_MAGIC.hex(' ')}")
    return problems
