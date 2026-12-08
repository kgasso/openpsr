# SPDX-License-Identifier: GPL-3.0-or-later
"""Adding, duplicating and deleting objects (docs/radios/psr500/memory-map.md, "Object table and chains").

Same rules as core/src/radios/psr500/objects.ts, observed in saved images byte for byte:

* a new or duplicated conventional channel or talkgroup takes the lowest free object index;
* a duplicate is a copy of the record except that its hit count starts at 0;
* a new or duplicated trunking system takes the highest free indices (head highest, the chain
  linking down): ten for Motorola/P25, four for EDACS/LTR. A duplicate does not copy the talkgroups;
* a delete sets the table entries to FFFF and zeroes the objects, and deleting a system also
  deletes its talkgroups.

Every function returns new bytes and never changes its input. Duplicating a search object or
sweeper has no observed behavior to follow; it copies the chain to
the two lowest free slots.
"""
from __future__ import annotations

import dataclasses
from typing import Optional, Tuple

from .conventional import RECORD_SIZE, Conventional
from .search import (KIND_SEARCH, KIND_SWEEPER, SEARCH_CHAIN, LimitSearch, ServiceSearch, Sweeper,
                     default_limit_search_stream, default_service_search_stream, default_sweeper_stream,
                     encode_search_object, encode_sweeper, read_search_stream, search_chain,
                     write_search_chain)
from .trunking import (CHAIN_EDACS, CHAIN_MOTOROLA, IMAGE_SIZE, OBJECT_COUNT, OBJECT_SIZE, POOL_OFFSET, TABLE_OFFSET,
                       Talkgroup, TrunkSystem, clear_object, decode_talkgroup, decode_trunk_system,
                       encode_talkgroup, encode_trunk_system, free_indices, list_talkgroups,
                       set_table_entry, system_chain, table_entry, write_system)

ENTRY_CONVENTIONAL = 0x0FFF
ENTRY_TALKGROUP = 0x1FFF


class ObjectError(ValueError):
    pass


def _offset(i: int) -> int:
    return POOL_OFFSET + OBJECT_SIZE * i


def _need(image) -> None:
    if len(image) != IMAGE_SIZE:
        raise ObjectError(f"need a {IMAGE_SIZE}-byte image, got {len(image)}")


def _lowest_free(image) -> int:
    free = free_indices(image)
    if not free:
        raise ObjectError("There are no free object slots left.")
    return free[0]


def _entry_is(image, index: int, entry: int, what: str) -> None:
    if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < OBJECT_COUNT:
        raise ObjectError(f"object {index!r} is out of range")
    if table_entry(image, index) != entry:
        raise ObjectError(f"object {index} is not a {what}")


# ------------------------------------------------------------- conventional

def default_conventional_record() -> bytes:
    """A new channel, as observed: list 01, digital AGC, delay on 2.0 s, AUTO with SuperTrack."""
    r = bytearray(RECORD_SIZE)
    r[1] = 0x01
    r[4:20] = b" " * 16
    r[0x15] = 0x42
    r[0x17] = 0x14
    r[0x1D] = 0x83
    return bytes(r)


def default_conventional() -> Conventional:
    return Conventional.decode(default_conventional_record())


def add_conventional(image, rec: Conventional = None) -> Tuple[bytes, int]:
    _need(image)
    rec = rec if rec is not None else default_conventional()
    index = _lowest_free(image)
    out = bytearray(image)
    set_table_entry(out, index, ENTRY_CONVENTIONAL)
    out[_offset(index):_offset(index) + OBJECT_SIZE] = rec.encode(default_conventional_record())
    return bytes(out), index


_HIT_COUNT = 0x18   # LE16, at the same place in every kind of object (the head object of a chain)


def _clear_hits(out: bytearray, index: int) -> None:
    out[_offset(index) + _HIT_COUNT:_offset(index) + _HIT_COUNT + 2] = bytes(2)


