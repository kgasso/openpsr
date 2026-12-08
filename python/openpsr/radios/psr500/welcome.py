# SPDX-License-Identifier: GPL-3.0-or-later
"""Welcome text alignment. The scanner stores only the 16-character lines, padded
with spaces, so left, center and right are only a matter of padding
(docs/radios/psr500/memory-map.md, 0x000A). The web app pads the same way
(vectors: welcome.json).

Centering puts the spare space on the right when it is odd, which is what the
factory text shows.
"""
from __future__ import annotations

from typing import Iterable, List

ALIGNS = ("left", "center", "right")
WIDTH = 16


def align_line(line: str, align: str) -> str:
    """A line padded for `align`. Trailing spaces are not kept: the codec pads the rest."""
    text = line.strip()
    if not text:
        return ""
    spare = max(0, WIDTH - len(text))
    lead = 0 if align == "left" else spare // 2 if align == "center" else spare
    return " " * lead + text


def align_all(lines: Iterable[str], align: str) -> List[str]:
    if align not in ALIGNS:
        raise ValueError(f"unknown alignment {align!r} (one of {', '.join(ALIGNS)})")
    return [align_line(line, align) for line in lines]
