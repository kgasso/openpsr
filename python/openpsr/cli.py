# SPDX-License-Identifier: GPL-3.0-or-later
"""The `openpsr` command line tool."""
from __future__ import annotations

import argparse
import re
import sys
import textwrap
import time
from pathlib import Path
from typing import List, Optional

from . import __version__, commands, show
from .link import TransportError, open_port
from .radios.base import describe_models, validated_notice
from .radios.psr500.changes import describe_changes, summary_line
from .radios.psr500.conventional import MODES, describe_lists, describe_squelch
from .radios.psr500.csvio import export_csv
from .radios.psr500.gr5 import Gr5Error, is_gr5, read_gr5
from .radios.psr500 import advanced as adv
from .radios.psr500 import trunking as trunk
from .radios.psr500 import general as gen
from .radios.psr500 import remote, vscanner
from .radios.psr500.image import Image, ImageError
from .radios.psr500.problems import find_problems
from .radios.psr500.radio import PSR500
from .radios.psr500.transport import STATUS_FIELDS
from .upload import safe_upload

RADIO = PSR500  # the only radio type; a second would need a way to choose here


def _progress(label: str):
    def cb(done: int, total: int) -> None:
        print(f"\r  {label} {done}/{total}", end="", flush=True)
    return cb


def _stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


# ------------------------------------------------------------ hardware commands

def _open(a):
    return open_port(a.port, RADIO.serial, a.baud)


def _confirm(question: str) -> bool:
    try:
        return input(question).strip().lower() == "y"
    except EOFError:
        return False

def cmd_status(a) -> int:
    s = _open(a)
    try:
        st = RADIO.get_status(s)
    finally:
        s.close()
    if st is None:
        print("No valid status reply. Check the crossover cable (scanner tip = TX, "
              "ring = RX) and the baud rate.")
        return 1
    info = remote.describe_status(st)
    heard = [label for key, label in (("rf_squelch", "squelch open"), ("unmuted", "audio on"),
                                      ("tone", "tone or code"), ("imbe", "digital voice"), ("hd2", "HD2")) if info[key]]
    rows = (("mode", info["mode"] or f"unknown ({st['mode']})"),
            ("frequency", f"{info['frequency_hz'] / 1e6:.6f} MHz"),
            ("squelch", ", ".join(heard) or "closed"),
            ("signal", f"{info['rssi']} (ZeroMatic {info['zeromatic']})"),
            ("LED", " ".join(str(v) for v in info["led"])),
            ("power", f"{'external' if info['external_power'] else 'battery'} (reading {info['battery']})"))
    for name, value in rows:
        print(f"  {name:9s} {value}")
    print("  raw       " + " ".join(f"{st[name]:02x}" for name in STATUS_FIELDS))
    print("Scanner is talking. Link confirmed.")
    return 0


def cmd_lcd(a) -> int:
    s = _open(a)
    try:
        r = RADIO.get_lcd(s)
    finally:
        s.close()
    if r is None:
        print("No valid LCD reply.")
        return 1
    _print_screen(r)
    print(f"icon bytes: 0x{r[1][0]:02x} 0x{r[1][1]:02x}")
    return 0


def _print_screen(lcd) -> None:
    text, icons = lcd
    for row in range(4):
        print(f"  |{text[row * 16:(row + 1) * 16]}|")
    i = remote.describe_icons(icons)
    lit = [label for key, label in (("f", "F"), ("t", "T"), ("g", "G"), ("a", "A"), ("s", "S"), ("battery", "battery"),
                                    ("up", "up"), ("down", "down")) if i[key]]
    print(f"  icons: {' '.join(lit) or 'none'}; signal {i['signal_bars']}/5; "
          f"backlight {'on' if i['backlight'] else 'off'}")


def _key_step(typed: str):
    """("SCAN", False) for a key, ("WX", True) for FUNC+WX. Raises ValueError."""
    first, plus, second = typed.partition("+")
    if not plus:
        return remote.key_name(typed), False
    name = remote.key_name(second)
    if remote.key_name(first) != "FUNC" or name == "FUNC":
        raise ValueError(f'"{typed}": only FUNC+KEY can be combined')
    return name, True


def cmd_key(a) -> int:
    try:
        steps = [_key_step(k) for k in a.keys]
    except ValueError as e:
        print(f"error: {e}; nothing was sent")
        return 2
    s = _open(a)
    try:
        if RADIO.get_lcd(s) is None:
            print("No reply from the scanner; nothing was sent.")
            return 1
        for name, func in steps:
            try:
                (RADIO.send_func_key if func else RADIO.send_key)(s, name)
            except TransportError as e:
                print(f"error: {e}")
                return 1
            time.sleep(a.gap)
            screen = RADIO.get_lcd(s)
            print(f"sent {'FUNC+' if func else ''}{name}")
            if screen is None:
                print("No reply from the scanner after that key; stopping.")
                return 1
            _print_screen(screen)
    finally:
        s.close()
    return 0