def duplicate_conventional(image, n: int) -> Tuple[bytes, int]:
    _need(image)
    _entry_is(image, n, ENTRY_CONVENTIONAL, "conventional channel")
    index = _lowest_free(image)
    out = bytearray(image)
    set_table_entry(out, index, ENTRY_CONVENTIONAL)
    out[_offset(index):_offset(index) + OBJECT_SIZE] = image[_offset(n):_offset(n) + OBJECT_SIZE]
    _clear_hits(out, index)
    return bytes(out), index


def _require_counted(image, index: int) -> None:
    if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < OBJECT_COUNT:
        raise ObjectError(f"object {index!r} is out of range")
    entry = table_entry(image, index)
    if entry in (ENTRY_CONVENTIONAL, ENTRY_TALKGROUP):
        return
    kind = entry >> 12
    if kind in (KIND_SEARCH, KIND_SWEEPER):
        search_chain(image, index, kind)    # raises unless it is a head
        return
    raise ObjectError(f"object {index} has no hit count")


def clear_hit_counts(image, indices) -> bytes:
    """Resets the hit count of channels, talkgroups, search objects and sweepers (chains by their head) to 0
    and changes nothing else. A trunking system has no
    hit count (those bytes hold a frequency there), so it is refused."""
    _need(image)
    picked = list(indices)
    if not picked:
        raise ObjectError("There are no objects to clear.")
    out = bytearray(image)
    for i in picked:
        _require_counted(image, i)
        _clear_hits(out, i)
    return bytes(out)


def delete_conventional(image, n: int) -> bytes:
    _need(image)
    _entry_is(image, n, ENTRY_CONVENTIONAL, "conventional channel")
    out = bytearray(image)
    clear_object(out, n)
    return bytes(out)


# -------------------------------------------------------------------- order

def swap_objects(image, a: int, b: int) -> bytes:
    """Exchange two channels, or two talkgroups: the records trade places, every byte of each kept,
    so each takes the other's object number."""
    _need(image)
    if a == b:
        raise ObjectError("Choose two different objects.")
    kind = _movable(image, a)
    _entry_is(image, b, kind, "conventional channel" if kind == ENTRY_CONVENTIONAL else "trunking talkgroup")
    out = bytearray(image)
    out[_offset(a):_offset(a) + OBJECT_SIZE] = image[_offset(b):_offset(b) + OBJECT_SIZE]
    out[_offset(b):_offset(b) + OBJECT_SIZE] = image[_offset(a):_offset(a) + OBJECT_SIZE]
    return bytes(out)


def _movable(image, index: int) -> int:
    """The table entry of a channel or talkgroup; other objects cannot be moved."""
    if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < OBJECT_COUNT:
        raise ObjectError(f"object {index!r} is out of range")
    entry = table_entry(image, index)
    if entry not in (ENTRY_CONVENTIONAL, ENTRY_TALKGROUP):
        raise ObjectError(f"object {index} is not a channel or a talkgroup")
    return entry


def neighbor_of(image, index: int, direction: int) -> Optional[int]:
    """The object next to `index` in object order, before (-1) or after (1): among the channels, or
    among the talkgroups of the same system. None at the first or last one."""
    _need(image)
    kind = _movable(image, index)
    system = decode_talkgroup(image, index).system_index if kind == ENTRY_TALKGROUP else None
    i = index + direction
    while 0 <= i < OBJECT_COUNT:
        if table_entry(image, i) == kind and (system is None or decode_talkgroup(image, i).system_index == system):
            return i
        i += direction
    return None


def move_object(image, index: int, direction: int) -> Optional[Tuple[bytes, int]]:
    """Move a channel or talkgroup one place earlier (-1) or later (1) by swapping with its
    neighbor. Returns the new bytes and number, or None when it is already at that end."""
    other = neighbor_of(image, index, direction)
    return None if other is None else (swap_objects(image, index, other), other)


# --------------------------------------------------------------- talkgroups

def default_talkgroup_record(system_index: int) -> bytes:
    """A new talkgroup, as observed: list 01, delay on 2.0 s, Talkgroup type."""
    r = bytearray(RECORD_SIZE)
    r[0] = 0x01
    r[1] = 0x01
    r[4:20] = b" " * 16
    r[0x15] = 0x40
    r[0x17] = 0x14
    r[0x1A:0x1C] = system_index.to_bytes(2, "little")
    return bytes(r)


