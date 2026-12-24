# SPDX-License-Identifier: GPL-3.0-or-later
"""One import for channel and talkgroup CSV files, whatever wrote them: OpenPSR's own
exports, RadioReference downloads, CHIRP exports or any other table. Each column is
mapped to a field (a known format maps itself; other files get a guess from their
header names), then each row becomes a change, a deletion or an addition, or is left
out with a reason. Both implementations follow the same rules (vectors:
csvimport.json); the TypeScript module says more about each format.
"""
from __future__ import annotations

import dataclasses
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

from .conventional import CTCSS_TONES, DCS_CODES, FREQ_STEP_HZ, Conventional
from .csvio import COLUMNS as CHANNEL_CSV_COLUMNS
from .csvio import apply_row
from .image import Image
from .objects import default_conventional
from .tgcsv import FIELDS as TALKGROUP_CSV_FIELDS
from .tgcsv import build_rows, initial_mapping as talkgroup_initial_mapping
from .tgcsv import looks_like_header as looks_like_talkgroup_header
from .trunking import Talkgroup

FORMATS = (("openpsr", "OpenPSR export"), ("radioreference", "RadioReference"), ("chirp", "CHIRP"),
           ("custom", "Other"))


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


# (key, label, normalized header names a column is guessed to be it by)
CHANNEL_FIELDS: Tuple[Tuple[str, str, Tuple[str, ...]], ...] = (
    ("object", "Object number", ("object", "objectnumber")),
    ("delete", "Delete (yes deletes the object)", ("delete",)),
    ("tag", "Name", ("tag", "name", "alphatag", "description", "label", "channelname")),
    ("tag2", "Name, if the Name cell is blank", ()),
    ("frequency_mhz", "Frequency", ("frequencymhz", "frequency", "freq", "rxfrequency", "rxfreq", "receivefrequency",
                                    "output", "frequencyoutput", "mhz")),
    ("input", "Repeater input frequency", ("input", "inputfrequency", "frequencyinput", "txfrequency", "txfreq")),
    ("mode", "Mode", ("mode", "modulation")),
    ("squelch", "Tone or code (CTCSS, DCS or NAC)", ("squelch", "tone", "pl", "ctcss", "dcs", "pltone", "toneout",
                                                     "tonesquelch", "ploutputtone", "outputtone")),
    ("delay_s", "Delay (seconds or off)", ("delays", "delay")),
    ("scan_lists", "Scan lists", ("scanlists", "scanlist", "lists")),
    ("lockout", "Lockout (yes or no)", ("lockout", "lo", "lockedout")),
    ("priority", "Priority (yes or no)", ("priority", "pri")),
    ("super_track", "Super Track (yes or no)", ("supertrack",)),
    ("digital_agc", "Digital AGC (yes or no)", ("digitalagc", "agc")),
    ("attenuator", "Attenuator (yes or no)", ("attenuator", "att")),
    ("audio_boost", "Audio boost (yes or no)", ("audioboost", "boost")),
    ("backlight", "Backlight (Off, On or Flash)", ("backlight", "backlightmode")),
    ("alarm", "Alarm", ("alarm", "alarmtype")),
    ("led_color", "LED color preset (0 to 7)", ("ledcolor", "ledcolour")),
    ("led_latch", "LED latch (yes or no)", ("ledlatch",)),
    ("led_flash", "LED flash (yes or no)", ("ledflash",)),
    ("chirp_tone", "CHIRP Tone (tone mode)", ()),
    ("chirp_rtone", "CHIRP rToneFreq (transmit tone)", ("rtonefreq",)),
    ("chirp_ctone", "CHIRP cToneFreq (receive tone)", ("ctonefreq",)),
    ("chirp_dtcs", "CHIRP DtcsCode", ("dtcscode",)),
    ("chirp_polarity", "CHIRP DtcsPolarity", ("dtcspolarity",)),
    ("chirp_rx_dtcs", "CHIRP RxDtcsCode", ("rxdtcscode",)),
    ("chirp_cross", "CHIRP CrossMode", ("crossmode",)),
    ("chirp_duplex", "CHIRP Duplex", ("duplex",)),
    ("chirp_offset", "CHIRP Offset", ("offset",)),
    ("chirp_skip", "CHIRP Skip (S locks the channel out)", ("skip",)),
)

