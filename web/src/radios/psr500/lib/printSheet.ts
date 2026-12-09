// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The printable scan list sheet: what is on each scan list, as a page to keep with the scanner.
 * Everything here is plain data and text; the dialog shows the page in a frame and prints that.
 */
import type { ScannerImage } from "@openpsr/core/psr500";
import { type Kind, KINDS, type Row, listObjects } from "./listing";

export interface SheetOptions {
  /** which kinds of object to list */
  kinds: ReadonlySet<Kind>;
  /** keep lists with nothing on them (their names still help to see which are unused) */
  emptyLists: boolean;
  /** Favorites, Skywarn and objects on no list, after the numbered lists */
  extras: boolean;
}

export const defaultSheetOptions = (): SheetOptions => ({ kinds: new Set(KINDS), emptyLists: false, extras: true });

export interface SheetLine {
  value: string;
  tag: string;
  detail: string;
  lockedOut: boolean;
}

export interface SheetSection {
  /** "List 3", "Favorites" */
  heading: string;
  /** the list's own name, "" if none or not a numbered list */
  name: string;
  /** false for a numbered list that the scanner has switched off */
  enabled: boolean;
  lines: SheetLine[];
}

export interface Sheet {
  sections: SheetSection[];
  /** objects on the sheet, counted once each however many lists they are on */
  objects: number;
}

const lineOf = (r: Row): SheetLine => ({
  value: r.value,
  tag: r.tag,
  // a talkgroup's comment is its system; a conventional channel's is its squelch
  detail: [r.comment, r.mode].filter(Boolean).join("  "),
  lockedOut: r.lockout,
});

/** The sheet for an image: one section per scan list, objects in scanning order. */
export function buildSheet(img: ScannerImage, options: SheetOptions): Sheet {
  const g = img.getGeneral();
  const rows = listObjects(img).filter((r) => options.kinds.has(r.kind));
  const sections: SheetSection[] = [];
  const shown = new Set<number>();
  const add = (heading: string, name: string, enabled: boolean, on: (r: Row) => boolean) => {
    const here = rows.filter(on);
    if (!here.length && !options.emptyLists) return;
    for (const r of here) shown.add(r.index);
    sections.push({ heading, name, enabled, lines: here.map(lineOf) });
  };
  for (let n = 1; n <= g.scanListNames.length; n++) {
    add(`List ${n}`, (g.scanListNames[n - 1] ?? "").trim(), g.scanListEnabled[n - 1] ?? true, (r) => r.scanLists.includes(n));
  }
  if (options.extras) {
    add("Favorites", "", true, (r) => r.favorites);
    add("Skywarn", "", true, (r) => r.skywarn);
    add("On no list", "", true, (r) => r.scanLists.length === 0 && !r.favorites && !r.skywarn);
  }
  return { sections, objects: shown.size };
}

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => entities[c]!);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the page says in its footer, apart from the sheet itself. */
export interface SheetMeta {
  /** what the open image is called */
  label: string;
  /** already formatted, such as the date */
  printedOn: string;
  version: string;
}

const CSS = `
@page { margin: 14mm 12mm; }
* { box-sizing: border-box; }
html { background: #fff; }
body { margin: 0; padding: 12px 16px; font: 12px/1.45 system-ui, "Segoe UI", sans-serif; color: #1a1a1a; background: #fff; }
h1 { font-size: 16px; font-weight: 600; margin: 0 0 2px; }
.sub { color: #555; font-size: 11px; }
.cols { column-count: 2; column-gap: 24px; margin-top: 10px; }
section { break-inside: auto; margin: 0 0 12px; }
h2 { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; margin: 0 0 3px; padding-top: 4px; border-top: 1.5px solid #1a1a1a; break-after: avoid; }
h2 .n { font-weight: 400; color: #555; }
.off { color: #555; font-weight: 400; }
.line { display: flex; gap: 8px; break-inside: avoid; }
.v { flex: none; width: 108px; white-space: nowrap; font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
.t { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.d { flex: none; max-width: 40%; color: #555; font-size: 11px; text-align: right; }
.lock { text-decoration: line-through; }
.none { color: #555; font-style: italic; }
footer { margin-top: 8px; padding-top: 5px; border-top: 0.5px solid #999; color: #555; font-size: 10.5px; display: flex; justify-content: space-between; }
@media (max-width: 520px) { .cols { column-count: 1; } }
`;

/** The whole page as an HTML document, text escaped. Meant for a frame and for printing. */
export function sheetHtml(sheet: Sheet, meta: SheetMeta): string {
  const body = sheet.sections
    .map((s) => {
      const lines = s.lines.length
        ? s.lines
            .map(
              (l) =>
                `<div class="line${l.lockedOut ? " lock" : ""}"><span class="v">${escapeHtml(l.value)}</span><span class="t">${escapeHtml(l.tag)}</span><span class="d">${escapeHtml(l.detail)}</span></div>`,
            )
            .join("")
        : `<div class="none">Nothing on this list.</div>`;
      const name = s.name ? ` ${escapeHtml(s.name)}` : "";
      const off = s.enabled ? "" : ` <span class="off">(off)</span>`;
      return `<section><h2><span>${escapeHtml(s.heading)}${name}${off}</span><span class="n">${plural(s.lines.length, "object")}</span></h2>${lines}</section>`;
    })
    .join("");
  const empty = `<p class="none">Nothing to list with these choices.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scan lists</title><style>${CSS}</style></head><body>
<h1>Scan lists</h1>
<div class="sub">${escapeHtml(meta.label)}. ${plural(sheet.objects, "object")} on ${plural(sheet.sections.length, "list")}. A struck-through line is locked out.</div>
<div class="cols">${body || empty}</div>
<footer><span>Printed ${escapeHtml(meta.printedOn)} from OpenPSR ${escapeHtml(meta.version)}</span></footer>
</body></html>`;
}
