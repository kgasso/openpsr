// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Reading the CSV files that RadioReference.com offers for download. The header names below are the
 * ones in sample files the owner supplied (2026-12-06); columns are found by name, in any order, and
 * columns this code does not use are ignored. Both implementations follow the same rules (Python:
 * rrimport.py).
 *
 * - Conventional: `Frequency,Input,Tone,Mode,Description,Tag`. Read by the CSV import (csvimport.ts).
 *   A second layout, `Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,
 *   PL Output Tone,PL Input Tone,Mode,Class Station Code,Tag`, is read too, and the older one still is; the
 *   owner imported a real download in the newer layout, with a P25 channel and its NAC, and tried it on a
 *   scanner (2026-12-10).
 * - Trunking sites: `RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies`;
 *   a site's frequencies run on in cells past the last header name. Read here, to make a system.
 * - Trunking talkgroups: `Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category`, with cells quoted. Read by
 *   the CSV import; its Mode column can leave out encrypted or TDMA talkgroups.
 */
import { CsvTextError, parseCsv } from "../../shared/csv";
import { FREQ_STEP_HZ } from "./conventional";
import { planTalkgroupCsv, startSettings } from "./csvimport";
import { ScannerImage } from "./image";
import { defaultTrunkSystem } from "./objects";
import { withSystemType } from "./rules";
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
  /**
   * In file order, with the control channels the file marks. An entry with `hz` 0 is a blank: the file
   * gave 0.000000 or a frequency the scanner cannot use. It keeps the position, which EDACS and LTR
   * need (their channels are numbered by position); `systemFrequencies` leaves blanks out.
   */
  frequencies: Array<{ hz: number; control: boolean }>;
}

/** How many of a site's frequencies the scanner can use. */
export const usableFrequencies = (site: RrSite): number => site.frequencies.filter((f) => f.hz > 0).length;

export interface RrSitesRead {
  sites: RrSite[];
  problems: string[];
  /** frequencies the scanner cannot use (not on its 625 Hz grid), left blank */
  ignored: number;
}

/** Whether a header is a RadioReference sites file's. */
export const isRrSitesFile = (header: readonly string[]): boolean => column(header, ["frequencies", "frequency"]) >= 0 && column(header, ["sitedec", "siteid", "site"]) >= 0;