def default_talkgroup(image, system_index: int) -> Talkgroup:
    system_chain(image, system_index)       # raises unless it is a real system head
    out = bytearray(image)
    index = _lowest_free(out)
    set_table_entry(out, index, ENTRY_TALKGROUP)
    out[_offset(index):_offset(index) + OBJECT_SIZE] = default_talkgroup_record(system_index)
    return decode_talkgroup(bytes(out), index)


def add_talkgroup(image, tg: Talkgroup) -> Tuple[bytes, int]:
    _need(image)
    system_chain(image, tg.system_index)
    index = _lowest_free(image)
    out = bytearray(image)
    set_table_entry(out, index, ENTRY_TALKGROUP)
    out[_offset(index):_offset(index) + OBJECT_SIZE] = default_talkgroup_record(tg.system_index)
    return encode_talkgroup(tg, bytes(out), index), index


def duplicate_talkgroup(image, i: int) -> Tuple[bytes, int]:
    _need(image)
    _entry_is(image, i, ENTRY_TALKGROUP, "trunking talkgroup")
    index = _lowest_free(image)
    out = bytearray(image)
    set_table_entry(out, index, ENTRY_TALKGROUP)
    out[_offset(index):_offset(index) + OBJECT_SIZE] = image[_offset(i):_offset(i) + OBJECT_SIZE]
    _clear_hits(out, index)
    return bytes(out), index


def delete_talkgroup(image, i: int) -> bytes:
    _need(image)
    _entry_is(image, i, ENTRY_TALKGROUP, "trunking talkgroup")
    out = bytearray(image)
    clear_object(out, i)
    return bytes(out)


def _talkgroup_selection(image, indices) -> list:
    """The selected talkgroup objects as a list, refusing an empty or repeated selection."""
    picked = list(indices)
    if not picked:
        raise ObjectError("Select at least one talkgroup.")
    if len(set(picked)) != len(picked):
        raise ObjectError("A talkgroup is selected more than once.")
    for i in picked:
        _entry_is(image, i, ENTRY_TALKGROUP, "trunking talkgroup")
    return picked


def copy_talkgroups(image, indices, system_index: int) -> Tuple[bytes, list]:
    """Copy talkgroups to another system: each selected talkgroup is duplicated, in
    order, into the lowest free slot with every byte the same except its system link (+0x1A)."""
    _need(image)
    picked = _talkgroup_selection(image, indices)
    system_chain(image, system_index)       # raises unless it is a real system head
    free = free_indices(image)
    if len(free) < len(picked):
        raise ObjectError(f"Copying {len(picked)} talkgroups needs {len(picked)} free slots; {len(free)} are free.")
    out = bytearray(image)
    made = free[:len(picked)]
    for src, dst in zip(picked, made):
        set_table_entry(out, dst, ENTRY_TALKGROUP)
        out[_offset(dst):_offset(dst) + OBJECT_SIZE] = image[_offset(src):_offset(src) + OBJECT_SIZE]
        out[_offset(dst) + 0x1A:_offset(dst) + 0x1C] = system_index.to_bytes(2, "little")
    return bytes(out), made


def move_talkgroups(image, indices, system_index: int) -> bytes:
    """Move talkgroups to a different system: only each object's system link changes."""
    _need(image)
    picked = _talkgroup_selection(image, indices)
    system_chain(image, system_index)
    out = bytearray(image)
    for i in picked:
        if decode_talkgroup(image, i).system_index == system_index:
            raise ObjectError(f"Talkgroup {i} is already in system {system_index}.")
        out[_offset(i) + 0x1A:_offset(i) + 0x1C] = system_index.to_bytes(2, "little")
    return bytes(out)


