// SPDX-License-Identifier: GPL-3.0-or-later
/** A small CSV reader and writer: quoted cells, doubled quotes, CRLF or LF, a leading byte-order mark. */

/** The text cannot be split into rows without guessing. */
export class CsvTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvTextError";
  }
}

/**
 * Splits text into rows of cells. Blank lines are dropped. The delimiter is guessed from the first line.
 * A quote mark only opens a quoted cell at the cell's start; anywhere else it is an ordinary character
 * (Tower 5" mast). One that is never closed would swallow every row after it, so that throws CsvTextError,
 * unless `lenient`.
 */
export function parseCsv(input: string, lenient = false): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = guessDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let openedOn = 0; // the line of the last opening quote
  let started = false; // anything seen on this line, so `""` alone still counts as a cell
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    if (started || row.length) {
      endCell();
      if (row.some((c) => c !== "")) rows.push(row);
    }
    row = [];
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') (cell += '"', i++);
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") {
      quoted = true;
      openedOn = line;
      started = true;
    } else if (ch === delim) {
      started = true;
      endCell();
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      endRow();
    } else if (ch === "\n") {
      endRow();
    } else {
      started = true;
      cell += ch;
    }
  }
  if (quoted && !lenient) {
    throw new CsvTextError(`The quote mark that starts a cell on line ${openedOn} is never closed, so the rows after it cannot be told apart. Close it or remove it.`);
  }
  endRow();
  return rows;
}

function guessDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  let quoted = false;
  const count: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in count) count[ch]!++;
  }
  const [best, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0]!;
  return n > 0 ? best : ",";
}

/** Writes rows with CRLF line endings, quoting only the cells that need it. */
export function formatDelimited(rows: ReadonlyArray<ReadonlyArray<string>>, delim: "," | "\t"): string {
  const needsQuotes = (s: string) => s.includes(delim) || /["\r\n]/.test(s) || s !== s.trim();
  return rows.map((r) => r.map((c) => (needsQuotes(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(delim)).join("\r\n") + "\r\n";
}

export const formatCsv = (rows: ReadonlyArray<ReadonlyArray<string>>): string => formatDelimited(rows, ",");
