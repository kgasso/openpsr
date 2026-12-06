// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Reading the CSV files that RadioReference.com offers for download, so that their conventional
 * frequencies, trunking sites and talkgroups can be added to an image. The header names below are the
 * ones in sample files the owner supplied (2026-12-06); columns are found by name, in any order, and
 * columns this code does not use are ignored. DOM-free, TypeScript only (the command line does not read
 * them).
 *
 * - Conventional: `Frequency,Input,Tone,Mode,Description,Tag`.
 * - Trunking sites: `RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies`;
 *   a site's frequencies run on in cells past the last header name.
 * - Trunking talkgroups: `Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category` (as reported by others;
 *   not seen in a sample file). The Talkgroup import reads these columns by name already; the Mode column
 *   is only used here, to leave out encrypted or TDMA talkgroups.
 */
import { parseCsv } from "../../shared/csv";
import { CTCSS_TONES, type Conventional, DCS_CODES, FREQ_STEP_HZ } from "./conventional";
import { ScannerImage } from "./image";
import { defaultConventional, defaultTrunkSystem } from "./objects";
import { withSystemType } from "./rules";
import { buildTalkgroupRows, importedTalkgroups, initialMapping, planTalkgroupImport } from "./tgcsv";
import { LCN_COUNT } from "./trunking";

/** Lower case with everything but letters and digits removed. */
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The index of the first header cell whose normalized text is one of `names`, or -1. */
const column = (header: readonly string[], names: readonly string[]): number => header.findIndex((h) => names.includes(norm(h)));

/** Plain printable ASCII, which is all a scanner's name can hold. */
const plain = (s: string): string => s.replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim();

/** "155.370000" or "868.57500" in MHz as Hz, or null; a trailing letter (a control channel mark) is ignored. */
function megahertz(text: string): number | null {
  const m = /^(\d{1,4})(?:\.(\d{0,6}))?[a-z]?$/i.exec(text.trim());
  if (!m) return null;
  const hz = Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0"));
  return hz > 0 ? hz : null;
}

// ------------------------------------------------------------------ conventional

export interface RrChannelOptions {
  /** also add a channel for the Input (repeater input) frequency, its name ending in `i` */
  includeInputs: boolean;
  /** scan lists (1-20) for the new channels */
  scanLists: number[];
  /** leave out a frequency the image already has a channel on */
  skipExisting: boolean;
}

export interface RrChannelRow {
  /** 1-based line in the file */
  line: number;
  /** what will be added: one channel, or two with the repeater input */
  channels: Conventional[];
  /** why the row adds nothing, when it does not */
  skipped?: string;
  warnings: string[];
}

export interface RrChannelRead {
  rows: RrChannelRow[];
  /** problems that stop the whole file (not a RadioReference conventional file) */
  problems: string[];
}

const FM_MODES: Readonly<Record<string, number>> = { AM: 0, FM: 1, FMN: 2, NFM: 2, NBFM: 2, "": 3 };

/** A tone cell: a CTCSS tone has a decimal point, a DCS code is three digits (optionally `D` before, `N` after). */
function toneSquelch(text: string, warnings: string[]): { squelchType: number; squelchValue: number } {
  const none = { squelchType: 0, squelchValue: 0 };
  const t = text.trim().toUpperCase().replace(/\b(PL|CTCSS|DPL|DCS|TONE)\b/g, " ").trim();
  if (t === "" || t === "CSQ" || t === "NONE") return none;
  let m = /^(\d{2,3}\.\d)$/.exec(t.split(/\s+/)[0] ?? "");
  if (m) {
    const tone = Number(m[1]);
    const i = CTCSS_TONES.findIndex((v) => v !== null && Math.abs(v - tone) < 0.05);
    if (i > 0) return { squelchType: 1, squelchValue: i };
    warnings.push(`tone ${m[1]} Hz is not one the scanner has; no tone is set`);
    return none;
  }
  m = /^D?(\d{3})([NI]?)$/.exec(t.split(/\s+/)[0] ?? "");
  if (m) {
    if (m[2] === "I") {
      warnings.push(`DCS ${m[1]} is inverted, which the scanner does not support; no tone is set`);
      return none;
    }
    const i = DCS_CODES.indexOf(m[1]!);
    if (i > 0) return { squelchType: 2, squelchValue: i };
    warnings.push(`DCS ${m[1]} is not a code the scanner has; no tone is set`);
    return none;
  }
  warnings.push(`tone "${text.trim()}" is not understood; no tone is set`);
  return none;
}

