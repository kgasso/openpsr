# SPDX-License-Identifier: GPL-3.0-or-later
"""CSV text as both implementations read it: quoted cells, doubled quotes, CRLF or
LF, a leading byte-order mark, blank lines dropped, and the delimiter (comma,
semicolon or tab) guessed from the first line.
"""
from __future__ import annotations

import csv
import io
from typing import List


def guess_delimiter(text: str) -> str:
    first = text.split("\n", 1)[0]
    counts = {",": 0, ";": 0, "\t": 0}
    quoted = False
    for ch in first:
        if ch == '"':
            quoted = not quoted
        elif not quoted and ch in counts:
            counts[ch] += 1
    best = max(counts, key=counts.get)  # ties go to the first: comma
    return best if counts[best] else ","


def parse_csv(text: str) -> List[List[str]]:
    if text.startswith("\ufeff"):
        text = text[1:]
    rows = csv.reader(io.StringIO(text, newline=""), delimiter=guess_delimiter(text))
    return [row for row in rows if any(cell != "" for cell in row)]


def format_delimited(rows, delimiter: str = ",") -> str:
    """Rows with CRLF line endings, quoting only the cells that need it."""
    def cell(s: str) -> str:
        if delimiter in s or any(c in s for c in '"\r\n') or s != s.strip():
            return '"' + s.replace('"', '""') + '"'
        return s
    return "".join(delimiter.join(cell(c) for c in row) + "\r\n" for row in rows)