def cmd_download(a) -> int:
    out = Path(a.out or f"openpsr_{_stamp()}.bin")
    if out.exists() and not a.force:
        print(f"{out} already exists; choose another --out or pass --force.")
        return 1
    s = _open(a)
    try:
        image = RADIO.read_image(s, progress=_progress("bytes"))
    except TransportError as e:
        print(f"\nDownload failed: {e}")
        return 1
    finally:
        s.close()
    print()
    out.write_bytes(image)
    print(f"saved {len(image)} bytes -> {out}")
    problems = RADIO.validate(image)
    if problems:
        print(f"WARNING: this does not look like a {RADIO.name} image: " + "; ".join(problems))
        print("Upload will refuse it. Please report your scanner model in a compatibility issue.")
    return 0


_SHOWN = 40  # lines of one kind listed before "and N more"


def _printable(text: str) -> str:
    """`text` with anything this console cannot show replaced, so a listing never stops an upload."""
    encoding = sys.stdout.encoding or "utf-8"
    return text.replace("→", "->").encode(encoding, "replace").decode(encoding)


def _print_changes(before: bytes, after: bytes, lead: str = "What will change") -> None:
    changes = describe_changes(before, after)
    print(_printable(f"    {lead}: {summary_line(changes)}."))
    for group in changes.groups:
        print(f"    {group.title}")
        for heading, items in (("added", group.added), ("removed", group.removed), ("moved", group.moved),
                               ("changed", group.changed)):
            for item in items[:_SHOWN]:
                print(_printable(f"      {heading:<7s}  {item}"))
            if len(items) > _SHOWN:
                print(f"      {heading:<7s}  and {len(items) - _SHOWN} more")
    for note in changes.notes:
        print(_printable(f"    {note}"))


def cmd_upload(a) -> int:
    try:
        image = Image.load(a.file)
    except (ImageError, OSError) as e:
        print(f"Refusing: {e}")
        return 1
    target = image.tobytes()
    blockers = RADIO.write_blockers(target)
    if blockers:
        print("Refusing to write this image:")
        for b in blockers:
            print(f"  {b}")
        return 1

    backup = None
    current = None  # what the scanner holds now, from the backup
    phase = "backup"

    def started(name):
        nonlocal phase
        phase = name
        print({"backup": "1/3 backing up current scanner memory...",
               "write": "2/3 writing (do not touch the scanner or cable)...",
               "verify": "3/3 verifying (waiting for scanner to come back)..."}[name])

    def keep(before):
        nonlocal backup, current
        current = bytes(before)
        folder = Path(a.backup_dir)
        folder.mkdir(parents=True, exist_ok=True)
        backup = folder / f"openpsr_backup_{_stamp()}.bin"
        backup.write_bytes(before)
        if backup.read_bytes() != before:
            raise OSError("the backup file did not read back correctly")
        print(f"    saved {backup}")

    def ask(changed):
        _print_changes(current, target)
        print(f"    {changed} bytes will change")
        print(f"Note: only the {validated_notice(RADIO.validated_on)}. Other scanners in the "
              f"{RADIO.name} are supported but not yet validated.")
        return a.yes or _confirm("Write to the scanner now? [y/N] ")

    show = _progress("block")

    def sent(done, total):
        show(done, total)
        if done == total:
            print()

    s = _open(a)
    try:
        result = safe_upload(RADIO, s, target, on_backup=keep, confirm=ask, verify=not a.no_verify,
                             gap=a.gap, on_phase=started, progress=sent)
    except (TransportError, OSError) as e:
        print(f"Backup failed ({e}); not writing anything." if phase == "backup" else f"\n{e}")
        return 1
    except KeyboardInterrupt:
        if phase == "backup":
            raise  # nothing has been sent
        if phase == "verify":
            print("\nInterrupted. The image was written but not checked; download and compare.")
        else:
            print("\nInterrupted while writing. The scanner's memory may be incomplete. Write the image again, "
                  f"or write your backup back: {backup}")
        return 130
    finally:
        s.close()

    if result.status == "incomplete":
        print(f"\n{result.message}\nYour backup is {backup}.")
        return 1
    if result.status in ("unchanged", "canceled"):
        print(result.message)
        return 0 if result.status == "unchanged" else 1
    if result.status == "verified":
        print("    verify OK: scanner memory matches the file.")
        return 0
    if result.status == "mismatch":
        print(f"    MISMATCH: {result.mismatch_bytes} bytes differ. Your backup is {backup}.")
        return 1
    if a.no_verify:
        print("Skipped verification (--no-verify).")
        return 0
    print(f"    {result.message}")
    return 1


# ---------------------------------------------------------- V-Scanner commands

_FOLDER_NOTE = "Note: all four V-Scanner commands, and --all, have been run on a scanner."


def _folder_number(text: str) -> int:
    n = int(text) if text.isdigit() else -1
    if not 0 <= n < vscanner.FOLDER_COUNT:
        raise argparse.ArgumentTypeError(f"a folder is 0..{vscanner.FOLDER_COUNT - 1}, got {text!r}")
    return n