TALKGROUP_FIELDS: Tuple[Tuple[str, str, Tuple[str, ...]], ...] = (
    ("object", "Object number", ("object", "objectnumber")),
    ("delete", "Delete (yes deletes the object)", ("delete",)),
    *TALKGROUP_CSV_FIELDS,
    ("rr_mode", "RadioReference Mode (D, A, T, E)", ()),
)


def import_fields(kind: str):
    return CHANNEL_FIELDS if kind == "channels" else TALKGROUP_FIELDS


# ------------------------------------------------------------------ formats

def _has_all(header: Sequence[str], *names: str) -> bool:
    have = {norm(h) for h in header}
    return all(n in have for n in names)


def detect_format(kind: str, rows: Sequence[Sequence[str]]) -> str:
    """The format a file's first row says it is, or custom."""
    h = list(rows[0]) if rows else []
    if kind == "channels":
        # the export's own column names, any of them (a file may keep only the columns it changes)
        named = [c.strip() for c in h if c.strip()]
        if "object" in named and all(c == "delete" or c in CHANNEL_CSV_COLUMNS for c in named):
            return "openpsr"
        if _has_all(h, "location", "name", "frequency", "duplex", "offset", "tone", "rtonefreq", "ctonefreq"):
            return "chirp"
        if _has_all(h, "frequency", "input", "tone", "description"):
            return "radioreference"
        if _has_all(h, "frequencyoutput", "frequencyinput", "ploutputtone", "description"):
            return "radioreference"
        return "custom"
    if _has_all(h, "talkgroupradioid", "alphatag", "scanlists"):
        return "openpsr"
    if _has_all(h, "decimal", "alphatag", "mode"):
        return "radioreference"
    return "custom"


_CHIRP_MAP = {
    "name": "tag", "frequency": "frequency_mhz", "duplex": "chirp_duplex", "offset": "chirp_offset",
    "tone": "chirp_tone", "rtonefreq": "chirp_rtone", "ctonefreq": "chirp_ctone", "dtcscode": "chirp_dtcs",
    "dtcspolarity": "chirp_polarity", "rxdtcscode": "chirp_rx_dtcs", "crossmode": "chirp_cross", "mode": "mode",
    "skip": "chirp_skip",
}


def _named_mapping(header: Sequence[str], field_of) -> List[Optional[str]]:
    used, out = set(), []
    for cell in header:
        key = field_of(norm(cell), cell)
        if not key or key in used:
            out.append(None)
            continue
        used.add(key)
        out.append(key)
    return out


def guess_import_mapping(kind: str, header: Sequence[str]) -> List[Optional[str]]:
    """The guessed field of each column of a custom file, from the fields' header names."""
    by_name: Dict[str, str] = {}
    for key, _, names in import_fields(kind):
        for n in names:
            by_name.setdefault(n, key)
    return _named_mapping(header, lambda n, _: by_name.get(n))


def looks_like_import_header(kind: str, row: Sequence[str]) -> bool:
    if kind == "talkgroups":
        return looks_like_talkgroup_header(row)
    return (any(k is not None for k in guess_import_mapping(kind, row))
            and not any(re.fullmatch(r"\d+(\.\d+)?", c.strip()) for c in row))


