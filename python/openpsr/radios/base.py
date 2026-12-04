# SPDX-License-Identifier: GPL-3.0-or-later
"""What the command line needs to know about a kind of scanner.

A radio type is one memory layout and transfer protocol (a package under
`openpsr.radios`), shared by one or more scanner models that the software does
not tell apart. Codecs are not part of this interface: there is only one radio
type so far, and callers import its codecs directly.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, List, Tuple

from ..link import SerialSettings


@dataclass(frozen=True)
class RadioDefinition:
    id: str
    name: str
    image_size: int
    serial: SerialSettings
    upload_gap_s: float              # default pause per block when writing
    validated_on: str                # the one model reading and writing have been checked on
    validate: Callable[[bytes], List[str]]   # reasons data is not an image of this type
    write_blockers: Callable[[bytes], List[str]]  # reasons data must not be written (includes validate's)
    get_status: Callable
    get_lcd: Callable
    send_key: Callable              # press a key: no reply
    send_func_key: Callable         # FUNC, then a key, once the F icon shows
    read_image: Callable
    write_image: Callable            # the bare write: no backup, no read-back
    wait_for_scanner: Callable