def _keep_folder(directory: str, folder: int, content: bytes) -> Path:
    """Save what a folder holds as an ordinary image file, and check the file."""
    try:
        _, image = vscanner.image_from_folder(content)
    except ImageError as e:
        raise OSError(f"folder {folder:02d} cannot be turned into an image file ({e})") from None
    target = Path(directory)
    target.mkdir(parents=True, exist_ok=True)
    path = target / f"openpsr_folder{folder:02d}_backup_{_stamp()}.bin"
    path.write_bytes(image)
    if path.read_bytes() != image:
        raise OSError("the backup file did not read back correctly")
    print(f"    saved {path}")
    return path


def cmd_vs_list(a) -> int:
    s = _open(a)
    try:
        with vscanner.session(s):
            headers = vscanner.list_folders(s)
    except TransportError as e:
        print(f"Listing failed: {e}")
        return 1
    finally:
        s.close()
    for n, header in enumerate(headers):
        if header is None:
            print(f"{n:02d}  (empty)")
        else:
            odd = f"  ({'; '.join(header.problems)})" if header.problems else ""
            print(f"{n:02d}  {header.name}{odd}")
    return 0


def _folder_file_name(folder: int, name: str) -> str:
    """Same as the web app's file name for a saved folder."""
    return f"vscanner_{folder:02d}_{re.sub(r'[^A-Za-z0-9_.-]+', '_', name) or 'folder'}.bin"


def _download_all_folders(a) -> int:
    """Save every folder that holds something as its own file in one directory. Reads only."""
    if a.folder is not None or a.out:
        print("--all takes a directory and no folder number or --out.")
        return 1
    target = Path(a.all_dir)
    s = _open(a)
    saved: List[str] = []
    problems: List[str] = []

    def keep(n: int, content: Optional[bytes]) -> None:
        print()
        if content is None:
            print(f"  folder {n:02d}: empty")
            return
        try:
            name, image = vscanner.image_from_folder(content)
        except ImageError as e:
            problems.append(f"folder {n:02d} was read but is not understood: {e}")
            print(f"  folder {n:02d}: {problems[-1]}")
            return
        path = target / _folder_file_name(n, name)
        if path.exists() and not a.force:
            problems.append(f"{path} already exists; folder {n:02d} was not saved (pass --force to overwrite)")
            print(f"  {problems[-1]}")
            return
        target.mkdir(parents=True, exist_ok=True)
        if a.stream:
            Image(image).save_stream(path)
        else:
            path.write_bytes(image)
        saved.append(str(path))
        print(f"  folder {n:02d} ({name}) -> {path}")

    try:
        with vscanner.session(s):
            vscanner.read_all_folders(s, on_folder=keep, progress=_progress("bytes"),
                                      on_start=lambda n: print(f"\rreading folder {n:02d}…", end="", flush=True))
    except (TransportError, OSError) as e:
        print(f"\nDownload failed: {e}")
        print(f"{len(saved)} folder(s) were saved before that.")
        return 1
    finally:
        s.close()
    print(f"\nSaved {len(saved)} folder(s) to {target}.")
    return 1 if problems else 0


def cmd_vs_download(a) -> int:
    if a.all_dir:
        return _download_all_folders(a)
    if a.folder is None:
        print("Give a folder number, or --all DIRECTORY to save every folder.")
        return 1
    out = Path(a.out or f"openpsr_folder{a.folder:02d}_{_stamp()}.bin")
    if out.exists() and not a.force:
        print(f"{out} already exists; choose another --out or pass --force.")
        return 1
    s = _open(a)
    try:
        with vscanner.session(s):
            content = vscanner.read_folder(s, a.folder, _progress("bytes"))
    except TransportError as e:
        print(f"\nDownload failed: {e}")
        return 1
    finally:
        s.close()
    if content is None:
        print(f"Folder {a.folder:02d} is empty.")
        return 1
    print()
    try:
        name, image = vscanner.image_from_folder(content)
    except ImageError as e:
        print(f"Folder {a.folder:02d} was read but is not understood: {e}")
        return 1
    if a.stream:
        Image(image).save_stream(out)
    else:
        out.write_bytes(image)
    print(f"saved folder {a.folder:02d} ({name}) -> {out}")
    return 0