def format_mapping(kind: str, fmt: str, rows: Sequence[Sequence[str]]) -> Tuple[bool, List[Optional[str]]]:
    """(first row is a header, the field of each column) for a file read as `fmt`."""
    h = list(rows[0]) if rows else []
    if fmt == "custom":
        if kind == "talkgroups":
            if looks_like_import_header(kind, h):
                return True, guess_import_mapping(kind, h)
            return False, talkgroup_initial_mapping(rows)[1]

        def is_freq(c: str) -> bool:
            return loose_frequency(c)[0] is not None
        # a header names known fields, or is all text above a row with a frequency in it
        header = looks_like_import_header(kind, h) or (
            not any(re.fullmatch(r"\d+(\.\d+)?", c.strip()) for c in h) and len(rows) > 1 and any(map(is_freq, rows[1])))
        mapping = guess_import_mapping(kind, h) if header else [None] * len(h)
        # without a named frequency or name, the first cell of the first data row that reads as a
        # frequency, and the first other text cell
        data = (rows[1] if len(rows) > 1 else []) if header else h
        freq = "frequency_mhz" in mapping
        name = "tag" in mapping
        for i, c in enumerate(data):
            if i >= len(mapping) or mapping[i]:
                continue
            if not freq and is_freq(c):
                freq, mapping[i] = True, "frequency_mhz"
            elif not name and re.search(r"[a-z]", c, re.I):
                name, mapping[i] = True, "tag"
        return header, mapping
    if kind == "channels":
        if fmt == "openpsr":
            return True, _named_mapping(h, lambda _, cell: cell.strip() if cell.strip() in CHANNEL_CSV_COLUMNS
                                        or cell.strip() == "delete" else None)
        if fmt == "chirp":
            return True, _named_mapping(h, lambda n, _: _CHIRP_MAP.get(n))
        # both layouts: Frequency, Input, Tone, or Frequency Output, Frequency Input, PL Output Tone
        # (the tone the repeater sends, which is the one a scanner hears; PL Input Tone is not used)
        rr = {"frequency": "frequency_mhz", "frequencyoutput": "frequency_mhz", "input": "input",
              "frequencyinput": "input", "tone": "squelch", "ploutputtone": "squelch", "mode": "mode"}
        if any(norm(c) == "alphatag" for c in h):
            rr.update(alphatag="tag", description="tag2")
        else:
            rr.update(description="tag", tag="tag2")
        return True, _named_mapping(h, lambda n, _: rr.get(n))
    if fmt == "openpsr":
        by_header = {"object": "object", "delete": "delete", **{norm(header): key for key, header, _ in TALKGROUP_CSV_FIELDS}}
        return True, _named_mapping(h, lambda n, _: by_header.get(n))
    rr = {"decimal": "id", "alphatag": "tag", "mode": "rr_mode"}
    return True, _named_mapping(h, lambda n, _: rr.get(n))


# ------------------------------------------------------------------ lenient cells

def frequency_text(hz: int) -> str:
    return f"{hz // 1_000_000}.{hz % 1_000_000:06d}"


def loose_frequency(text: str) -> Tuple[Optional[int], Optional[str]]:
    """(Hz, None) or (None, error). A number with a decimal point, or below 25000, is MHz;
    a whole number below 25,000,000 is kHz; a larger one is Hz. A trailing letter and
    "MHz" are ignored."""
    t = re.sub(r"\s*mhz$", "", text.strip(), flags=re.I)
    m = re.fullmatch(r"(\d+)(?:\.(\d*))?[a-zA-Z]?", t)
    if not m:
        return None, f'"{text.strip()}" is not a frequency'
    whole = int(m.group(1))
    if m.group(2) is not None or whole < 25_000:
        frac = m.group(2) or ""
        if re.search(r"[1-9]", frac[6:]):
            return None, f"{t} MHz is not a multiple of {FREQ_STEP_HZ} Hz"
        hz = whole * 1_000_000 + int(frac[:6].ljust(6, "0"))
    elif whole < 25_000_000:
        hz = whole * 1000
    else:
        hz = whole
    if hz == 0:
        return None, f'"{text.strip()}" is not a frequency'
    if hz % FREQ_STEP_HZ:
        return None, f"{frequency_text(hz)} MHz is not a multiple of {FREQ_STEP_HZ} Hz, which the scanner needs"
    return hz, None


def _ctcss_text(text: str, warnings: List[str]) -> str:
    try:
        tone = float(text.strip())
    except ValueError:
        tone = None
    if tone is not None:
        for i, v in enumerate(CTCSS_TONES):
            if v is not None and i > 0 and abs(v - tone) < 0.05:
                return f"ctcss:{v:.1f}"
    warnings.append(f"tone {text.strip()} is not one the scanner has; no tone is set")
    return "none"


def _dcs_text(code: str, inverted: bool, warnings: List[str]) -> str:
    c = code.strip().rjust(3, "0")
    if inverted:
        warnings.append(f"DCS {c} is inverted, which the scanner does not support; no tone is set")
        return "none"
    if c in DCS_CODES[1:]:
        return f"dcs:{c}"
    warnings.append(f"DCS {code.strip()} is not a code the scanner has; no tone is set")
    return "none"