/** Reads a RadioReference conventional frequency file. `existingHz` are the frequencies already in the image. */
export function readRrChannels(text: string, options: RrChannelOptions, existingHz: ReadonlySet<number> = new Set()): RrChannelRead {
  const [header = [], ...data] = parseCsv(text);
  const cols = {
    freq: column(header, ["frequency", "frequencyoutput", "output", "freq"]),
    input: column(header, ["input", "frequencyinput", "inputfrequency"]),
    tone: column(header, ["tone", "toneout", "pl", "ctcss", "pltone"]),
    mode: column(header, ["mode"]),
    desc: column(header, ["description", "alphatag", "name"]),
    tag: column(header, ["tag", "servicetag", "service"]),
  };
  if (cols.freq < 0) return { rows: [], problems: ["This is not a RadioReference frequency file: there is no Frequency column."] };

  const seen = new Set<number>();
  const rows = data
    .map((cells, i): RrChannelRow | null => {
      const cell = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
      if (cells.every((v) => v.trim() === "")) return null;
      const row: RrChannelRow = { line: i + 2, channels: [], warnings: [] };
      const hz = megahertz(cell(cols.freq));
      if (hz === null) return { ...row, skipped: `"${cell(cols.freq)}" is not a frequency` };
      if (hz % FREQ_STEP_HZ !== 0) return { ...row, skipped: `${cell(cols.freq)} MHz is not a multiple of ${FREQ_STEP_HZ} Hz, which the scanner needs` };
      const modeText = cell(cols.mode).toUpperCase();
      const mode = FM_MODES[modeText];
      if (mode === undefined) return { ...row, skipped: `mode ${modeText} is not one the scanner can receive` };
      if (options.skipExisting && existingHz.has(hz)) return { ...row, skipped: "the scanner already has a channel on this frequency" };
      if (seen.has(hz)) return { ...row, skipped: "this frequency is repeated in the file" };
      seen.add(hz);

      let name = plain(cell(cols.desc)) || plain(cell(cols.tag));
      if (name === "") name = cell(cols.freq);
      if (name.length > 16) {
        row.warnings.push("name shortened to 16 characters");
        name = name.slice(0, 16).trimEnd();
      }
      const squelch = toneSquelch(cell(cols.tone), row.warnings);
      const base: Conventional = { ...defaultConventional(), mode, ...squelch, scanLists: [...options.scanLists] };
      row.channels.push({ ...base, tag: name, frequencyHz: hz });

      if (options.includeInputs && cell(cols.input) !== "") {
        const inHz = megahertz(cell(cols.input));
        if (inHz === null || inHz % FREQ_STEP_HZ !== 0) row.warnings.push(`input "${cell(cols.input)}" is not a frequency the scanner can use; left out`);
        else if (inHz !== hz && !(options.skipExisting && existingHz.has(inHz)) && !seen.has(inHz)) {
          seen.add(inHz);
          row.channels.push({ ...base, tag: `${name.slice(0, 15).trimEnd()}i`, frequencyHz: inHz });
        }
      }
      return row;
    })
    .filter((r): r is RrChannelRow => r !== null);
  return { rows, problems: [] };
}

/** `data` with the rows' channels added, and the object numbers they took. Throws when the image is full. */
export function addRrChannels(data: Uint8Array, rows: readonly RrChannelRow[]): { image: Uint8Array; added: number[] } {
  const img = new ScannerImage(data);
  const added = rows.flatMap((r) => r.channels).map((c) => img.addConventional(c));
  return { image: img.toBytes(), added };
}

// ------------------------------------------------------------------------- sites

export interface RrSite {
  line: number;
  rfss: string;
  siteDec: string;
  siteHex: string;
  /** the Site NAC cell as written (hex), blank when the file has none */
  nac: string;
  description: string;
  county: string;
  /** in file order, with the control channels the file marks */
  frequencies: Array<{ hz: number; control: boolean }>;
}

export interface RrSitesRead {
  sites: RrSite[];
  problems: string[];
  /** frequencies the scanner cannot use (not on its 625 Hz grid), left out */
  ignored: number;
}

/** Reads a RadioReference trunking sites file. */
export function readRrSites(text: string): RrSitesRead {
  const [header = [], ...data] = parseCsv(text);
  const freq = column(header, ["frequencies", "frequency"]);
  if (freq < 0 || column(header, ["sitedec", "siteid", "site"]) < 0) {
    return { sites: [], problems: ["This is not a RadioReference sites file: it needs Site Dec and Frequencies columns."], ignored: 0 };
  }
  const col = {
    rfss: column(header, ["rfss"]),
    dec: column(header, ["sitedec", "siteid", "site"]),
    hex: column(header, ["sitehex"]),
    nac: column(header, ["sitenac", "nac"]),
    desc: column(header, ["description", "sitename", "name"]),
    county: column(header, ["countyname", "county"]),
  };
  let ignored = 0;
  const sites = data
    .map((cells, i): RrSite | null => {
      if (cells.every((v) => v.trim() === "")) return null;
      const cell = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
      // the first frequency has a header name; the rest follow in cells with none
      const frequencies = cells
        .slice(freq)
        .map((v) => v.trim())
        .filter((v) => v !== "")
        .flatMap((v) => {
          const hz = megahertz(v);
          if (hz === null || hz % FREQ_STEP_HZ !== 0) return (ignored++, []);
          return [{ hz, control: /c$/i.test(v) }];
        });
      return { line: i + 2, rfss: cell(col.rfss), siteDec: cell(col.dec), siteHex: cell(col.hex), nac: cell(col.nac), description: plain(cell(col.desc)), county: plain(cell(col.county)), frequencies };
    })
    .filter((s): s is RrSite => s !== null);
  return { sites, problems: [], ignored };
}