def cmd_vs_upload(a) -> int:
    try:
        image = Image.load(a.file)
    except (ImageError, OSError) as e:
        print(f"Refusing: {e}")
        return 1
    target = image.tobytes()
    blockers = RADIO.write_blockers(target)
    if blockers:
        print("Refusing to write this image:")
        for b in blockers:
            print(f"  {b}")
        return 1
    name = a.name if a.name is not None else image.get_general().welcome[3].strip()
    try:
        vscanner.encode_name(name)
    except ValueError as e:
        print(f"error: {e}; give one with --name. Nothing was sent.")
        return 2

    phase = "connect"

    def started(label):
        nonlocal phase
        phase = label
        print({"backup": "backing up what the folder holds...", "write": "writing...",
               "verify": "reading the folder back..."}[label])

    def ask(replaced):
        what = "is empty" if replaced is None else f"holds {replaced!r}, which will be replaced"
        print(f"Folder {a.folder:02d} {what}. The new name is {name!r}.")
        print(_FOLDER_NOTE)
        return a.yes or _confirm("Write the folder now? [y/N] ")

    s = _open(a)
    try:
        result = vscanner.safe_write_folder(
            s, a.folder, target, name, on_backup=lambda b: _keep_folder(a.backup_dir, a.folder, b),
            confirm=ask, verify=not a.no_verify, on_phase=started)
    except (TransportError, OSError) as e:
        print(f"{e}" if phase in ("write", "verify") else f"{e}; nothing was written.")
        return 1
    except KeyboardInterrupt:
        if phase not in ("write", "verify"):
            raise
        print(f"\nInterrupted. Folder {a.folder:02d} may be incomplete. Write it again.")
        return 130
    finally:
        s.close()
    print(result.message)
    if result.status in ("verified", "unchanged"):
        return 0
    return 0 if result.status == "unverified" and a.no_verify else 1


def cmd_vs_erase(a) -> int:
    phase = "connect"

    def started(label):
        nonlocal phase
        phase = label
        if label == "backup":
            print("backing up what the folder holds...")

    def ask(name):
        print(f"Folder {a.folder:02d} holds {name!r}.")
        print(_FOLDER_NOTE)
        return a.yes or _confirm("Erase it now? [y/N] ")

    s = _open(a)
    try:
        result = vscanner.safe_erase_folder(
            s, a.folder, on_backup=lambda b: _keep_folder(a.backup_dir, a.folder, b),
            confirm=ask, on_phase=started)
    except (TransportError, OSError) as e:
        print(f"{e}" if phase in ("erase", "verify") else f"{e}; nothing was erased.")
        return 1
    except KeyboardInterrupt:
        if phase not in ("erase", "verify"):
            raise
        print(f"\nInterrupted. Folder {a.folder:02d} may have been erased; look with vs-list.")
        return 130
    finally:
        s.close()
    print(result.message)
    return 0 if result.status in ("verified", "unchanged") else 1


# ------------------------------------------------------------- offline commands

def _load(path: str) -> Optional[Image]:
    try:
        return Image.load(path)
    except (ImageError, OSError) as e:
        print(f"{path}: {e}")
        return None


_GR5_VIEW_NOTE = ("Note: this is an ARC500 file. Only its channels, trunking systems, talkgroups, searches and\n"
                  "sweepers are shown, not its settings. ARC500 does not save everything: some frequencies are\n"
                  "rounded down, delay off can be saved as on, and some search band choices are lost.")


def _load_viewable(path: str) -> Optional[Image]:
    """An image file, or an ARC500 .gr5 file read into an otherwise empty image (for `list`, `trunking`, `search`)."""
    try:
        data = Path(path).read_bytes()
    except OSError as e:
        print(f"{path}: {e}")
        return None
    if not is_gr5(data):
        return _load(path)
    try:
        read = read_gr5(data)
    except Gr5Error as e:
        print(f"{path}: {e}")
        return None
    print(_GR5_VIEW_NOTE)
    for line in read.skipped:
        print(f"left out, {line}")
    return Image(read.image)


def cmd_list(a) -> int:
    image = _load_viewable(a.file)
    if image is None:
        return 1
    print(f"{len(image.used_indices())} conventional channel(s)")
    for n, r in image.conventional_objects():
        delay = f"{r.delay_seconds:g}s" if r.delay_seconds is not None else "off"
        print(f"{n:04d}  {r.tag:<16s} {r.frequency_mhz:9.4f}  {MODES[r.mode]:<4s} "
              f"{describe_squelch(r):<12s} delay={delay:<5s} lists={describe_lists(r)}{show.notes(r, image.hit_count(n))}")
    others = ((len(image.talkgroups()), "talkgroup"), (len(image.trunk_systems()), "trunking system"),
              (len(image.search_objects()), "search object"), (len(image.sweepers()), "sweeper"))
    present = ", ".join(f"{n} {name}{'' if n == 1 else 's'}" for n, name in others if n)
    if present:
        print(f"also in this image, not listed here: {present} ('openpsr trunking' shows systems and talkgroups, 'openpsr search' the rest)")
    odd = image.unrecognized_entries()
    if odd:
        print(f"note: {len(odd)} object table entr{'y' if len(odd) == 1 else 'ies'} "
              f"with an unrecognized value (first: {odd[0]}); left untouched")
    return 0


