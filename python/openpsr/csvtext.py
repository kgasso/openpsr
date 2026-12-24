# SPDX-License-Identifier: GPL-3.0-or-later
"""CSV text as both implementations read it: quoted cells, doubled quotes, CRLF or
LF, a leading byte-order mark, blank lines dropped, and the delimiter (comma,
semicolon or tab) guessed from the first line. A quote mark only opens a quoted
cell at the cell's start; anywhere else it is an ordinary character (Tower 5" mast).
"""
from __future__ import annotations

from typing import List


class CsvTextError(ValueError):
    """The text cannot be split into rows without guessing."""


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
    delimiter = guess_delimiter(text)
    rows: List[List[str]] = []
    row: List[str] = []
    cell: List[str] = []
    quoted = False
    line, opened_on = 1, 0
    i, end = 0, len(text)
    while i < end:
        ch = text[i]
        following = text[i + 1] if i + 1 < end else ""
        newline = ch == "\n" or (ch == "\r" and following != "\n")
        if newline:
            line += 1
        if quoted:
            if ch != '"':
                cell.append(ch)
            elif following == '"':
                cell.append('"')
                i += 1
            else:
                quoted = False
        elif ch == '"' and not cell:
            quoted = True
            opened_on = line
        elif ch == delimiter:
            row.append("".join(cell))
            cell = []
        elif newline:
            rows.append(row + ["".join(cell)])
            row, cell = [], []
        elif ch != "\r":  # the first half of CRLF
            cell.append(ch)
        i += 1
    if quoted:
        raise CsvTextError(f"The quote mark that starts a cell on line {opened_on} is never closed, so the rows "
                           "after it cannot be told apart. Close it or remove it.")
    rows.append(row + ["".join(cell)])
    return [r for r in rows if any(c != "" for c in r)]


def format_delimited(rows, delimiter: str = ",") -> str:
    """Rows with CRLF line endings, quoting only the cells that need it."""
    def cell(s: str) -> str:
        if delimiter in s or any(c in s for c in '"\r\n') or s != s.strip():
            return '"' + s.replace('"', '""') + '"'
        return s
    return "".join(delimiter.join(cell(c) for c in row) + "\r\n" for row in rows)
