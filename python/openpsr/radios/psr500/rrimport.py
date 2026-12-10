# SPDX-License-Identifier: GPL-3.0-or-later
"""A trunking system from the files RadioReference.com offers for one: its sites file
gives the frequencies, a talkgroups file (in any format the CSV import reads) gives
the talkgroups. Both implementations follow the same rules (TypeScript:
rrimport.ts, which describes the files)."""
from __future__ import annotations

import dataclasses
import re
from dataclasses import dataclass, field
from typing import List, Optional, Sequence

from ...csvtext import parse_csv
from .conventional import FREQ_STEP_HZ
from .csvimport import plan_talkgroup_csv, start_settings
from .image import Image
from .objects import default_trunk_system
from .rules import with_system_type
from .trunking import LCN_COUNT


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def _column(header: Sequence[str], names: Sequence[str]) -> int:
    for i, h in enumerate(header):
        if _norm(h) in names:
            return i
    return -1


def _plain(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\x20-\x7e]", "", s)).strip()


def _megahertz(text: str) -> Optional[int]:
    m = re.fullmatch(r"(\d{1,4})(?:\.(\d{0,6}))?[a-zA-Z]?", text.strip())
    if not m:
        return None
    hz = int(m.group(1)) * 1_000_000 + int((m.group(2) or "").ljust(6, "0"))
    return hz or None


def is_sites_file(header: Sequence[str]) -> bool:
    """Whether a header is a RadioReference sites file's."""
    return _column(header, ("frequencies", "frequency")) >= 0 and _column(header, ("sitedec", "siteid", "site")) >= 0


@dataclass
class Site:
    line: int
    rfss: str
    site_dec: str
    site_hex: str
    nac: str
    description: str
    county: str
    frequencies: List[tuple] = field(default_factory=list)   # (hz, control) in file order


@dataclass
class SitesRead:
    sites: List[Site]
    problems: List[str]
    ignored: int


def read_sites(text: str) -> SitesRead:
    rows = parse_csv(text)
    header, data = (rows[0], rows[1:]) if rows else ([], [])
    freq = _column(header, ("frequencies", "frequency"))
    if not is_sites_file(header):
        return SitesRead([], ["This is not a RadioReference sites file: it needs Site Dec and Frequencies columns."], 0)
    col = dict(rfss=_column(header, ("rfss",)), dec=_column(header, ("sitedec", "siteid", "site")),
               hex=_column(header, ("sitehex",)), nac=_column(header, ("sitenac", "nac")),
               desc=_column(header, ("description", "sitename", "name")), county=_column(header, ("countyname", "county")))
    ignored = 0
    sites = []
    for i, cells in enumerate(data):
        if all(v.strip() == "" for v in cells):
            continue

        def cell(c: int) -> str:
            return cells[c].strip() if 0 <= c < len(cells) else ""
        freqs = []
        for v in (v.strip() for v in cells[freq:]):
            if not v:
                continue
            hz = _megahertz(v)
            if hz is None or hz % FREQ_STEP_HZ:
                ignored += 1
                continue
            freqs.append((hz, v[-1:].lower() == "c"))
        sites.append(Site(i + 2, cell(col["rfss"]), cell(col["dec"]), cell(col["hex"]), cell(col["nac"]),
                          _plain(cell(col["desc"])), _plain(cell(col["county"])), freqs))
    return SitesRead(sites, [], ignored)


@dataclass
class SystemFrequencies:
    frequencies_hz: List[int]
    dropped: int
    repeated: int


def system_frequencies(sites: Sequence[Site]) -> SystemFrequencies:
    """The 32 system frequencies: control channels first, then the rest in file order, each once."""
    every = [f for s in sites for f in s.frequencies]
    ordered = [hz for hz, control in every if control] + [hz for hz, control in every if not control]
    unique = list(dict.fromkeys(ordered))
    kept = unique[:LCN_COUNT]
    return SystemFrequencies(kept + [0] * (LCN_COUNT - len(kept)), len(unique) - len(kept), len(ordered) - len(unique))


@dataclass
class SystemMade:
    image: bytes
    head: int
    frequencies: SystemFrequencies
    added: int = 0
    filtered: int = 0
    repeated: int = 0
    problems: int = 0
    no_id: bool = False


def make_system(data: bytes, name: str, system_type: int, sites: Sequence[Site], talkgroups: Optional[str] = None,
                skip_encrypted: bool = True, skip_tdma: bool = False, scan_list: int = 0) -> SystemMade:
    """A copy of `data` with the system and its talkgroups added. Raises ValueError when
    they do not fit or the scanner's rules refuse them."""
    freqs = system_frequencies(sites)
    img = Image(bytes(data))
    system = dataclasses.replace(default_trunk_system(), tag=name, frequencies_hz=freqs.frequencies_hz)
    head = img.add_trunk_system(with_system_type(system, system_type))
    out = SystemMade(img.tobytes(), head, freqs)
    rows = parse_csv(talkgroups) if talkgroups else []
    if rows:
        settings = start_settings("talkgroups", rows)
        settings.skip_repeats, settings.skip_encrypted, settings.skip_tdma = True, skip_encrypted, skip_tdma
        settings.scan_list = scan_list
        out.no_id = "id" not in settings.mapping
        if not out.no_id:
            plan = plan_talkgroup_csv(out.image, head, rows, settings)
            skips = [r for r in plan.rows if r.action == "skip"]
            out.filtered = sum(1 for r in skips if re.match(r"encrypted|TDMA", r.reason or ""))
            out.repeated = len(skips) - out.filtered
            out.problems = sum(1 for r in plan.rows if r.action == "bad")
            out.added = len(plan.added)
            if plan.image is not None:
                out.image = plan.image
    return out