def cmd_diff(a) -> int:
    """What differs between two image files, in the same words as the list `upload` prints before a write."""
    images = []
    for path in (a.before, a.after):
        try:
            data = Path(path).read_bytes()
        except OSError as e:
            print(f"{path}: {e}")
            return 1
        if is_gr5(data):
            print(f"{path}: this is an ARC500 file; it holds no settings to compare. "
                  "Use `openpsr list`, `trunking` or `search` to see what it holds, or `copy-from` to copy from it.")
            return 1
        image = _load(path)
        if image is None:
            return 1
        images.append(bytes(image.data))
    before, after = images
    differing = sum(1 for x, y in zip(before, after) if x != y) + abs(len(before) - len(after))
    print(f"from {a.before}")
    print(f"  to {a.after}")
    if differing == 0:
        print("The two files are identical.")
        return 0
    print(f"{differing:,} byte{'' if differing == 1 else 's'} differ.")
    _print_changes(before, after, "What differs")
    print("    Bytes the app does not interpret are compared too, so the byte count can be larger than what is listed.")
    return 1 if a.exit_code else 0


def cmd_search(a) -> int:
    image = _load_viewable(a.file)
    if image is None:
        return 1
    for line in show.search_lines(image):
        print(line)
    return 0


def cmd_general(a) -> int:
    image = _load(a.file)
    if image is None:
        return 1
    g = image.get_general()
    print("Welcome text:")
    for line in g.welcome:
        print(f"  |{line:<16s}|")
    on = lambda b: "on" if b else "off"  # noqa: E731
    print(f"Sound: mode {gen.SOUND_MODES[g.sound_mode]}, alerts {gen.ALERTS[g.alerts]}")
    print(f"Global flags: digital AGC {on(g.digital_agc)}, key repeat {on(g.key_repeat)}, "
          f"SuperTrack {on(g.super_track)}, key beeps {on(g.key_beeps)}, contrast {g.display_contrast}")
    print(f"Priority: on when scanning {on(g.priority_on_when_scanning)}, interrupts talkgroup "
          f"{on(g.priority_interrupts_talkgroup)}, ignore tone {on(g.ignore_tone_settings)}, "
          f"channels per check {g.channels_per_check}, interval {g.check_interval} x 0.1 s")
    print("Other options:")
    for name in ("enable_hit_counts", "temp_lockout_requires_func", "show_trunking_channel",
                 "dupe_check_checks_tone", "wildcard_ignores_stored_talkgroups",
                 "use_radio_id_alert_values", "enable_flex_step", "show_cc_information",
                 "enable_cc_dump", "enable_dsp_dump", "enable_radio_id_display",
                 "use_canadian_band_plan"):
        print(f"  {name.replace('_', ' '):38s} {on(getattr(g, name))}")
    print(f"Blink times: LED on {g.led_blink_on} / off {g.led_blink_off}, "
          f"LCD on {g.lcd_blink_on} / off {g.lcd_blink_off}")
    presets = ", ".join(f"{i} #{red:02x}{green:02x}{blue:02x}" for i, (red, green, blue) in enumerate(g.led_presets))
    print(f"LED color presets (number and RGB): {presets}")
    print(f"Backlight: mode {gen.BACKLIGHT_MODES[g.backlight_mode]}, area "
          f"{gen.BACKLIGHT_AREAS[g.backlight_area]}, level {gen.BACKLIGHT_LEVELS[g.backlight_level]}, "
          f"Dim LED {gen.DIM_LED[g.dim_led]}, timeout {g.backlight_timeout} s")
    print(f"Battery: {gen.BATTERY_TYPES[g.battery_type]}, low-battery alert "
          f"{g.low_battery_alert} s, charge time {g.battery_charge_time} h")
    enabled = [str(i + 1) for i, e in enumerate(g.scan_list_enabled) if e]
    print(f"Scan lists enabled: {', '.join(enabled) or 'none'}; default list {g.default_scan_list}")
    for i, name in enumerate(g.scan_list_names):
        print(f"  {i + 1:02d} {on(g.scan_list_enabled[i]):3s} {name!r}")
    print("Quick Text:")
    for i, text in enumerate(g.quick_text):
        print(f"  {(i + 1) % 10} {text!r}")
    print("Checksum:", "OK" if gen.general_checksum_ok(image.data) else "BAD (see `openpsr check`)")
    return 0


