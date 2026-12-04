# SPDX-License-Identifier: GPL-3.0-or-later
"""Text for the command line's listings."""
from __future__ import annotations

from .radios.psr500.conventional import ALARMS, BACKLIGHT, describe_lists
from .radios.psr500 import search as srch


def notes(obj, hits: int = 0) -> str:
    """The settings of a channel, talkgroup, search or sweeper that are not the usual
    ones, as a bracketed list; empty when there are none."""
    out = [label for label, name in (("priority", "priority"), ("lockout", "lockout"), ("attenuator", "attenuator"),
                                     ("audio boost", "audio_boost"), ("ZeroMatic", "zeromatic"),
                                     ("scan down", "scan_down"))
           if getattr(obj, name, False)]
    out += [label for label, name in (("no digital AGC", "digital_agc"), ("no SuperTrack", "super_track"))
            if getattr(obj, name, True) is False]
    if obj.backlight:
        out.append(f"backlight {BACKLIGHT[obj.backlight] if obj.backlight < len(BACKLIGHT) else f'#{obj.backlight}'}")
    if obj.alarm:
        out.append(f"alarm {ALARMS[obj.alarm] if obj.alarm < len(ALARMS) else f'#{obj.alarm}'}")
    if obj.led_color or obj.led_latch or obj.led_flash:
        extra = "".join(f" {word}" for word, on in (("latch", obj.led_latch), ("flash", obj.led_flash)) if on)
        out.append(f"LED {obj.led_color}{extra}")
    if hits:
        out.append(f"hits {hits}")
    return f"  [{', '.join(out)}]" if out else ""


def delay(obj) -> str:
    return f"{obj.delay_tenths / 10:g}s" if obj.delay_enabled else "off"


def _groups(names, picked) -> str:
    chosen = [str(names[i]) for i in picked if i < len(names)]
    if names and len(chosen) == len(names):
        return "all groups"
    return ", ".join(chosen) or "no groups"


def search_lines(image) -> list:
    out = []
    for head in image.search_objects():
        o = image.get_search_object(head)
        mode = srch.SEARCH_MODES[o.mode] if o.mode < len(srch.SEARCH_MODES) else f"#{o.mode}"
        if o.type == "limit":
            what = f"limit search {o.low_hz / 1e6:.4f}-{o.high_hz / 1e6:.4f} MHz {mode}"
        else:
            known = o.service_type < len(srch.SERVICE_TYPES)
            kind = srch.SERVICE_TYPES[o.service_type] if known else f"#{o.service_type}"
            groups = srch.SERVICE_GROUPS[o.service_type] if known else ()
            what = f"service search {kind} {mode}: {_groups(groups, o.enabled)}"
        out.append(f"[{head}] {o.tag!r} {what}, delay {delay(o)}, lists {describe_lists(o)}"
                   f"{notes(o, image.hit_count(head))}")
    for head in image.sweepers():
        s = image.get_sweeper(head)
        if s.sweeper_type == 1:
            what = f"Public Safety: {_groups(srch.SWEEPER_PUBLIC_SAFETY_GROUPS, s.public_safety)}"
        else:
            what = f"All Bands: {_groups(srch.SWEEPER_ALL_BANDS_GROUPS, s.all_bands)}"
        out.append(f"[{head}] {s.tag!r} sweeper {what}{', special' if s.special else ''}, delay {delay(s)}, "
                   f"lists {describe_lists(s)}{notes(s, image.hit_count(head))}")
    if not out:
        out.append("No search objects or sweepers.")
    locked = image.get_lockouts()
    out.append(f"Lockout list ({len(locked)}): {', '.join(f'{hz / 1e6:.4f}' for hz in locked) or 'empty'}")
    return out
