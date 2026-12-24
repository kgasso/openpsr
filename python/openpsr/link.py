# SPDX-License-Identifier: GPL-3.0-or-later
"""The serial link shared by every radio type.

`pyserial` is imported lazily so framing and codec code can be used and tested
without it.
"""
from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable, Optional

Progress = Callable[[int, int], None]


class TransportError(RuntimeError):
    """Raised when the scanner does not behave as the protocol expects."""


class WriteInterruptedError(TransportError):
    """The link failed after a write had begun, so the scanner may hold only part of what was sent."""


@dataclass(frozen=True)
class SerialSettings:
    baudrate: int
    bytesize: int = 8
    parity: str = "N"
    stopbits: int = 1
    dtr: bool = True
    rts: bool = True


def open_port(port: str, settings: SerialSettings, baud: Optional[int] = None):
    """Open `port` with a radio type's serial settings (`baud` overrides the speed)."""
    import serial

    s = serial.Serial(port, baud or settings.baudrate, bytesize=settings.bytesize,
                      parity=settings.parity, stopbits=settings.stopbits,
                      timeout=0.05, xonxoff=False, rtscts=False, dsrdtr=False)
    s.dtr = settings.dtr
    s.rts = settings.rts
    time.sleep(0.2)
    s.reset_input_buffer()
    return s