def cmd_trunking(a) -> int:
    image = _load_viewable(a.file)
    if image is None:
        return 1
    heads = image.trunk_systems()
    tgs = image.talkgroups()
    if not heads and not tgs:
        print("No trunking systems or talkgroups.")
        return 0
    on = lambda b: "on" if b else "off"  # noqa: E731
    for head in heads:
        s = image.get_trunk_system(head)
        chain = trunk.system_chain(bytes(image.data), head)
        print(f"System {head} ({len(chain)} objects): {s.tag!r}, {trunk.SYSTEM_TYPES[s.system_type]}, "
              f"multi site {trunk.MULTI_SITE_MODES[s.multi_site_mode]}, dwell {s.cc_dwell} x 100 ms, "
              f"table {trunk.TRUNKING_TABLES[s.trunking_table]}")
        print(f"  flags: audio boost {on(s.audio_boost)}, AGC {on(s.digital_agc)}, Super Track "
              f"{on(s.super_track)}, lockout {on(s.lockout)}, NFM {on(s.nfm)}, attenuator {on(s.attenuator)}")
        used = [f"{i + 1}: {hz / 1e6:.4f}" for i, hz in enumerate(s.frequencies_hz) if hz]
        print(f"  LCNs: {', '.join(used) or 'none'}")
        if s.scan_all_control_channels:
            print("  STAT: scan all control channels")
        if s.custom_tables is not None and s.trunking_table == 2:
            for i, row in enumerate(s.custom_tables):
                if any(row.values()):
                    print(f"  table {i:2d}: ch {row['chLo']}-{row['chHi']}, base {row['baseHz'] / 1e6:.4f} MHz, "
                          f"step {row['stepHz'] / 1e3:g} kHz, offset {row['offset']}")
        if s.fleet_preset is not None:
            print(f"  fleet map preset {s.fleet_preset}, custom blocks {s.fleet_custom}")
        for i in tgs:
            g = image.get_talkgroup(i)
            if g.system_index == head:
                kind = "private" if g.object_type == trunk.TG_OBJECT_PRIVATE else "talkgroup"
                ident = "*" if g.wildcard else str(g.talkgroup_id)
                print(f"  [{i}] {ident:>5} {g.tag!r} {kind}, delay {show.delay(g)}, lists {describe_lists(g)}"
                      f"{show.notes(g, image.hit_count(i))}")
    orphans = [i for i in tgs if image.get_talkgroup(i).system_index not in heads]
    for i in orphans:
        g = image.get_talkgroup(i)
        print(f"Talkgroup [{i}] {g.talkgroup_id} {g.tag!r} belongs to system {g.system_index}, which is not in this image")
    return 0


def cmd_advanced(a) -> int:
    image = _load(a.file)
    if image is None:
        return 1
    g = image.get_advanced()
    on = lambda b: "on" if b else "off"  # noqa: E731
    wx = [str(i + 1) for i, e in enumerate(g.wx_attenuation) if e]
    prio = "disabled" if g.wx_priority_channel == 0 else f"channel {g.wx_priority_channel}"
    print(f"Weather: attenuator on channels {', '.join(wx) or 'none'}; priority {prio}, "
          f"check interval {g.wx_check_interval / 10:g} s")
    print(f"Alarm: length {g.alarm_length} s, listen {g.alarm_listen} s; 1050 Hz threshold "
          f"{g.tone_detect_threshold}, timeout {g.tone_detect_timeout} (x 0.01 s)")
    print(f"Signal bars: {', '.join(map(str, g.signal_bars))}")
    print(f"Tune mode text: {adv.TUNE_MODE_TEXTS[g.tune_mode_text]}; LED shows RSSI {on(g.led_shows_rssi)}")
    print(f"ZeroMatic: 5K {g.zeromatic_five_k_ranges}, other {g.zeromatic_other_ranges}, "
          f"check delay {g.zeromatic_check_delay} ms")
    print(f"Motorola: delay {g.motorola_delay_time}, end tone threshold {g.motorola_end_tone_threshold}, "
          f"pattern {g.motorola_end_tone_pattern:04X}")
    print(f"P25 timeouts: CC HD2 {g.p25_cc_hd2_timeout}, VC SQ {g.p25_vc_sq_timeout}, "
          f"VC VF {g.p25_vc_vf_timeout}")
    print(f"HD2: qualify analog {g.hd2_qualify_analog}, digital {g.hd2_qualify_digital}, "
          f"mute {g.hd2_mute_time}; HD5: fade {g.hd5_fade_delay}, search {g.hd5_search_delay}, "
          f"query {g.hd5_query_interval}")
    print(f"EDACS: GCG unmute {g.edacs_gcg_unmute_delay}, end tone threshold "
          f"{g.edacs_end_tone_threshold}, holdoff {g.edacs_end_tone_holdoff}")
    print(f"Expert: squelch timeout same {g.squelch_timeout_same_band} / different "
          f"{g.squelch_timeout_different_band}, RF fade {g.rf_fade_time}, digital detect "
          f"{g.digital_detect_time}, noise threshold {g.noise_threshold}")
    print(f"Sweeper/search: squelch delay scan {g.squelch_delay_scan}, search #1 "
          f"{g.squelch_delay_search1}, #2 {g.squelch_delay_search2}; unmute AM {g.unmute_delay_am} / FM "
          f"{g.unmute_delay_fm}; resume {g.resume_delay}; max lockouts {g.max_lockouts_per_range}; "
          f"max tunes {g.max_search_tunes_per_scan_cycle}")
    print("SAME entries:")
    for i, e in enumerate(g.same_entries, 1):
        print(f"  {i:2d} {e['name']:<16s} loc {e['location']} event {e['event']} "
              f"{'enabled' if e['enabled'] else 'disabled'}"
              f"{', locked out' if e['lockedOut'] else ''}, alert {e['alert']}")
    print("Checksum:", "OK" if gen.general_checksum_ok(image.data) else "BAD (see `openpsr check`)")
    return 0


