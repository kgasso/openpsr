# SPDX-License-Identifier: GPL-3.0-or-later
"""The search/sweeper lockout frequency list (docs/radios/psr500/memory-map.md, 0x029B-0x0588).

Same contract as core/src/radios/psr500/lockouts.ts: a packed, ascending list of 3-byte little-endian entries in
625 Hz units; unused space is zero and a zero entry ends the list. The region is inside the
checksummed General Configuration area, so every change refreshes the checksum.
"""
from __future__ import annotations

from typing import List

from .general import refresh_checksum

FREQ_STEP_HZ = 625
LOCKOUT_OFFSET = 0x029B
LOCKOUT_END = 0x0589      # exclusive
LOCKOUT_CAPACITY = (LOCKOUT_END - LOCKOUT_OFFSET) // 3   # 250


class LockoutError(ValueError):
    pass


def _need(image) -> None:
    if len(image) < LOCKOUT_END:
        raise LockoutError(f"need at least {LOCKOUT_END} bytes, got {len(image)}")


def decode_lockouts(image) -> List[int]:
    """The locked-out frequencies in Hz, in stored order (kept ascending)."""
    _need(image)
    out = []
    for o in range(LOCKOUT_OFFSET, LOCKOUT_END - 2, 3):
        steps = int.from_bytes(image[o:o + 3], "little")
        if steps == 0:
            break
        out.append(steps * FREQ_STEP_HZ)
    return out


def encode_lockouts(hz, base) -> bytes:
    """`base` with the lockout list replaced by `hz` (sorted ascending, the observed order)."""
    _need(base)
    hz = list(hz)
    now = sorted(hz)
    if hz == decode_lockouts(base):
        return bytes(base)
    if len(now) > LOCKOUT_CAPACITY:
        raise LockoutError(f"the lockout list holds at most {LOCKOUT_CAPACITY} frequencies, got {len(now)}")
    for i, f in enumerate(now):
        if isinstance(f, bool) or not isinstance(f, int) or f <= 0 or f % FREQ_STEP_HZ:
            raise LockoutError(f"lockout frequency {f!r} Hz must be a positive multiple of {FREQ_STEP_HZ} Hz")
        if f // FREQ_STEP_HZ >= 1 << 24:
            raise LockoutError(f"lockout frequency {f} Hz is out of range")
        if i and f == now[i - 1]:
            raise LockoutError(f"lockout frequency {f} Hz is listed twice")
    out = bytearray(base)
    out[LOCKOUT_OFFSET:LOCKOUT_END] = bytes(LOCKOUT_END - LOCKOUT_OFFSET)
    for i, f in enumerate(now):
        o = LOCKOUT_OFFSET + 3 * i
        out[o:o + 3] = (f // FREQ_STEP_HZ).to_bytes(3, "little")
    refresh_checksum(out, base)
    return bytes(out)
