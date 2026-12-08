# SPDX-License-Identifier: GPL-3.0-or-later
"""Values as text, the way the web app shows them."""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal


def fixed(value: float, digits: int) -> str:
    """`value` with that many decimals, ties rounded up as a browser does (Python's own
    formatting rounds them to even, so 151.03125 would come out differently)."""
    return str(Decimal(value).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def format_mhz(hz: int) -> str:
    """146.520, 851.0125: at least three decimals, trailing zeros beyond that dropped."""
    whole, _, frac = fixed(hz / 1e6, 5).partition(".")
    return f"{whole}.{frac.rstrip('0').ljust(3, '0')}"


def talkgroup_id_text(system_type: int, talkgroup_id: int, wildcard: bool = False) -> str:
    """How a talkgroup ID is shown for each system family. EDACS adds Agency-Fleet-Subfleet,
    LTR adds Area-Home-User."""
    if wildcard:
        return "Wildcard"
    n = talkgroup_id
    if system_type in (4, 5):
        return f"{n}  ({(n >> 7) & 0xF:02d}-{(n >> 3) & 0xF:02d}{n & 7})"
    if system_type == 6:
        return f"{n}  ({(n >> 13) & 7}-{(n >> 8) & 0x1F:02d}-{n & 0xFF:03d})"
    return str(n)