def cmd_check(a) -> int:
    image = _load(a.file)
    if image is None:
        return 1
    problems = find_problems(image.data)
    for p in problems:
        print(f"{p.severity:<7s}  {p.area:<12s}  {p.message}")
    if not problems:
        print("No problems found.")
        return 0
    counts = [(sum(p.severity == s for p in problems), s) for s in ("error", "warning", "info")]
    print(", ".join(f"{n} {s}{'s' if n != 1 and s != 'info' else ''}" for n, s in counts if n))
    return 1 if counts[0][0] else 0


def _chosen_channels(image: Image, a) -> Optional[List[int]]:
    """The channels `export` was asked for, or None for all. Raises ValueError."""
    if a.objects:
        used = set(image.used_indices())
        missing = [n for n in a.objects if n not in used]
        if missing:
            raise ValueError(f"object {missing[0]} is not a conventional channel")
        return a.objects
    if a.list is None:
        return None
    wanted = a.list.strip().lower()
    if wanted in ("fav", "favorites"):
        return [n for n, r in image.conventional_objects() if r.favorites]
    if wanted in ("sky", "skywarn"):
        return [n for n, r in image.conventional_objects() if r.skywarn]
    if wanted.isdigit() and 1 <= int(wanted) <= 20:
        return [n for n, r in image.conventional_objects() if int(wanted) in r.scan_lists]
    raise ValueError(f"bad scan list {a.list!r} (1-20, fav, sky)")


def cmd_export(a) -> int:
    image = _load(a.file)
    if image is None:
        return 1
    try:
        only = _chosen_channels(image, a)  # before the output file is opened
        if a.out:
            commands.check_out(a.out, a.file, a.force)
    except (ValueError, commands.Refused) as e:
        print(f"nothing written: {e}")
        return 1
    if a.out:
        with open(a.out, "w", newline="", encoding="utf-8") as f:
            n = export_csv(image, f, only)
        print(f"exported {n} object(s) -> {a.out}")
    else:
        export_csv(image, sys.stdout, only)
    commands.note_odd(r for n, r in image.conventional_objects() if only is None or n in only)
    return 0


REPORT_FORM = "https://github.com/kgasso/openpsr/issues/new"


def report_url(system: str, status: Optional[str] = None) -> str:
    """The compatibility report form on GitHub with this tool's version and system filled in;
    the reporter adds the scanner model and firmware and posts it."""
    from urllib.parse import urlencode
    fields = dict(template="compatibility-report.yml", tool="Command line (openpsr)", version=f"openpsr {__version__}",
                  system=system)
    if status:
        fields["link"] = status[-1500:]
    return f"{REPORT_FORM}?{urlencode(fields)}"


def cmd_report(a) -> int:
    import platform
    system = f"{platform.system()} {platform.release()}, Python {platform.python_version()}".strip()
    status = Path(a.status).read_text(encoding="utf-8", errors="replace") if a.status else None
    print("Open this link to report how OpenPSR worked with your scanner. Add the model and firmware,")
    print("check the rest, and post it (a GitHub account is needed). Nothing is sent until you do.")
    print()
    print(report_url(system, status))
    return 0


# ------------------------------------------------------------------------ main