def loose_squelch(text: str, warnings: List[str]) -> str:
    """A tone cell as the channel CSV's squelch text; see the TypeScript module."""
    raw = text.strip()
    if re.fullmatch(r"(?i)none|search|(ctcss|dcs|nac):.+", raw):
        return raw.lower()
    # a P25 NAC, in hex, named as one: 293 NAC, NAC 293, NAC $293, $293, 0x293. $F7E is P25's "any NAC", which
    # the scanner's Search squelch covers; "nac:f7e" (what the CSV export writes) still means that stored NAC.
    nac = re.fullmatch(
        r"NAC\s*\$?(?:0X)?([0-9A-F]{1,3})|\$?(?:0X)?([0-9A-F]{1,3})\s*NAC|(?:\$|0X)([0-9A-F]{1,3})", raw.upper()
    )
    if nac:
        hexa = nac.group(1) or nac.group(2) or nac.group(3)
        return "search" if int(hexa, 16) == 0xF7E else f"nac:{hexa.lower()}"
    t = re.sub(r"\b(PL|CTCSS|DPL|DCS|TONE)\b", " ", raw.upper()).strip()
    if t in ("", "CSQ", "NONE", "OFF"):
        return "none"
    first = t.split()[0]
    if re.fullmatch(r"\d{2,3}\.\d+", first):
        return _ctcss_text(first, warnings)
    m = re.fullmatch(r"D?(\d{3})([NI]?)", first)
    if m:
        return _dcs_text(m.group(1), m.group(2) == "I", warnings)
    warnings.append(f'tone "{raw}" is not understood; no tone is set')
    return "none"


# P25 conventional channels are AUTO with a NAC (memory-map.md), so P25 reads as AUTO
_LOOSE_MODES = {"AM": "AM", "FM": "FM", "NFM": "NFM", "FMN": "NFM", "NBFM": "NFM", "NARROW": "NFM", "AUTO": "AUTO",
                "P25": "AUTO"}


# the modes of a county list's trunked-system frequencies, which belong to a system rather than a channel
_TRUNKED_MODE = re.compile(r"(project 25|motorola|ltr|edacs)", re.I)


def loose_mode(text: str) -> Optional[str]:
    return _LOOSE_MODES.get(text.strip().upper())


def chirp_squelch(cells: Dict[str, str], tx_tone: bool, warnings: List[str]) -> str:
    """The receive tone or code of a CHIRP row, as squelch text; see the TypeScript module."""
    def get(k: str) -> str:
        return cells.get(k, "").strip()
    mode = get("chirp_tone").upper()
    polarity = get("chirp_polarity").upper()
    rx_inverted = len(polarity) > 1 and polarity[1] == "R"
    if mode == "":
        return "none"
    if mode == "TONE":
        return _ctcss_text(get("chirp_rtone"), warnings) if tx_tone else "none"
    if mode == "TSQL":
        return _ctcss_text(get("chirp_ctone"), warnings)
    if mode == "DTCS":
        return _dcs_text(get("chirp_dtcs"), rx_inverted, warnings)
    if mode == "CROSS":
        parts = get("chirp_cross").split("->")
        rx = parts[1].strip().upper() if len(parts) > 1 else ""
        if rx == "":
            return "none"
        if rx == "TONE":
            return _ctcss_text(get("chirp_ctone"), warnings)
        if rx == "DTCS":
            return _dcs_text(get("chirp_rx_dtcs"), rx_inverted, warnings)
        warnings.append(f'cross mode "{get("chirp_cross")}" is not understood; no tone is set')
        return "none"
    warnings.append(f'tone mode "{get("chirp_tone")}" is not understood; no tone is set')
    return "none"


def chirp_input(cells: Dict[str, str], hz: int) -> Optional[int]:
    """A CHIRP row's repeater input in Hz, from Duplex and Offset, or None."""
    duplex = cells.get("chirp_duplex", "").strip().lower()
    offset = loose_frequency(cells.get("chirp_offset", "").strip() or "0")[0]
    if duplex == "split":
        return offset
    if not offset:
        return None
    if duplex == "+":
        return hz + offset
    if duplex == "-":
        return hz - offset
    return None


def _plain(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\x20-\x7e]", "", s)).strip()


# ------------------------------------------------------------------ plans

@dataclass
class ImportSettings:
    format: str
    header: bool
    mapping: List[Optional[str]]
    skip_repeats: bool = True
    inputs: bool = False
    tx_tone: bool = False
    scan_list: Optional[int] = None   # None keeps the default, 0 is none, 1 to 20
    skip_encrypted: bool = True
    skip_tdma: bool = True


