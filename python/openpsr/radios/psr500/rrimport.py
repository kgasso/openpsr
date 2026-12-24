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

from ...csvtext import CsvTextError, parse_csv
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
    # (hz, control) in file order. hz 0 is a blank: the file gave 0.000000 or a frequency the scanner
    # cannot use. It keeps its position, which EDACS and LTR need; system_frequencies leaves blanks out.
    frequencies: List[tuple] = field(default_factory=list)


def usable_frequencies(site: "Site") -> int:
    return sum(1 for hz, _ in site.frequencies if hz > 0)


@dataclass
class SitesRead:
    sites: List[Site]
    problems: List[str]
    ignored: int


def read_sites(text: str) -> SitesRead:
    try:
        rows = parse_csv(text)
    except CsvTextError as e:
        return SitesRead([], [str(e)], 0)
    header, data = (rows[0], rows[1:]) if rows else ([], [])
    freq = _column(header, ("frequencies", "frequency"))
    if not is_sites_file(header):
        return SitesRead([], ["This is not a RadioReference sites file: it needs Site Dec and Frequencies columns."], 0)
    col = dict(rfss=_column(header, ("rfss", "region")), dec=_column(header, ("sitedec", "siteid", "site")),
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
            if hz is not None and hz % FREQ_STEP_HZ == 0:
                freqs.append((hz, v[-1:].lower() == "c"))
                continue
            if not re.fullmatch(r"0*(\.0*)?[a-zA-Z]?", v):
                ignored += 1   # an explicit 0.000000 is a blank LCN, not a problem
            freqs.append((0, False))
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
    every = [f for s in sites for f in s.frequencies if f[0] > 0]
    ordered = [hz for hz, control in every if control] + [hz for hz, control in every if not control]
    unique = list(dict.fromkeys(ordered))
    kept = unique[:LCN_COUNT]
    return SystemFrequencies(kept + [0] * (LCN_COUNT - len(kept)), len(unique) - len(kept), len(ordered) - len(unique))


def lcn_frequencies(site: Site) -> SystemFrequencies:
    """One site's frequencies for an EDACS or LTR system: in file order, each at its own LCN (position 1
    is LCN 1), blanks kept, nothing moved or dropped except what is past LCN 32."""
    every = [hz for hz, _ in site.frequencies]
    kept = every[:LCN_COUNT]
    return SystemFrequencies(kept + [0] * (LCN_COUNT - len(kept)), sum(1 for hz in every[LCN_COUNT:] if hz > 0), 0)


def has_control_marks(sites: Sequence[Site]) -> bool:
    """Whether the file marks any frequency as a control channel (a trailing c)."""
    return any(control for s in sites for _, control in s.frequencies)


def combined_system_name(sites: Sequence[Site]) -> str:
    """The default name of one system made from several sites: their county when they share one, else the
    first site's description (or county), cut to 16 characters."""
    if not sites:
        return ""
    first = sites[0]
    if len(sites) > 1 and first.county and all(s.county == first.county for s in sites):
        return first.county[:16].rstrip()
    return (first.description or first.county)[:16].rstrip()


def uses_lcn_positions(system_type: int) -> bool:
    """EDACS (4, 5) and LTR (6) number their channels by position."""
    return system_type >= 4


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
    first_problem: Optional[str] = None   # tells a full image from a bad row


def make_system(data: bytes, name: str, system_type: int, sites: Sequence[Site], talkgroups: Optional[str] = None,
                skip_encrypted: bool = True, skip_tdma: bool = True, scan_list: int = 0) -> SystemMade:
    """A copy of `data` with the system and its talkgroups added. Raises ValueError when
    they do not fit or the scanner's rules refuse them."""
    freqs = lcn_frequencies(sites[0]) if uses_lcn_positions(system_type) and sites else system_frequencies(sites)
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
            bad = [r for r in plan.rows if r.action == "bad"]
            out.problems = len(bad)
            errors = [e for r in bad for e in r.errors]
            out.first_problem = next((e for e in errors if re.search(r"no free object", e, re.I)), errors[0] if errors else None)
            out.added = len(plan.added)
            if plan.image is not None:
                out.image = plan.image
    return out


def site_system_names(sites: Sequence[Site]) -> List[str]:
    """Unique system names of at most 16 characters, from the sites' descriptions (or counties, or numbers)."""
    base = [(x.description or x.county or f"Site {x.site_dec}")[:16].rstrip() for x in sites]
    counts: dict = {}
    for n in base:
        counts[n.lower()] = counts.get(n.lower(), 0) + 1
    out = []
    for n, x in zip(base, sites):
        if counts[n.lower()] == 1:
            out.append(n)
        else:
            tail = f" {x.rfss + '.' if x.rfss else ''}{x.site_dec}"
            out.append((x.description or x.county)[:16 - len(tail)].rstrip() + tail)
    return out


@dataclass
class SystemsMade:
    image: bytes
    heads: List[int]
    names: List[str]
    frequencies: List[SystemFrequencies]
    added: int = 0
    filtered: int = 0
    repeated: int = 0
    problems: int = 0
    no_id: bool = False


def make_systems(data: bytes, system_type: int, sites: Sequence[Site], talkgroups: Optional[str] = None,
                 skip_encrypted: bool = True, skip_tdma: bool = True, scan_list: int = 0,
                 talkgroups_to: str = "all") -> SystemsMade:
    """A copy of `data` with one system for each site, and the talkgroups in every system or the first.
    Raises ValueError when they do not fit: the scanner holds 1852 objects in all."""
    names = site_system_names(sites)
    image = bytes(data)
    out = SystemsMade(image, [], names, [])
    for i, site in enumerate(sites):
        with_tgs = talkgroups_to == "all" or i == 0
        where = f"system {i + 1} of {len(sites)} ({names[i]})"
        hint = ("The scanner holds 1852 objects in all; choose fewer sites, or give the talkgroups to the "
                "first system only.")
        try:
            made = make_system(image, names[i], system_type, [site], talkgroups if with_tgs else None,
                               skip_encrypted, skip_tdma, scan_list)
        except ValueError as e:
            raise ValueError(f"Out of room at {where}: {e} {hint}") from None
        if with_tgs and re.search(r"no free object", made.first_problem or "", re.I):
            raise ValueError(f"Out of room at {where}: the talkgroups do not fit. {hint}")
        image = made.image
        out.heads.append(made.head)
        out.frequencies.append(made.frequencies)
        out.added += made.added
        if i == 0:
            out.filtered, out.repeated, out.problems, out.no_id = made.filtered, made.repeated, made.problems, made.no_id
    out.image = image
    return out
