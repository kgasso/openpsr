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


def _join_words(parts: List[str]) -> str:
    if len(parts) < 3:
        return " and ".join(parts)
    return ", ".join(parts[:-1]) + " and " + parts[-1]


def _join_brands(parts: List[str]) -> str:
    """A brand with two models already holds an "and", so the next brand gets a comma before its own:
    "GRE PSR-500 and PSR-600, and RadioShack PRO-106 and PRO-651"."""
    if len(parts) == 2 and " and " in parts[0]:
        return f"{parts[0]}, and {parts[1]}"
    return _join_words(parts)


def describe_models(models: Tuple[str, ...]) -> str:
    """Name the models for a sentence, one brand at a time: ("RadioShack PRO-651",
    "RadioShack PRO-652") becomes "RadioShack PRO-651 and PRO-652"."""
    brands: List[Tuple[str, List[str]]] = []
    for model in models:
        brand, _, name = model.partition(" ")
        if not name:
            brand, name = "", model
        for b, names in brands:
            if b == brand:
                names.append(name)
                break
        else:
            brands.append((brand, [name]))
    return _join_brands([(f"{b} " if b else "") + _join_words(names) for b, names in brands])


def validated_notice(models: Tuple[str, ...]) -> str:
    """"RadioShack PRO-651 and PRO-652 have been validated" ("has" for one model)."""
    return f"{describe_models(models)} {'has' if len(models) == 1 else 'have'} been validated"


@dataclass(frozen=True)
class RadioDefinition:
    id: str
    name: str
    image_size: int
    serial: SerialSettings
    upload_gap_s: float              # default pause per block when writing
    validated_on: Tuple[str, ...]    # the models (brand and model) reading and writing have been checked on
    validate: Callable[[bytes], List[str]]   # reasons data is not an image of this type
    write_blockers: Callable[[bytes], List[str]]  # reasons data must not be written (includes validate's)
    get_status: Callable
    get_lcd: Callable
    send_key: Callable              # press a key: no reply
    send_func_key: Callable         # FUNC, then a key, once the F icon shows
    read_image: Callable
    write_image: Callable            # the bare write: no backup, no read-back
    wait_for_scanner: Callable