def start_settings(kind: str, rows: Sequence[Sequence[str]], fmt: Optional[str] = None) -> ImportSettings:
    fmt = fmt or detect_format(kind, rows)
    header, mapping = format_mapping(kind, fmt, rows)
    return ImportSettings(fmt, header, mapping, skip_repeats=fmt != "openpsr")


@dataclass
class PlannedRow:
    line: int
    action: str = "add"    # change, delete, add, skip or bad
    object: Optional[int] = None
    reason: Optional[str] = None
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    channels: List[Conventional] = field(default_factory=list)
    talkgroup: Optional[Talkgroup] = None


@dataclass
class ImportPlan:
    rows: List[PlannedRow] = field(default_factory=list)
    image: Optional[bytes] = None
    changed: List[int] = field(default_factory=list)
    unchanged: List[int] = field(default_factory=list)
    deleted: List[int] = field(default_factory=list)
    added: List[int] = field(default_factory=list)


_YES = {"yes", "y", "true", "1", "on", "x"}
_NO = {"no", "n", "false", "0", "off", ""}


def _row_cells(cells: Sequence[str], mapping: Sequence[Optional[str]]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for c, key in enumerate(mapping):
        if key and key not in out:
            out[key] = (cells[c] if c < len(cells) else "").strip()
    return out


def _object_and_delete(cells: Dict[str, str], row: PlannedRow, seen: set) -> Tuple[Optional[int], bool]:
    wanted = cells.get("delete", "").lower()
    remove = wanted in _YES
    if not remove and wanted not in _NO:
        row.errors.append(f'delete: expected yes/no, got "{cells.get("delete")}"')
    obj = cells.get("object", "")
    if obj == "":
        if remove:
            row.errors.append("a row to delete needs its object number")
        return None, remove
    if not re.fullmatch(r"\d+", obj):
        row.errors.append(f'bad object number "{obj}"')
        return None, remove
    n = int(obj)
    if n in seen:
        row.errors.append(f"object {n} appears twice")
    seen.add(n)
    return n, remove


def _blank(cells: Sequence[str]) -> bool:
    return all(c.strip() == "" for c in cells)


def _squelch_key(c: Conventional) -> Tuple[int, int, int]:
    return c.frequency_hz, c.squelch_type, c.squelch_value


def plan_channel_csv(data: bytes, rows: Sequence[Sequence[str]], s: ImportSettings) -> ImportPlan:
    """What a channel CSV would do to `data`, with the image it makes."""
    work = Image(bytes(data))
    strict = s.format == "openpsr"
    first = 2 if s.header else 1
    out = ImportPlan()
    seen: set = set()
    adds = []
    for i, raw in enumerate(rows[1:] if s.header else rows):
        if _blank(raw):
            continue
        row = PlannedRow(first + i)
        out.rows.append(row)
        cells = _row_cells(raw, s.mapping)
        n, remove = _object_and_delete(cells, row, seen)
        csv = {k: cells[k] for k in CHANNEL_CSV_COLUMNS if k != "object" and k in cells}
        inp = None
        if not strict:
            if csv.get("frequency_mhz"):
                hz, error = loose_frequency(csv["frequency_mhz"])
                if hz is None:
                    row.errors.append(f"Frequency: {error}")
                else:
                    csv["frequency_mhz"] = frequency_text(hz)
                    if cells.get("input"):
                        # RadioReference writes no input as 0.00000
                        if not re.fullmatch(r"0*(\.0*)?", cells["input"]):
                            inp = loose_frequency(cells["input"])[0]
                            if inp is None:
                                row.warnings.append(f'input "{cells["input"]}" is not a frequency the scanner can use; left out')
                    elif "chirp_duplex" in cells:
                        inp = chirp_input(cells, hz)
                    if inp == hz:
                        inp = None
            if csv.get("mode"):
                m = loose_mode(csv["mode"])
                if m is None:
                    row.action = "skip"
                    row.reason = (f"mode {csv['mode']} is a trunked system's frequency; make the system from its sites "
                                  "file with Import CSV on the Trunking tab" if _TRUNKED_MODE.match(csv["mode"])
                                  else f"mode {csv['mode']} is not one the scanner can receive")
                else:
                    csv["mode"] = m
            if "chirp_tone" in cells:
                csv["squelch"] = chirp_squelch(cells, s.tx_tone, row.warnings)
            elif "squelch" in csv:
                csv["squelch"] = loose_squelch(csv["squelch"], row.warnings)
            if csv.get("squelch") == "":
                del csv["squelch"]
            skip = cells.get("chirp_skip", "").upper()
            if skip == "S":
                csv["lockout"] = "yes"
            elif skip != "":
                row.warnings.append(f"Skip {skip} is not used; only S locks a channel out")
            name = _plain(cells.get("tag", "")) or _plain(cells.get("tag2", ""))
            if len(name) > 16:
                row.warnings.append("name shortened to 16 characters")
                name = name[:16].rstrip()
            if name:
                csv["tag"] = name
            else:
                csv.pop("tag", None)
        elif not csv.get("tag") and cells.get("tag2"):
            csv["tag"] = cells["tag2"]

        if row.errors:
            row.action = "bad"
            continue
        if row.action == "skip":
            continue
        if n is not None:
            try:
                if remove:
                    work.delete_conventional(n)
                    row.action, row.object = "delete", n
                    out.deleted.append(n)
                else:
                    before = work.get_conventional(n)
                    after = apply_row(before, csv)
                    work.set_conventional(n, after)
                    row.action, row.object, row.channels = "change", n, [after]
                    (out.unchanged if before == after else out.changed).append(n)
            except (ValueError, IndexError) as e:
                row.action = "bad"
                row.errors.append(str(e))
            continue
        if not csv.get("frequency_mhz"):
            row.action = "bad"
            row.errors = ["a new channel needs a frequency"]
            continue
        if not strict and not csv.get("tag"):
            csv["tag"] = csv["frequency_mhz"].rstrip("0").rstrip(".")
        if s.scan_list is not None and not csv.get("scan_lists"):
            csv["scan_lists"] = str(s.scan_list) if s.scan_list else "-"
        adds.append((row, csv, inp if s.inputs else None))

    # after the file's own changes and deletions, so that a deleted channel can be added again
    have = {_squelch_key(c) for _, c in work.conventional_objects()}
    for row, csv, inp in adds:
        try:
            rec = apply_row(default_conventional(), csv)
            recs = [rec]
            if inp is not None:
                recs.append(dataclasses.replace(rec, tag=rec.tag[:15].rstrip() + "i", frequency_hz=inp))
            if s.skip_repeats and _squelch_key(rec) in have:
                row.action = "skip"
                row.reason = ("the scanner already has a channel on this frequency with this tone, "
                              "or an earlier row adds one")
                continue
            keep = [c for j, c in enumerate(recs) if j == 0 or not s.skip_repeats or _squelch_key(c) not in have]
            if len(keep) < len(recs):
                row.warnings.append("the repeater input is already there; left out")
            made = [work.add_conventional(c) for c in keep]
            have.update(_squelch_key(c) for c in keep)
            row.action, row.object, row.channels = "add", made[0], keep
            out.added.extend(made)
        except (ValueError, IndexError) as e:
            row.action = "bad"
            row.errors.append(str(e))
    for r in out.rows:
        if r.action == "skip":
            r.warnings = []   # a row that is left out needs no notes
    if out.changed or out.deleted or out.added:
        out.image = work.tobytes()
    return out


def with_ltr_id(row: Sequence[str], column: int) -> Sequence[str]:
    """`row` with its RadioReference LTR decimal ID (AHHUUU) as "A-HH-UUU", or as it was when it is not one."""
    text = row[column].strip() if column < len(row) else ""
    if not re.fullmatch(r"\d{1,6}", text):
        return row
    n = int(text)
    out = list(row)
    out[column] = f"{n // 100_000}-{n // 1000 % 100}-{n % 1000}"
    return out


def mode_counts(rows: Sequence[Sequence[str]], s: ImportSettings) -> Dict[str, int]:
    """How many of a talkgroup file's rows carry a RadioReference Mode, and how many of those are TDMA
    (Mode starts with T: P25 Phase 2, which the scanners cannot decode) or encrypted (contains E)."""
    out = {"total": 0, "tdma": 0, "encrypted": 0}
    if "rr_mode" not in s.mapping:
        return out
    column = s.mapping.index("rr_mode")
    for row in (rows[1:] if s.header else rows):
        mode = (row[column] if column < len(row) else "").strip().upper()
        if not mode:
            continue
        out["total"] += 1
        out["tdma"] += mode.startswith("T")
        out["encrypted"] += "E" in mode
    return out


_TALKGROUP_KEYS = {key for key, _, _ in TALKGROUP_CSV_FIELDS}


def plan_talkgroup_csv(data: bytes, system: int, rows: Sequence[Sequence[str]], s: ImportSettings) -> ImportPlan:
    """What a talkgroup CSV would do to the system whose head object is `system`."""
    work = Image(bytes(data))
    system_type = work.get_trunk_system(system).system_type
    first = 2 if s.header else 1
    out = ImportPlan()
    mine = {i for i in work.talkgroups() if work.get_talkgroup(i).system_index == system}
    seen: set = set()
    # RadioReference writes an LTR talkgroup as one decimal number with area, home repeater and user run
    # together (1050 is home repeater 1, user 50; 19001 is home repeater 19, user 1); the scanner's own
    # ID is the packed form, so the digits are split and read as A-HH-UUU
    id_column = s.mapping.index("id") if "id" in s.mapping else -1
    body = [with_ltr_id(r, id_column) if system_type == 6 and s.format == "radioreference" and id_column >= 0 else r
            for r in (rows[1:] if s.header else rows)]
    tg_mapping = [k if k in _TALKGROUP_KEYS else None for k in s.mapping]
    built = build_rows(body, tg_mapping, system_type, first)
    adds = []
    for i, raw in enumerate(body):
        if _blank(raw):
            continue
        b = built[i]
        row = PlannedRow(b.line, errors=list(b.errors), warnings=list(b.warnings))
        out.rows.append(row)
        cells = _row_cells(raw, s.mapping)
        n, remove = _object_and_delete(cells, row, seen)
        mode = cells.get("rr_mode", "").upper()
        if s.skip_encrypted and "E" in mode:
            row.action, row.reason = "skip", f"encrypted (Mode {mode})"
            continue
        if s.skip_tdma and mode.startswith("T"):
            row.action, row.reason = "skip", f"TDMA (Mode {mode})"
            continue
        if row.errors:
            row.action = "bad"
            continue
        patch = dict(b.patch)
        if n is not None:
            if n not in mine:
                row.action = "bad"
                row.errors.append(f"object {n} is not a talkgroup of this system; set the Object column to be "
                                  "ignored to add the row as a new talkgroup")
                continue
            if remove:
                work.delete_talkgroup(n)
                row.action, row.object = "delete", n
                out.deleted.append(n)
                continue
            try:
                before = work.get_talkgroup(n)
                after = dataclasses.replace(before, **patch, system_index=system)
                work.set_talkgroup(n, after)
                row.action, row.object, row.talkgroup = "change", n, after
                (out.unchanged if before == work.get_talkgroup(n) else out.changed).append(n)
            except (ValueError, IndexError) as e:
                row.action = "bad"
                row.errors.append(str(e))
            continue
        if "wildcard" not in patch:
            row.action = "bad"
            row.errors = row.errors + ["a new talkgroup needs an ID"]
            continue
        if s.scan_list is not None and "scan_lists" not in patch:
            patch.update(scan_lists=[s.scan_list] if s.scan_list else [], favorites=False, skywarn=False)
        adds.append((row, patch))

    # after the file's own changes and deletions, so that a deleted talkgroup can be added again
    here = [t for t in map(work.get_talkgroup, work.talkgroups()) if t.system_index == system]
    ids = {t.talkgroup_id for t in here if not t.wildcard}
    wildcard = any(t.wildcard for t in here)
    for row, patch in adds:
        if s.skip_repeats:
            if patch["wildcard"]:
                if wildcard:
                    row.action = "skip"
                    row.reason = "this system already has a wildcard, or an earlier row adds one"
                    continue
                wildcard = True
            else:
                if patch["talkgroup_id"] in ids:
                    row.action = "skip"
                    row.reason = f"this system already has ID {patch['talkgroup_id']}, or an earlier row adds it"
                    continue
                ids.add(patch["talkgroup_id"])
        try:
            base = work.default_talkgroup(system)
            made = work.add_talkgroup(dataclasses.replace(base, **patch, system_index=system))
            row.action, row.object, row.talkgroup = "add", made, work.get_talkgroup(made)
            out.added.append(made)
        except (ValueError, IndexError) as e:
            row.action = "bad"
            row.errors.append(str(e))
    for r in out.rows:
        if r.action == "skip":
            r.warnings = []   # a row that is left out needs no notes
    if out.changed or out.deleted or out.added:
        out.image = work.tobytes()
    return out