def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="openpsr",
        description="Open-source programming tool for GRE PSR-500-family scanners "
                    f"(validated: {describe_models(RADIO.validated_on)}).")
    ap.add_argument("--version", action="version", version=f"openpsr {__version__}")
    sub = ap.add_subparsers(dest="command", required=True, metavar="COMMAND")

    def hw(name, fn, help_):
        p = sub.add_parser(name, help=help_)
        p.add_argument("port", help="serial port, e.g. COM2 or /dev/ttyUSB0")
        p.add_argument("--baud", type=int, help=f"serial speed (default {RADIO.serial.baudrate})")
        p.set_defaults(func=fn)
        return p

    hw("status", cmd_status, "link test: send Get Status")
    hw("lcd", cmd_lcd, "read the scanner display")
    p = hw("key", cmd_key, "press keys on the scanner and show the display")
    p.add_argument("keys", nargs="+", metavar="KEY",
                   help="key name, or FUNC+KEY for the function printed above a key")
    p.add_argument("--gap", type=float, default=0.5, help="seconds to wait after each key (default 0.5)")
    p.formatter_class = argparse.RawDescriptionHelpFormatter
    p.epilog = ("keys:\n  " + "\n  ".join(textwrap.wrap(" ".join(remote.KEY_CODES), 72)) +
                "\n\nKeys act like the scanner's own. Some change its programming (for example\n"
                "L/OUT, PRI, ATT, or anything under PROG, PGM on handhelds), with no backup and no read-back.")
    p = hw("download", cmd_download, "read the memory image from the scanner")
    p.add_argument("-o", "--out", help="output file (default openpsr_<timestamp>.bin)")
    p.add_argument("--force", action="store_true", help="overwrite an existing --out file")
    p = hw("upload", cmd_upload, "back up, write an image, then read back and verify")
    p.add_argument("file", help="image file to write")
    p.add_argument("--backup-dir", default="backups",
                   help="where the pre-write backup goes (default ./backups)")
    p.add_argument("--gap", type=float,
                   help=f"seconds per block (default {RADIO.upload_gap_s})")
    p.add_argument("--no-verify", action="store_true", help="skip the read-back check")
    p.add_argument("-y", "--yes", action="store_true", help="don't ask before writing")

    folder_help = f"V-Scanner folder, 0..{vscanner.FOLDER_COUNT - 1}"
    hw("vs-list", cmd_vs_list, "show the names of the V-Scanner folders")
    p = hw("vs-download", cmd_vs_download, "save a V-Scanner folder (or all of them) as image files")
    p.add_argument("folder", type=_folder_number, nargs="?", help=folder_help)
    p.add_argument("-o", "--out", help="output file (default openpsr_folder<NN>_<timestamp>.bin)")
    p.add_argument("--all", dest="all_dir", metavar="DIR",
                   help="instead of one folder, save every folder that holds something as "
                        "vscanner_<NN>_<name>.bin in DIR (reads only)")
    p.add_argument("--force", action="store_true", help="overwrite an existing --out file or, with --all, existing files")
    p.add_argument("--psredit", dest="stream", action="store_true",
                   help="write a PSREdit500-compatible .bin instead of a plain image")
    p = hw("vs-upload", cmd_vs_upload, "back up, write an image to a V-Scanner folder, then read back")
    p.add_argument("folder", type=_folder_number, help=folder_help)
    p.add_argument("file", help="image file to write")
    p.add_argument("--name", help="folder name, up to 16 characters (default: line 4 of the welcome text)")
    p.add_argument("--backup-dir", default="backups", help="where the folder's backup goes (default ./backups)")
    p.add_argument("--no-verify", action="store_true", help="skip the read-back check")
    p.add_argument("-y", "--yes", action="store_true", help="don't ask before writing")
    p = hw("vs-erase", cmd_vs_erase, "back up, then erase a V-Scanner folder")
    p.add_argument("folder", type=_folder_number, help=folder_help)
    p.add_argument("--backup-dir", default="backups", help="where the folder's backup goes (default ./backups)")
    p.add_argument("-y", "--yes", action="store_true", help="don't ask before erasing")

    p = sub.add_parser("list", help="show the conventional channels in an image file (or an ARC500 .gr5 file)")
    p.add_argument("file")
    p.set_defaults(func=cmd_list)
    p = sub.add_parser("search", help="show the searches, sweepers and lockout list in an image file (or an ARC500 .gr5 file)")
    p.add_argument("file")
    p.set_defaults(func=cmd_search)
    p = sub.add_parser("trunking", help="show the trunking systems and talkgroups in an image file (or an ARC500 .gr5 file)")
    p.add_argument("file")
    p.set_defaults(func=cmd_trunking)
    p = sub.add_parser("advanced", help="show the Weather/Advanced settings in an image file")
    p.add_argument("file")
    p.set_defaults(func=cmd_advanced)
    p = sub.add_parser("general", help="show the General Configuration settings in an image file")
    p.add_argument("file")
    p.set_defaults(func=cmd_general)
    p = sub.add_parser("report", help="print a link to a compatibility report with this tool's details filled in")
    p.add_argument("--status", metavar="FILE", help="a file holding what 'openpsr status' printed, to include")
    p.set_defaults(func=cmd_report)
    p = sub.add_parser("diff", help="show what differs between two image files (settings, objects, hit counts)")
    p.add_argument("before", help="the older file, or the one to compare from")
    p.add_argument("after", help="the newer file, or the one to compare to")
    p.add_argument("--exit-code", action="store_true", help="exit with 1 when the files differ (like git diff --exit-code)")
    p.set_defaults(func=cmd_diff)
    p = sub.add_parser("check", help="list faults and doubtful settings in an image file")
    p.add_argument("file")
    p.set_defaults(func=cmd_check)
    p = sub.add_parser("export", help="write conventional objects to CSV")
    p.add_argument("file")
    p.add_argument("-o", "--out", help="CSV file (default: stdout)")
    p.add_argument("--force", action="store_true", help="overwrite an existing --out file (never the input)")
    which = p.add_mutually_exclusive_group()
    which.add_argument("--objects", type=int, nargs="+", metavar="N", help="only these channels")
    which.add_argument("--list", help="only the channels on this scan list: 1-20, fav or sky")
    p.set_defaults(func=cmd_export)
    commands.register(sub)
    return ap


def main(argv: Optional[List[str]] = None) -> int:
    a = build_parser().parse_args(argv)
    try:
        return a.func(a)
    except KeyboardInterrupt:
        print("\nInterrupted.")
        return 130
    except OSError as e:  # serial port missing/busy, file errors
        print(f"error: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
