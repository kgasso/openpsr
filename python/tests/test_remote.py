# SPDX-License-Identifier: GPL-3.0-or-later
import json
from pathlib import Path

import pytest

from openpsr import cli
from openpsr.link import TransportError
from openpsr.radios.psr500 import remote as r
from openpsr.radios.psr500 import transport as t

V = json.loads((Path(__file__).resolve().parents[2] / "spec" / "vectors" / "psr500" / "remote.json")
               .read_text(encoding="utf-8"))


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


def snaked(d):
    return {snake(k): v for k, v in d.items()}


def test_knows_exactly_the_listed_keys():
    assert sorted(r.KEY_CODES) == sorted(k["name"] for k in V["keys"])


@pytest.mark.parametrize("v", V["keys"], ids=lambda v: v["name"])
def test_keys(v):
    assert r.KEY_CODES[r.key_name(v["name"])] == v["code"]
    assert r.key_frame(v["name"]).hex() == v["frameHex"]


@pytest.mark.parametrize("v", V["spellings"], ids=lambda v: v["typed"])
def test_spellings(v):
    assert r.key_name(v["typed"]) == v["name"]


@pytest.mark.parametrize("typed", V["notKeys"])
def test_not_keys(typed):
    with pytest.raises(ValueError, match="unknown key"):
        r.key_name(typed)


@pytest.mark.parametrize("v", V["status"], ids=lambda v: v["name"])
def test_status(v):
    assert r.describe_status(t.parse_status(bytes.fromhex(v["dataHex"]))) == snaked(v["expected"])


@pytest.mark.parametrize("v", V["leds"], ids=lambda v: v["name"])
def test_leds(v):
    assert r.led_color(*v["reported"]) == v["color"]


@pytest.mark.parametrize("v", V["icons"], ids=lambda v: v["name"])
def test_icons(v):
    assert r.describe_icons((v["first"], v["second"])) == snaked(v["expected"])


@pytest.mark.parametrize("v", V["lights"], ids=lambda v: v["name"])
def test_lights(v):
    status = r.describe_status(t.parse_status(bytes([0, v["sq"]]) + bytes(14)))
    assert r.light_state(status, r.describe_icons((0, v["second"]))) == v["expected"]


@pytest.mark.parametrize("v", V["screens"], ids=lambda v: v["name"])
def test_screens(v):
    text, icons = t.parse_lcd(bytes.fromhex(v["dataHex"]))
    assert text == v["text"] and list(icons) == v["icons"]


class Scanner:
    """Answers status and screen requests, and keeps track of key presses and FUNC."""

    def __init__(self, func_lit=False, ignore_keys=False, silent=False, func_delay=0):
        self.func_lit, self.ignore_keys, self.silent = func_lit, ignore_keys, silent
        self.func_delay, self.pending = func_delay, None
        self.keys, self.saw_func, self.written = [], [], []
        self.tx = bytearray()

    def reset_input_buffer(self):
        self.tx.clear()

    def flush(self):
        pass

    def close(self):
        pass

    def write(self, data):
        self.written.append(bytes(data))
        if self.silent:
            return
        if data == t.frame(b"A"):
            self.tx += t.frame(b"A", bytes([1, 0x20, 0x8C, 0x83, 195, 0, 113, 1, 0, 0, 0])
                               + (146_520_000).to_bytes(4, "little") + b"\x01")
        elif data == t.frame(b"L"):
            if self.pending is not None:
                if self.pending <= 0:
                    self.func_lit, self.pending = True, None
                else:
                    self.pending -= 1
            screen = b"EXAMPLE SCREEN".ljust(64) + bytes([0, 0x41 if self.func_lit else 0x40])
            self.tx += t.frame(b"L", screen)
        elif data[1:2] == b"K":
            self.keys.append(data[2])
            self.saw_func.append(self.func_lit)
            if self.ignore_keys:
                return
            if data[2] == 1 and not self.func_lit:
                self.pending = self.func_delay
            else:
                self.func_lit = False

    def read(self, n=1):
        out, self.tx = bytes(self.tx[:n]), self.tx[n:]
        return out


