# SPDX-License-Identifier: GPL-3.0-or-later
"""Remote control: pressing keys, and what the status and screen replies mean.

Mirrors core/src/radios/psr500/remote.ts (docs/radios/psr500/protocol.md, "Remote
control"). A key press acts like the scanner's own key. Some keys change its
programming, and nothing here backs that up. The scanner does not answer a key
press, so the screen is the only way to see what it did.
"""
from __future__ import annotations

import time
from typing import Optional, Tuple

from ...link import TransportError
from .transport import frame, get_lcd

CODE_KEY = b"K"

# Send Key codes from GRE's published table, under the names on the desktop front panel.
KEY_CODES = {
    "SCAN": 15, "DIM": 32, "FUNC": 1, "MAN": 3, "PRI": 11, "WX": 17, "PROG": 12, "SRCH": 10, "TUNE": 16,
    "PAUSE": 6, "L/OUT": 5, "ATT": 26, "FAV": 4, "CLR": 36, "F1": 31, "F2": 25, "F3": 19,
    "UP": 7, "DOWN": 9, "LEFT": 14, "RIGHT": 2, "SEL": 8,
    "0": 30, "1": 33, "2": 27, "3": 21, "4": 34, "5": 28, "6": 22, "7": 35, "8": 29, "9": 23,
    ".": 24, "ENT": 18,
}

# Other spellings: the handheld's labels and the ones in the published table.
SPELLINGS = {"LIGHT": "DIM", "PGM": "PROG", "PSE": "PAUSE", "CL": "CLR", "LOUT": "L/OUT",
             "DOT": ".", "SEARCH": "SRCH"}

# Values of the status mode byte, in order from 0, as seen on a PRO-652.
MODE_NAMES = ("tune", "scan", "manual", "program", "search", "wx")


def key_name(typed: str) -> str:
    """The key a name means, in any case. Raises ValueError for anything that is not one key."""
    s = typed.strip().upper()
    if s in KEY_CODES:
        return s
    if s in SPELLINGS:
        return SPELLINGS[s]
    raise ValueError(f'unknown key "{typed}"')


def key_frame(typed: str) -> bytes:
    return frame(CODE_KEY, bytes([KEY_CODES[key_name(typed)]]))


def send_key(s, typed: str) -> None:
    """Press one key. There is no reply, so success only means the bytes were sent."""
    pkt = key_frame(typed)
    s.write(pkt)
    s.flush()


def send_func_key(s, typed: str, timeout: float = 1.0, settle: float = 0.2) -> None:
    """Press FUNC, then a key: the function printed above that key.

    The key is only pressed once the screen shows the F icon, so a missed FUNC
    never turns into the key's ordinary action, and then after a short pause
    (`settle` seconds), as between any two keys. (On a PRO-652, FUNC then WX
    sent as soon as F showed left F lit and WX did nothing, while a second press
    with F already lit worked; the pause is the attempted fix.) If F is already
    lit, FUNC is not pressed again (that would cancel it).
    """
    name = key_name(typed)
    if name == "FUNC":
        raise ValueError("FUNC cannot follow FUNC")

    def func_lit() -> Optional[bool]:
        lcd = get_lcd(s)
        return None if lcd is None else describe_icons(lcd[1])["f"]

    lit = func_lit()
    if lit is None:
        raise TransportError(f"the scanner did not answer; {name} was not sent")
    if not lit:
        send_key(s, "FUNC")
        end = time.time() + timeout
        while not func_lit():
            if time.time() >= end:
                raise TransportError(f"the F icon did not light; {name} was not sent")
            time.sleep(0.03)
        time.sleep(settle)
    send_key(s, name)


def led_color(red: int, green: int, blue: int) -> list:
    """The LED color a status reply stands for, 0-255 per component.

    The reply gives red and green as the color preset stores them, but only the top
    four bits of blue (0-15), which are spread over the full range here. A blue above
    15 is left alone.
    """
    return [red, green, blue * 17 if blue <= 15 else blue]


def describe_status(status: dict) -> dict:
    """What a parsed status means. `led` is the color showing, all zero while dark.
    Battery, signal and ZeroMatic units are unknown, as is rx_mode."""
    sq, mode = status["sq"], status["mode"]
    names = ("rf_squelch", "unmuted", "imbe", "hd2", "tone", "desktop", "dimmed")
    out = {name: bool(sq >> n & 1) for n, name in enumerate(names)}
    out.update(
        mode=MODE_NAMES[mode] if mode < len(MODE_NAMES) else None,
        external_power=bool(status["battH"] & 0x80),
        battery=(status["battH"] & 0x7F) << 8 | status["battL"],
        rssi=status["rssiH"] << 8 | status["rssiL"],
        zeromatic=status["zmH"] << 8 | status["zmL"],
        led=led_color(status["ledR"], status["ledG"], status["ledB"]),
        frequency_hz=status["freq_raw"],
        rx_mode=status["rxMode"],
    )
    return out


def describe_icons(icons: Tuple[int, int]) -> dict:
    """The two icon bytes that follow the screen text."""
    first, second = icons
    out = {"signal_bars": first & 0x07, "s": bool(first & 0x08), "battery": bool(first & 0x10),
           "battery_blinking": bool(first & 0x20)}
    for n, name in enumerate(("f", "g", "a", "t", "up", "down", "backlight")):
        out[name] = bool(second >> n & 1)
    return out


def light_state(status: dict, icons: dict) -> str:
    """"off", "dim" or "bright", from describe_status and describe_icons."""
    if not icons["backlight"]:
        return "off"
    return "dim" if status["desktop"] and status["dimmed"] else "bright"
