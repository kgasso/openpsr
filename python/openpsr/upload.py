# SPDX-License-Identifier: GPL-3.0-or-later
"""The supported way to write an image to a radio: refuse unknown or broken
images, take a fresh backup and hand it to the caller to keep (unless the caller
explicitly opts out with `skip_backup`), write, then read the scanner back and
compare (unless the caller opts out with `verify=False`). The upload protocol has
no acknowledgements, so the read-back is the only proof that the scanner kept
what it was sent; without it the result is "unverified".

The TypeScript library's `safeUpload` behaves the same way.
"""
from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable, Optional

from .link import TransportError
from .radios.base import RadioDefinition

SETTLE_S = 1.0  # pause between the backup read (or the question) and the write


class UploadRefused(ValueError):
    """Nothing was sent: the image may not be written, or no backup handling was chosen."""


@dataclass(frozen=True)
class UploadResult:
    # "unchanged": already matches, nothing written    "cancelled": declined, nothing written
    # "verified": written and read back identical      "mismatch": written, read-back differs
    # "unverified": written, but not read back
    status: str
    changed_bytes: Optional[int]  # None when the backup was skipped, so the old memory was never read
    message: str
    mismatch_bytes: Optional[int] = None


def _count_diff(a: bytes, b: bytes) -> int:
    return sum(x != y for x, y in zip(a, b)) + abs(len(a) - len(b))


def safe_upload(radio: RadioDefinition, s, image: bytes, *,
                on_backup: Optional[Callable[[bytes], None]] = None,
                skip_backup: bool = False,
                confirm: Optional[Callable[[Optional[int]], bool]] = None,
                verify: bool = True,
                gap: Optional[float] = None,
                on_phase: Optional[Callable[[str], None]] = None,
                progress: Optional[Callable[[int, int], None]] = None) -> UploadResult:
    """Write `image` to the scanner on the open port `s`.

    `on_backup` receives the scanner's current memory before anything is written
    and must keep it somewhere durable; if it raises, nothing is written. It is
    required unless `skip_backup` is true, which has to be the user's explicit
    choice. `confirm(changed_bytes)` may return False to cancel. A TransportError
    from the backup read or the write is passed on.
    """
    image = bytes(image)
    problems = radio.write_blockers(image)
    if problems:
        raise UploadRefused("refusing to upload: " + "; ".join(problems))
    if not skip_backup and on_backup is None:
        raise UploadRefused("refusing to upload: no backup handler was given "
                            "(pass skip_backup=True to write without a backup)")
    phase = on_phase or (lambda name: None)

    changed = None
    if not skip_backup:
        phase("backup")
        before = radio.read_image(s)
        on_backup(before)
        changed = _count_diff(before, image)
        if changed == 0:
            return UploadResult("unchanged", changed, "Scanner already matches this image; nothing to do.")
    if confirm is not None and not confirm(changed):
        return UploadResult("cancelled", changed, "Cancelled; nothing was written.")
    time.sleep(SETTLE_S)

    phase("write")
    radio.write_image(s, image, gap=radio.upload_gap_s if gap is None else gap, progress=progress)

    if not verify:
        return UploadResult("unverified", changed, "Written, but not read back (verification was turned off), "
                                                   "so nothing confirms the scanner kept it.")
    phase("verify")
    if not radio.wait_for_scanner(s):
        return UploadResult("unverified", changed, "Written, but the scanner is not answering yet. "
                                                   "Download again later and compare.")
    try:
        after = radio.read_image(s)
    except TransportError as e:
        return UploadResult("unverified", changed, f"Written, but the read-back failed ({e}). "
                                                   "Download and compare by hand.")
    differ = _count_diff(after, image)
    if differ == 0:
        return UploadResult("verified", changed, "Verify OK: scanner memory matches the file.")
    return UploadResult("mismatch", changed, f"MISMATCH: {differ} bytes differ after writing. "
                                             "Restore from the backup.", differ)
