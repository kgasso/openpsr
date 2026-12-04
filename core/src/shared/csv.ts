// SPDX-License-Identifier: GPL-3.0-or-later
/** A small CSV reader and writer: quoted cells, doubled quotes, CRLF or LF, a leading byte-order mark. */

/** Splits text into rows of cells. Blank lines are dropped. The delimiter is guessed from the first line. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = guessDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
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
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') (cell += '"', i++);
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"') {
      quoted = true;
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