def renumber_talkgroups(image, indices, first: int) -> Tuple[bytes, list]:
    """Renumber talkgroups: the selected objects, in the order given, move to
    consecutive object indexes from `first`. The bytes are copied unchanged, the old slot is zeroed and its
    table entry freed. Every target slot must be free (what should happen to an occupied one was not observed)."""
    _need(image)
    picked = _talkgroup_selection(image, indices)
    if isinstance(first, bool) or not isinstance(first, int) or first < 0 or first + len(picked) > OBJECT_COUNT:
        raise ObjectError(f"The first object ID must leave room for {len(picked)} objects within 0..{OBJECT_COUNT - 1}.")
    targets = list(range(first, first + len(picked)))
    free = set(free_indices(image))
    busy = [t for t in targets if t not in free]
    if busy:
        raise ObjectError(f"Object {busy[0]} is not free, so the talkgroups cannot be renumbered onto it.")
    out = bytearray(image)
    for src, dst in zip(picked, targets):
        set_table_entry(out, dst, ENTRY_TALKGROUP)
        out[_offset(dst):_offset(dst) + OBJECT_SIZE] = image[_offset(src):_offset(src) + OBJECT_SIZE]
    for src in picked:
        clear_object(out, src)
    return bytes(out), targets


def paste_talkgroups(image, records, system_index: int) -> Tuple[bytes, list]:
    """Writes previously copied talkgroup records into the lowest free slots of `system_index`, in order, with
    every byte kept except the system link (+0x1A). The records may come from another image or from objects
    that were since deleted (cut). The stored bytes are kept."""
    _need(image)
    recs = [bytes(r) for r in records]
    if not recs:
        raise ObjectError("There is nothing to paste.")
    for r in recs:
        if len(r) != OBJECT_SIZE or r[0] != 0x01:
            raise ObjectError("That is not a talkgroup record.")
    system_chain(image, system_index)
    free = free_indices(image)
    if len(free) < len(recs):
        raise ObjectError(f"Pasting {len(recs)} talkgroups needs {len(recs)} free slots; {len(free)} are free.")
    out = bytearray(image)
    made = free[:len(recs)]
    for r, dst in zip(recs, made):
        set_table_entry(out, dst, ENTRY_TALKGROUP)
        out[_offset(dst):_offset(dst) + OBJECT_SIZE] = r
        out[_offset(dst) + 0x1A:_offset(dst) + 0x1C] = system_index.to_bytes(2, "little")
    return bytes(out), made


# ------------------------------------------------------------------ systems

def default_system_stream() -> bytes:
    """A new system, as observed (Motorola 800/900): 320 bytes, Super Track and AGC on, ROAM 95/75."""
    r = bytearray(CHAIN_MOTOROLA * OBJECT_SIZE)
    r[0] = 0x02
    r[2:18] = b" " * 16
    r[0x74], r[0x75], r[0x76] = 0xC0, 0x5F, 0x4B
    return bytes(r)


def _top_free(image, n: int):
    """The `n` highest free indices, head first (descending)."""
    free = free_indices(image)
    if len(free) < n:
        raise ObjectError(f"A new system needs {n} free object slots; {len(free)} are free.")
    return list(reversed(free[-n:]))


def _is_short_system(system_type: int) -> bool:
    """EDACS (4, 5) and LTR (6) systems are four objects long; Motorola and P25 are ten."""
    return 4 <= system_type <= 6


def _default_short_stream(system_type: int) -> bytes:
    """A new EDACS/LTR system: the first four objects of the default stream, ROAM thresholds zero."""
    r = bytearray(default_system_stream()[:CHAIN_EDACS * OBJECT_SIZE])
    r[1] = system_type
    r[0x75] = r[0x76] = 0
    return bytes(r)


def default_trunk_system() -> TrunkSystem:
    img = bytearray(IMAGE_SIZE)
    img[TABLE_OFFSET:POOL_OFFSET] = bytes([0xFF]) * (POOL_OFFSET - TABLE_OFFSET)
    chain = [OBJECT_COUNT - 1 - k for k in range(CHAIN_MOTOROLA)]
    write_system(img, chain, default_system_stream())
    return decode_trunk_system(bytes(img), chain[0])