def test_reply_is_returned_as_soon_as_it_is_whole(monkeypatch):
    clock = iter(x * 0.001 for x in range(100_000))
    monkeypatch.setattr(t.time, "time", lambda: next(clock))
    assert t.get_lcd(Scanner()) is not None
    assert next(clock) < 0.02


def test_send_key_writes_one_frame():
    s = Scanner()
    r.send_key(s, "wx")
    assert s.written == [bytes.fromhex("024b11035f")] and s.keys == [17]


def test_nothing_is_written_for_an_unknown_key():
    s = Scanner()
    with pytest.raises(ValueError):
        r.send_key(s, "volume")
    with pytest.raises(ValueError, match="FUNC"):
        r.send_func_key(s, "func")
    assert s.written == []


def test_func_key_waits_for_the_f_icon():
    s = Scanner(func_delay=3)
    r.send_func_key(s, "WX")
    assert s.keys == [1, 17] and s.saw_func == [False, True]


def test_func_key_pauses_after_f_shows_before_the_key(monkeypatch):
    s = Scanner(func_delay=1)
    events = []
    write = s.write

    def traced(data):
        if data[1:2] == b"K":
            events.append(("key", data[2]))
        return write(data)

    s.write = traced
    monkeypatch.setattr(r.time, "sleep", lambda seconds: events.append(("sleep", seconds)))
    r.send_func_key(s, "WX")
    assert events[0] == ("key", 1)
    assert events[-2:] == [("sleep", 0.2), ("key", 17)]


def test_func_is_not_pressed_again_when_lit():
    s = Scanner(func_lit=True)
    r.send_func_key(s, "SCAN")
    assert s.keys == [15]


def test_key_is_held_back_when_f_never_lights():
    s = Scanner(ignore_keys=True)
    with pytest.raises(TransportError, match="PROG was not sent"):
        r.send_func_key(s, "PROG", timeout=0.05)
    assert s.keys == [1]


def _run(monkeypatch, capsys, scanner, *argv):
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: scanner)
    code = cli.main(list(argv))
    return code, capsys.readouterr().out


def test_cli_key(monkeypatch, capsys):
    s = Scanner()
    code, out = _run(monkeypatch, capsys, s, "key", "X", "dim", "func+wx", "--gap", "0")
    assert code == 0 and s.keys == [32, 1, 17]
    assert "sent DIM" in out and "sent FUNC+WX" in out and "|EXAMPLE SCREEN  |" in out


def test_cli_key_checks_every_name_before_opening_the_port(monkeypatch, capsys):
    opened = []
    monkeypatch.setattr(cli, "open_port", lambda *a, **k: opened.append(1))
    for bad in ("volume", "MAN+WX", "FUNC+FUNC"):
        assert cli.main(["key", "X", "scan", bad]) == 2
    assert not opened and "nothing was sent" in capsys.readouterr().out


def test_cli_key_sends_nothing_to_a_silent_scanner(monkeypatch, capsys):
    s = Scanner(silent=True)
    code, out = _run(monkeypatch, capsys, s, "key", "X", "scan")
    assert code == 1 and not s.keys and "nothing was sent" in out


def test_cli_key_stops_when_func_does_not_take(monkeypatch, capsys):
    s = Scanner(ignore_keys=True)
    code, out = _run(monkeypatch, capsys, s, "key", "X", "func+prog", "scan", "--gap", "0")
    assert code == 1 and s.keys == [1] and "PROG was not sent" in out


def test_cli_status_and_lcd(monkeypatch, capsys):
    code, out = _run(monkeypatch, capsys, Scanner(), "status", "X")
    assert code == 0 and "scan" in out and "146.520000 MHz" in out
    code, out = _run(monkeypatch, capsys, Scanner(func_lit=True), "lcd", "X")
    assert code == 0 and "|EXAMPLE SCREEN  |" in out and "F" in out and "backlight on" in out