export interface RrSystemFrequencies {
  /** LCN_COUNT entries, 0 for blank */
  frequenciesHz: number[];
  /** frequencies that did not fit in 32, or were repeated */
  dropped: number;
  repeated: number;
}

/**
 * The 32 system frequencies for the chosen sites: control channels first, then the rest in file order,
 * each frequency once. Motorola and P25 systems take them as a list; EDACS and LTR number their channels
 * (LCN) by position, so use one site at a time for those.
 */
export function systemFrequencies(sites: readonly RrSite[]): RrSystemFrequencies {
  const all = sites.flatMap((s) => s.frequencies);
  const ordered = [...all.filter((f) => f.control), ...all.filter((f) => !f.control)].map((f) => f.hz);
  const unique = [...new Set(ordered)];
  const kept = unique.slice(0, LCN_COUNT);
  return { frequenciesHz: [...kept, ...Array<number>(LCN_COUNT - kept.length).fill(0)], dropped: unique.length - kept.length, repeated: ordered.length - unique.length };
}

// ------------------------------------------------------------------- a whole system

export interface RrSystemSpec {
  /** up to 16 characters */
  name: string;
  /** index into SYSTEM_TYPES */
  type: number;
  /** the chosen sites; EDACS and LTR systems should be given one */
  sites: readonly RrSite[];
  /** the talkgroups file's text, if there is one */
  talkgroups?: string;
  filter: RrTalkgroupFilter;
  /** scan list for the talkgroups, 0 for none */
  scanList: number;
}

export interface RrSystemMade {
  image: Uint8Array;
  /** object index of the new system */
  head: number;
  frequencies: RrSystemFrequencies;
  /** talkgroups added */
  added: number;
  /** rows left out by the mode filter, as repeats or empty, and with problems */
  filtered: number;
  repeated: number;
  problems: number;
  /** the talkgroups file has no talkgroup ID column, so none were read */
  noId: boolean;
}

/**
 * A copy of `data` with the system and its talkgroups added. Throws when they do not fit or the
 * scanner's rules refuse them (for example no free objects).
 */
export function makeRrSystem(data: Uint8Array, spec: RrSystemSpec): RrSystemMade {
  const frequencies = systemFrequencies(spec.sites);
  const img = new ScannerImage(data);
  const head = img.addTrunkSystem(withSystemType({ ...defaultTrunkSystem(), tag: spec.name, frequenciesHz: frequencies.frequenciesHz }, spec.type));
  const out: RrSystemMade = { image: new Uint8Array(), head, frequencies, added: 0, filtered: 0, repeated: 0, problems: 0, noId: false };
  const rows = spec.talkgroups ? parseCsv(spec.talkgroups) : [];
  if (rows.length) {
    const start = initialMapping(rows);
    out.noId = !start.mapping.includes("id");
    if (!out.noId) {
      const body = start.header ? rows.slice(1) : rows;
      const exclude = start.header ? body.map((r) => !keepsRrTalkgroup(rows[0]!, r, spec.filter)) : [];
      const built = buildTalkgroupRows(body, start.mapping, { systemType: spec.type }, start.header ? 2 : 1);
      const plan = planTalkgroupImport(built, [], true, exclude);
      out.filtered = plan.filter((p) => p === "filtered").length;
      out.problems = plan.filter((p) => p === "bad").length;
      out.repeated = plan.filter((p) => p === "repeat" || p === "empty").length;
      const tgs = importedTalkgroups(img.defaultTalkgroup(head), built, plan);
      for (const t of tgs) img.addTalkgroup({ ...t, scanLists: spec.scanList ? [spec.scanList] : [] });
      out.added = tgs.length;
    }
  }
  out.image = img.toBytes();
  return out;
}

// ------------------------------------------------------------------- talkgroups

export interface RrTalkgroupFilter {
  /** leave out talkgroups whose mode says they are encrypted (any mode containing E) */
  skipEncrypted: boolean;
  /** leave out TDMA (phase 2) talkgroups (modes starting with T) */
  skipTdma: boolean;
}

/** Whether the header has a Mode column, so that the filter has something to act on. */
export const hasModeColumn = (header: readonly string[]): boolean => column(header, ["mode"]) >= 0;

/** Whether the filter keeps a talkgroup row; rows are kept when there is no Mode column. */
export function keepsRrTalkgroup(header: readonly string[], row: readonly string[], filter: RrTalkgroupFilter): boolean {
  const c = column(header, ["mode"]);
  if (c < 0) return true;
  const mode = (row[c] ?? "").trim().toUpperCase();
  if (filter.skipEncrypted && mode.includes("E")) return false;
  if (filter.skipTdma && mode.startsWith("T")) return false;
  return true;
}

/** The talkgroup file's data rows without the ones the filter leaves out, and how many it left out. */
export function filterRrTalkgroups(header: readonly string[], rows: readonly string[][], filter: RrTalkgroupFilter): { rows: string[][]; skipped: number } {
  const kept = rows.filter((r) => keepsRrTalkgroup(header, r, filter));
  return { rows: kept, skipped: rows.length - kept.length };
}