/** Reads a RadioReference trunking sites file. */
export function readRrSites(text: string): RrSitesRead {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (e) {
    if (e instanceof CsvTextError) return { sites: [], problems: [e.message], ignored: 0 };
    throw e;
  }
  const [header = [], ...data] = rows;
  const freq = column(header, ["frequencies", "frequency"]);
  if (!isRrSitesFile(header)) {
    return { sites: [], problems: ["This is not a RadioReference sites file: it needs Site Dec and Frequencies columns."], ignored: 0 };
  }
  const col = {
    rfss: column(header, ["rfss", "region"]),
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
        .map((v) => {
          const hz = megahertz(v);
          if (hz !== null && hz % FREQ_STEP_HZ === 0) return { hz, control: /c$/i.test(v) };
          if (!/^0*(\.0*)?[a-z]?$/i.test(v)) ignored++; // an explicit 0.000000 is a blank LCN, not a problem
          return { hz: 0, control: false };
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
 * (LCN) by position, so they use `lcnFrequencies` for one site instead.
 */
export function systemFrequencies(sites: readonly RrSite[]): RrSystemFrequencies {
  const all = sites.flatMap((s) => s.frequencies).filter((f) => f.hz > 0);
  const ordered = [...all.filter((f) => f.control), ...all.filter((f) => !f.control)].map((f) => f.hz);
  const unique = [...new Set(ordered)];
  const kept = unique.slice(0, LCN_COUNT);
  return { frequenciesHz: [...kept, ...Array<number>(LCN_COUNT - kept.length).fill(0)], dropped: unique.length - kept.length, repeated: ordered.length - unique.length };
}

/**
 * One site's frequencies for an EDACS or LTR system: in file order, each at its own LCN (position 1 is
 * LCN 1), blanks kept, nothing moved or dropped except what is past LCN 32. The file's order is taken
 * to be the LCN order.
 */
export function lcnFrequencies(site: RrSite): RrSystemFrequencies {
  const all = site.frequencies.map((f) => f.hz);
  const kept = all.slice(0, LCN_COUNT);
  return { frequenciesHz: [...kept, ...Array<number>(LCN_COUNT - kept.length).fill(0)], dropped: all.slice(LCN_COUNT).filter((hz) => hz > 0).length, repeated: 0 };
}

/** Whether the file marks any frequency as a control channel (a trailing c). */
export const hasControlMarks = (sites: readonly RrSite[]): boolean => sites.some((s) => s.frequencies.some((f) => f.control));

/**
 * The default name of one system made from several sites: their county when they share one, else the
 * first site's description (or county), cut to 16 characters.
 */
export function combinedSystemName(sites: readonly RrSite[]): string {
  const first = sites[0];
  if (!first) return "";
  if (sites.length > 1 && first.county && sites.every((s) => s.county === first.county)) return first.county.slice(0, 16).trimEnd();
  return (first.description || first.county).slice(0, 16).trimEnd();
}

/** EDACS (type 4, 5) and LTR (6) number their channels by position. */
export const usesLcnPositions = (type: number): boolean => type >= 4;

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
  /** the first problem a talkgroup row had, if any, to tell a full image from a bad row */
  firstProblem?: string;
}

/**
 * A copy of `data` with the system and its talkgroups added. Throws when they do not fit or the
 * scanner's rules refuse them (for example no free objects).
 */
export function makeRrSystem(data: Uint8Array, spec: RrSystemSpec): RrSystemMade {
  const frequencies = usesLcnPositions(spec.type) && spec.sites[0] ? lcnFrequencies(spec.sites[0]) : systemFrequencies(spec.sites);
  const img = new ScannerImage(data);
  const head = img.addTrunkSystem(withSystemType({ ...defaultTrunkSystem(), tag: spec.name, frequenciesHz: frequencies.frequenciesHz }, spec.type));
  const out: RrSystemMade = { image: new Uint8Array(), head, frequencies, added: 0, filtered: 0, repeated: 0, problems: 0, noId: false };
  let image = img.toBytes();
  const rows = spec.talkgroups ? parseCsv(spec.talkgroups) : [];
  if (rows.length) {
    const settings = { ...startSettings("talkgroups", rows), skipRepeats: true, ...spec.filter, scanList: spec.scanList };
    out.noId = !settings.mapping.includes("id");
    if (!out.noId) {
      const plan = planTalkgroupCsv(image, head, rows, settings);
      const skips = plan.rows.filter((r) => r.action === "skip");
      out.filtered = skips.filter((r) => /^(encrypted|TDMA)/.test(r.reason ?? "")).length;
      out.repeated = skips.length - out.filtered;
      const bad = plan.rows.filter((r) => r.action === "bad");
      out.problems = bad.length;
      out.firstProblem = bad.flatMap((r) => r.errors).find((e) => /no free object/i.test(e)) ?? bad[0]?.errors[0];
      out.added = plan.added.length;
      if (plan.image) image = plan.image;
    }
  }
  out.image = image;
  return out;
}

// ------------------------------------------------------------- one system per site

/** Unique system names of at most 16 characters, from the sites' descriptions (or counties, or numbers). */
export function siteSystemNames(sites: readonly RrSite[]): string[] {
  const base = sites.map((s) => (s.description || s.county || `Site ${s.siteDec}`).slice(0, 16).trimEnd());
  const count = new Map<string, number>();
  for (const n of base) count.set(n.toLowerCase(), (count.get(n.toLowerCase()) ?? 0) + 1);
  return base.map((n, i) => {
    if (count.get(n.toLowerCase()) === 1) return n;
    const tail = ` ${sites[i]!.rfss ? `${sites[i]!.rfss}.` : ""}${sites[i]!.siteDec}`;
    return `${(sites[i]!.description || sites[i]!.county).slice(0, 16 - tail.length).trimEnd()}${tail}`;
  });
}

export interface RrSystemsSpec extends Omit<RrSystemSpec, "name" | "sites"> {
  /** each site becomes its own system, named from its description */
  sites: readonly RrSite[];
  /** give the talkgroups to every system, or to the first only */
  talkgroupsTo: "all" | "first";
}

export interface RrSystemsMade {
  image: Uint8Array;
  /** object index and name of each new system, in site order */
  heads: number[];
  names: string[];
  frequencies: RrSystemFrequencies[];
  /** talkgroups added, in all */
  added: number;
  filtered: number;
  repeated: number;
  problems: number;
  noId: boolean;
}

/**
 * A copy of `data` with one system for each site, and the talkgroups in every system or the first. Throws
 * when they do not fit: the scanner holds 1852 objects in all, so a big talkgroup list fits in a few
 * systems at most.
 */
export function makeRrSystems(data: Uint8Array, spec: RrSystemsSpec): RrSystemsMade {
  const names = siteSystemNames(spec.sites);
  let image = data;
  const out: RrSystemsMade = { image, heads: [], names, frequencies: [], added: 0, filtered: 0, repeated: 0, problems: 0, noId: false };
  spec.sites.forEach((site, i) => {
    const withTalkgroups = spec.talkgroupsTo === "all" || i === 0;
    let made: RrSystemMade;
    try {
      made = makeRrSystem(image, { ...spec, name: names[i]!, sites: [site], talkgroups: withTalkgroups ? spec.talkgroups : undefined });
    } catch (e) {
      throw new Error(`Out of room at system ${i + 1} of ${spec.sites.length} (${names[i]}): ${(e as Error).message} The scanner holds 1852 objects in all; choose fewer sites, or give the talkgroups to the first system only.`);
    }
    if (withTalkgroups && /no free object/i.test(made.firstProblem ?? "")) {
      throw new Error(`Out of room at system ${i + 1} of ${spec.sites.length} (${names[i]}): the talkgroups do not fit. The scanner holds 1852 objects in all; choose fewer sites, or give the talkgroups to the first system only.`);
    }
    image = made.image;
    out.heads.push(made.head);
    out.frequencies.push(made.frequencies);
    out.added += made.added;
    if (i === 0) Object.assign(out, { filtered: made.filtered, repeated: made.repeated, problems: made.problems, noId: made.noId }); // the same for every system
  });
  out.image = image;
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
