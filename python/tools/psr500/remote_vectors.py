# SPDX-License-Identifier: GPL-3.0-or-later
"""Known answers for remote control: key presses and the status and screen replies.

Written out by hand from docs/radios/psr500/protocol.md ("Remote control"); nothing
here asks the codec for its answer. Frequencies and screen text are made up.
"""

# name on the desktop front panel, code (GRE's published Send Key table)
KEYS = [
    ("SCAN", 15), ("DIM", 32), ("FUNC", 1), ("MAN", 3), ("PRI", 11), ("WX", 17),
    ("PROG", 12), ("SRCH", 10), ("TUNE", 16), ("PAUSE", 6), ("L/OUT", 5), ("ATT", 26),
    ("FAV", 4), ("CLR", 36), ("F1", 31), ("F2", 25), ("F3", 19),
    ("UP", 7), ("DOWN", 9), ("LEFT", 14), ("RIGHT", 2), ("SEL", 8),
    ("0", 30), ("1", 33), ("2", 27), ("3", 21), ("4", 34), ("5", 28), ("6", 22),
    ("7", 35), ("8", 29), ("9", 23), (".", 24), ("ENT", 18),
]

# what may be typed, and the key it means
SPELLINGS = [
    ("scan", "SCAN"), (" Wx ", "WX"), ("light", "DIM"), ("pgm", "PROG"), ("pse", "PAUSE"),
    ("cl", "CLR"), ("lout", "L/OUT"), ("l/out", "L/OUT"), ("dot", "."), ("search", "SRCH"),
]
NOT_KEYS = ["", "VOLUME", "SQ", "10", "FUNC+WX", "F4"]


def _frame(code):
    return bytes([0x02, 0x4B, code, 0x03, (0x4B + code + 0x03) & 0xFF]).hex()


def _status(mode, sq, batt_l, batt_h, rssi, zm, led, freq_hz, rx):
    return bytes([mode, sq, batt_l, batt_h]) + rssi.to_bytes(2, "little") + zm.to_bytes(2, "little") \
        + bytes(led) + freq_hz.to_bytes(4, "little") + bytes([rx])


# LED bytes in a status reply, and the color they stand for (blue arrives as 0-15).
# All but the last two were seen on a PRO-652 with those color presets.
LEDS = [
    ("dark", (0, 0, 0), (0, 0, 0)),
    ("blue preset", (0, 0, 15), (0, 0, 255)),
    ("magenta preset", (255, 0, 15), (255, 0, 255)),
    ("white preset", (255, 255, 15), (255, 255, 255)),
    ("a custom turquoise", (40, 220, 12), (40, 220, 204)),
    ("a custom orange", (200, 100, 3), (200, 100, 51)),
    ("small numbers", (1, 2, 3), (1, 2, 51)),
    ("a blue past the short scale", (0, 0, 200), (0, 0, 200)),
]


def _decoded(mode, flags, battery, rssi, zm, led, freq_hz, rx):
    names = ("rfSquelch", "unmuted", "imbe", "hd2", "tone", "desktop", "dimmed", "externalPower")
    shown = next(color for _, reported, color in LEDS if reported == led)
    out = dict(mode=mode, battery=battery, rssi=rssi, zeromatic=zm, led=list(shown),
               frequencyHz=freq_hz, rxMode=rx)
    out.update({n: n in flags for n in names})
    return out


def _case(name, raw, decoded):
    return dict(name=name, dataHex=raw.hex(), expected=decoded)