def add_trunk_system(image, sys: TrunkSystem = None) -> Tuple[bytes, int]:
    _need(image)
    sys = sys if sys is not None else default_trunk_system()
    # The chain is allocated for the chosen type: four objects for EDACS/LTR
    # (confirmed byte for byte for EDACS Standard), ten otherwise, always from the top of the pool.
    short = _is_short_system(sys.system_type)
    chain = _top_free(image, CHAIN_EDACS if short else CHAIN_MOTOROLA)
    out = bytearray(image)
    write_system(out, chain, _default_short_stream(sys.system_type) if short else default_system_stream())
    if short:
        sys = dataclasses.replace(sys, roam_high=0, roam_low=0, fleet_preset=None, fleet_custom=None,
                                 custom_tables=None)
    return encode_trunk_system(sys, bytes(out), chain[0]), chain[0]


def duplicate_trunk_system(image, head: int) -> Tuple[bytes, int]:
    """Copies the system's own bytes into a new chain. Talkgroups are not copied (as observed)."""
    _need(image)
    src = system_chain(image, head)
    chain = _top_free(image, len(src))
    stream = b"".join(bytes(image[_offset(i):_offset(i) + OBJECT_SIZE]) for i in src)
    out = bytearray(image)
    write_system(out, chain, stream)
    return bytes(out), chain[0]


# ----------------------------------------------------------- between images

@dataclasses.dataclass(frozen=True)
class Transferred:
    image: bytes
    channels: list      # new object numbers of the channels, in the order given
    systems: list       # (source head, new head, new numbers of its talkgroups) per system
    talkgroups: list    # new numbers of the talkgroups put into an existing system, in the order given
    searches: list      # new head numbers of the searches and sweepers, in the order given
    sweepers: list


def _owned(source, head: int) -> list:
    return [t for t in list_talkgroups(source) if decode_talkgroup(source, t).system_index == head]


def transfer_slots(source, channels=(), systems=(), talkgroups=(), searches=(), sweepers=()) -> int:
    """How many free object slots `transfer_objects` needs."""
    _need(source)
    return (len(channels) + sum(len(system_chain(source, h)) + len(_owned(source, h)) for h in systems)
            + sum(len(indices) for indices, _ in talkgroups) + SEARCH_CHAIN * (len(searches) + len(sweepers)))


def transfer_objects(dest, source, channels=(), systems=(), talkgroups=(), searches=(), sweepers=()) -> Transferred:
    """Copy objects from another image into `dest`: `channels` by number, `systems` by head number (each
    with all its talkgroups), `talkgroups` as (numbers, system of `dest` to put them in) pairs, and
    `searches` and `sweepers` by head number.

    Records are copied byte for byte (what is not understood comes along), with hit counts reset as for a
    duplicate; a copied system is allocated at the top of the pool like a new one and keeps its own bytes,
    and its talkgroups follow it. Nothing is made unless everything fits. Neither input is modified."""
    _need(dest)
    _need(source)
    for n in channels:
        _entry_is(source, n, ENTRY_CONVENTIONAL, "conventional channel")

    def records(indices) -> list:
        for i in indices:
            _entry_is(source, i, ENTRY_TALKGROUP, "trunking talkgroup")
        out = []
        for i in indices:
            record = bytearray(source[_offset(i):_offset(i) + OBJECT_SIZE])
            record[_HIT_COUNT:_HIT_COUNT + 2] = bytes(2)
            out.append(bytes(record))
        return out

    loose = [(records(indices), into) for indices, into in talkgroups]
    for _, into in loose:
        system_chain(dest, into)    # raises unless it is a real system head
    for head in searches:
        search_chain(source, head, KIND_SEARCH)     # raises unless it is a head
    for head in sweepers:
        search_chain(source, head, KIND_SWEEPER)
    needed = transfer_slots(source, channels, systems, talkgroups, searches, sweepers)
    free = len(free_indices(dest))
    if free < needed:
        raise ObjectError(f"This needs {needed} free object slots and the destination has {free}.")

    out = bytearray(dest)
    made_channels = []
    for n in channels:
        index = _lowest_free(out)
        set_table_entry(out, index, ENTRY_CONVENTIONAL)
        out[_offset(index):_offset(index) + OBJECT_SIZE] = source[_offset(n):_offset(n) + OBJECT_SIZE]
        _clear_hits(out, index)
        made_channels.append(index)

    made_systems = []
    for head in systems:
        chain_from = system_chain(source, head)
        chain = _top_free(out, len(chain_from))
        write_system(out, chain, b"".join(bytes(source[_offset(i):_offset(i) + OBJECT_SIZE]) for i in chain_from))
        own = _owned(source, head)
        made = []
        if own:
            image, made = paste_talkgroups(bytes(out), records(own), chain[0])
            out = bytearray(image)
        made_systems.append((head, chain[0], made))

    made_talkgroups = []
    for recs, into in loose:
        image, made = paste_talkgroups(bytes(out), recs, into)
        out = bytearray(image)
        made_talkgroups += made
    def chains(heads, kind: int) -> list:
        made = []
        for head in heads:
            chain = _lowest_pair(out)
            write_search_chain(out, kind, chain, read_search_stream(source, search_chain(source, head, kind)))
            _clear_hits(out, chain[0])
            made.append(chain[0])
        return made

    made_searches = chains(searches, KIND_SEARCH)
    made_sweepers = chains(sweepers, KIND_SWEEPER)
    return Transferred(bytes(out), made_channels, made_systems, made_talkgroups, made_searches, made_sweepers)


def delete_trunk_system(image, head: int) -> bytes:
    """Deletes the system and every talkgroup that belongs to it."""
    _need(image)
    chain = system_chain(image, head)
    out = bytearray(image)
    for t in list_talkgroups(image):
        if decode_talkgroup(image, t).system_index == head:
            clear_object(out, t)
    for idx in chain:
        clear_object(out, idx)
    return bytes(out)


# ------------------------------------------------------- search and sweepers

def _lowest_pair(image):
    """A search or sweeper takes the two lowest free indices: the head first, then its continuation."""
    free = free_indices(image)
    if len(free) < SEARCH_CHAIN:
        raise ObjectError(f"A new search object needs {SEARCH_CHAIN} free object slots; {len(free)} are free.")
    return free[:SEARCH_CHAIN]


def add_search_object(image, obj) -> Tuple[bytes, int]:
    _need(image)
    chain = _lowest_pair(image)
    out = bytearray(image)
    stream = default_limit_search_stream() if obj.type == "limit" else default_service_search_stream()
    write_search_chain(out, KIND_SEARCH, chain, stream)
    return encode_search_object(obj, bytes(out), chain[0]), chain[0]


def add_sweeper(image, sw: Sweeper) -> Tuple[bytes, int]:
    _need(image)
    chain = _lowest_pair(image)
    out = bytearray(image)
    write_search_chain(out, KIND_SWEEPER, chain, default_sweeper_stream())
    return encode_sweeper(sw, bytes(out), chain[0]), chain[0]


def _duplicate_chain(image, head: int, kind: int) -> Tuple[bytes, int]:
    _need(image)
    src = search_chain(image, head, kind)
    chain = _lowest_pair(image)
    out = bytearray(image)
    write_search_chain(out, kind, chain, read_search_stream(image, src))
    _clear_hits(out, chain[0])
    return bytes(out), chain[0]


def duplicate_search_object(image, head: int) -> Tuple[bytes, int]:
    """A copy (hit count 0) in the two lowest free slots; there is no observed behavior to compare with."""
    return _duplicate_chain(image, head, KIND_SEARCH)


def duplicate_sweeper(image, head: int) -> Tuple[bytes, int]:
    return _duplicate_chain(image, head, KIND_SWEEPER)


def _delete_chain(image, head: int, kind: int) -> bytes:
    _need(image)
    chain = search_chain(image, head, kind)
    out = bytearray(image)
    for idx in chain:
        clear_object(out, idx)
    return bytes(out)


def delete_search_object(image, head: int) -> bytes:
    return _delete_chain(image, head, KIND_SEARCH)


def delete_sweeper(image, head: int) -> bytes:
    return _delete_chain(image, head, KIND_SWEEPER)