def _statuses():
    dark, blue, f = (0, 0, 0), (0, 0, 15), 146_520_000
    return [
        _case("scanning, nothing heard, desktop on external power",
              _status(1, 0x20, 0x8C, 0x83, 195, 369, dark, f, 1),
              _decoded("scan", {"desktop", "externalPower"}, 0x38C, 195, 369, dark, f, 1)),
        _case("FM signal with a tone",
              _status(1, 0x33, 0x8C, 0x83, 370, 316, blue, f, 1),
              _decoded("scan", {"rfSquelch", "unmuted", "tone", "desktop", "externalPower"},
                       0x38C, 370, 316, blue, f, 1)),
        _case("digital signal, manual mode",
              _status(2, 0x37, 0x8D, 0x83, 439, 314, blue, 851_012_500, 1),
              _decoded("manual", {"rfSquelch", "unmuted", "imbe", "tone", "desktop", "externalPower"},
                       0x38D, 439, 314, blue, 851_012_500, 1)),
        _case("backlight dimmed",
              _status(2, 0x60, 0x8D, 0x83, 150, 300, dark, f, 1),
              _decoded("manual", {"desktop", "dimmed", "externalPower"}, 0x38D, 150, 300, dark, f, 1)),
        _case("weather",
              _status(5, 0x23, 0x8F, 0x83, 300, 320, dark, 162_400_000, 1),
              _decoded("wx", {"rfSquelch", "unmuted", "desktop", "externalPower"},
                       0x38F, 300, 320, dark, 162_400_000, 1)),
        _case("tune, handheld on batteries",
              _status(0, 0x08, 0x20, 0x02, 0, 0, dark, f, 0),
              _decoded("tune", {"hd2"}, 0x220, 0, 0, dark, f, 0)),
        _case("program", _status(3, 0x20, 0, 0x80, 1, 2, (1, 2, 3), 0, 0),
              _decoded("program", {"desktop", "externalPower"}, 0, 1, 2, (1, 2, 3), 0, 0)),
        _case("search", _status(4, 0x20, 0xFF, 0x7F, 0xFFFF, 0x1234, dark, 4_000_000_000, 7),
              _decoded("search", {"desktop"}, 0x7FFF, 0xFFFF, 0x1234, dark, 4_000_000_000, 7)),
        _case("a mode not seen yet", _status(9, 0, 0, 0, 0, 0, dark, 0, 0),
              _decoded(None, set(), 0, 0, 0, dark, 0, 0)),
    ]


def _icons():
    names = ("s", "battery", "batteryBlinking", "f", "g", "a", "t", "up", "down", "backlight")

    def case(name, first, second, bars, on):
        expected = dict(signalBars=bars)
        expected.update({n: n in on for n in names})
        return dict(name=name, first=first, second=second, expected=expected)

    return [
        case("nothing lit", 0x00, 0x00, 0, set()),
        case("full signal", 0x0D, 0x46, 5, {"s", "g", "a", "backlight"}),
        case("FUNC", 0x01, 0x47, 1, {"f", "g", "a", "backlight"}),
        case("up arrow", 0x00, 0x56, 0, {"g", "a", "up", "backlight"}),
        case("down arrow, light off", 0x00, 0x20, 0, {"down"}),
        case("battery blinking and T", 0x33, 0x08, 3, {"battery", "batteryBlinking", "t"}),
    ]


def _lights():
    return [
        dict(name="bright", sq=0x20, second=0x46, expected="bright"),
        dict(name="dim", sq=0x60, second=0x46, expected="dim"),
        dict(name="off", sq=0x20, second=0x06, expected="off"),
        dict(name="handheld on", sq=0x00, second=0x40, expected="bright"),
        dict(name="dim flag means nothing on a handheld", sq=0x40, second=0x40, expected="bright"),
    ]


def _screens():
    rows = [b"\xf6\xf6  Scanning  \xf7\xf7", b"1" + b"\xcd" * 9 + b"  pri ",
            b"\xcd" * 10 + b" " * 6, b"EXAMPLE \x00\x7f\xff    "]
    text = ">>  Scanning  <<" + "1.........  pri " + "..........      " + "EXAMPLE ???    "
    text = text.ljust(64)
    data = b"".join(r.ljust(16) for r in rows)
    assert len(data) == 64 and len(text) == 64
    return [dict(name="scanning with the scanner's own marks", dataHex=(data + b"\x01\x46").hex(),
                 text=text, icons=[0x01, 0x46])]


def remote():
    return dict(
        keys=[dict(name=n, code=c, frameHex=_frame(c)) for n, c in KEYS],
        spellings=[dict(typed=t, name=n) for t, n in SPELLINGS],
        notKeys=NOT_KEYS,
        status=_statuses(),
        leds=[dict(name=n, reported=list(r), color=list(c)) for n, r, c in LEDS],
        icons=_icons(),
        lights=_lights(),
        screens=_screens(),
    )
