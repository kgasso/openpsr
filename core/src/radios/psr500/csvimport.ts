// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One import for channel and talkgroup CSV files, whatever wrote them: OpenPSR's own exports,
 * RadioReference downloads, CHIRP exports or any other table. Each column is mapped to a field (a
 * known format maps itself; other files get a guess from their header names, which the user can
 * change), then each row becomes a change, a deletion or an addition, or is left out with a reason.
 * Both implementations follow the same rules (vectors: csvimport.json).
 *
 * - OpenPSR exports are read strictly, with the rules of csvio.ts and tgcsv.ts: a value the scanner
 *   cannot take is a problem in that row. A row with an object number changes or deletes that object.
 * - Other formats are read leniently: a tone the scanner does not have becomes no tone, with a warning,
 *   and a row in a mode the scanner cannot receive is left out.
 * - CHIRP: the columns of CHIRP's own CSV export (Location, Name, Frequency, Duplex, Offset, Tone,
 *   rToneFreq, cToneFreq, DtcsCode, DtcsPolarity, RxDtcsCode, CrossMode, Mode, TStep, Skip, Power,
 *   Comment and four D-STAR columns), as seen in files the owner exported (2026-12-09). Only what a
 *   receiver uses is read: the frequency, name, mode, the receive tone or code, Skip, and Duplex with
 *   Offset for the repeater input.
 * - RadioReference: the conventional and talkgroup files described in rrimport.ts, in both conventional
 *   layouts.
 */
import { parseCsv } from "../../shared/csv";
import { CTCSS_TONES, type Conventional, DCS_CODES, FREQ_STEP_HZ } from "./conventional";
import { CHANNEL_CSV_COLUMNS, applyChannelRow } from "./csvio";
import { ScannerImage } from "./image";
import { defaultConventional } from "./objects";
import { TALKGROUP_CSV_FIELDS, buildTalkgroupRows, initialMapping as talkgroupInitialMapping, looksLikeHeader as looksLikeTalkgroupHeader, norm, type FieldKey } from "./tgcsv";
import type { Talkgroup } from "./trunking";

export type ImportKind = "channels" | "talkgroups";
export type ImportFormat = "openpsr" | "radioreference" | "chirp" | "custom";

/** The formats, in the order a format menu lists them. */
export const IMPORT_FORMATS: ReadonlyArray<{ id: ImportFormat; label: string }> = [
  { id: "openpsr", label: "OpenPSR export" },
  { id: "radioreference", label: "RadioReference" },
  { id: "chirp", label: "CHIRP" },
  { id: "custom", label: "Other" },
];

export interface ImportField {
  key: string;
  label: string;
  /** Normalized header names (see `norm`) a column is guessed to be this field by. */
  names: readonly string[];
}

const ch = (key: string, label: string, ...names: string[]): ImportField => ({ key, label, names });

/** Channel fields. The keys that csvio.ts reads are its own column names. */
export const CHANNEL_FIELDS: readonly ImportField[] = [
  ch("object", "Object number", "object", "objectnumber"),
  ch("delete", "Delete (yes deletes the object)", "delete"),
  ch("tag", "Name", "tag", "name", "alphatag", "description", "label", "channelname"),
  ch("tag2", "Name, if the Name cell is blank"),
  ch("frequency_mhz", "Frequency", "frequencymhz", "frequency", "freq", "rxfrequency", "rxfreq", "receivefrequency", "output", "frequencyoutput", "mhz"),
  ch("input", "Repeater input frequency", "input", "inputfrequency", "frequencyinput", "txfrequency", "txfreq"),
  ch("mode", "Mode", "mode", "modulation"),
  ch("squelch", "Tone or code (CTCSS, DCS or NAC)", "squelch", "tone", "pl", "ctcss", "dcs", "pltone", "toneout", "tonesquelch", "ploutputtone", "outputtone"),
  ch("delay_s", "Delay (seconds or off)", "delays", "delay"),
  ch("scan_lists", "Scan lists", "scanlists", "scanlist", "lists"),
  ch("lockout", "Lockout (yes or no)", "lockout", "lo", "lockedout"),
  ch("priority", "Priority (yes or no)", "priority", "pri"),
  ch("super_track", "Super Track (yes or no)", "supertrack"),
  ch("digital_agc", "Digital AGC (yes or no)", "digitalagc", "agc"),
  ch("attenuator", "Attenuator (yes or no)", "attenuator", "att"),
  ch("audio_boost", "Audio boost (yes or no)", "audioboost", "boost"),
  ch("backlight", "Backlight (Off, On or Flash)", "backlight", "backlightmode"),
  ch("alarm", "Alarm", "alarm", "alarmtype"),
  ch("led_color", "LED color preset (0 to 7)", "ledcolor", "ledcolour"),
  ch("led_latch", "LED latch (yes or no)", "ledlatch"),
  ch("led_flash", "LED flash (yes or no)", "ledflash"),
  ch("chirp_tone", "CHIRP Tone (tone mode)"),
  ch("chirp_rtone", "CHIRP rToneFreq (transmit tone)", "rtonefreq"),
  ch("chirp_ctone", "CHIRP cToneFreq (receive tone)", "ctonefreq"),
  ch("chirp_dtcs", "CHIRP DtcsCode", "dtcscode"),
  ch("chirp_polarity", "CHIRP DtcsPolarity", "dtcspolarity"),
  ch("chirp_rx_dtcs", "CHIRP RxDtcsCode", "rxdtcscode"),
  ch("chirp_cross", "CHIRP CrossMode", "crossmode"),
  ch("chirp_duplex", "CHIRP Duplex", "duplex"),
  ch("chirp_offset", "CHIRP Offset", "offset"),
  ch("chirp_skip", "CHIRP Skip (S locks the channel out)", "skip"),
];

/** Talkgroup fields: an object number, a delete column, the talkgroup CSV fields, and RadioReference's Mode. */
export const TALKGROUP_FIELDS: readonly ImportField[] = [
  ch("object", "Object number", "object", "objectnumber"),
  ch("delete", "Delete (yes deletes the object)", "delete"),
  ...TALKGROUP_CSV_FIELDS.map((f) => ch(f.key, f.header, ...f.names)),
  ch("rr_mode", "RadioReference Mode (D, A, T, E)"),
];

export const importFields = (kind: ImportKind): readonly ImportField[] => (kind === "channels" ? CHANNEL_FIELDS : TALKGROUP_FIELDS);

// ------------------------------------------------------------------ formats

const hasAll = (header: readonly string[], ...names: string[]): boolean => names.every((n) => header.some((h) => norm(h) === n));

/** The format a file's first row says it is, or custom. */
export function detectFormat(kind: ImportKind, rows: readonly (readonly string[])[]): ImportFormat {
  const h = rows[0] ?? [];
  if (kind === "channels") {
    // the export's own column names, any of them (a file may keep only the columns it changes)
    const named = h.map((c) => c.trim()).filter((c) => c !== "");
    if (named.includes("object") && named.every((c) => c === "delete" || (CHANNEL_CSV_COLUMNS as readonly string[]).includes(c))) return "openpsr";
    if (hasAll(h, "location", "name", "frequency", "duplex", "offset", "tone", "rtonefreq", "ctonefreq")) return "chirp";
    if (hasAll(h, "frequency", "input", "tone", "description")) return "radioreference";
    if (hasAll(h, "frequencyoutput", "frequencyinput", "ploutputtone", "description")) return "radioreference";
    return "custom";
  }
  if (hasAll(h, "talkgroupradioid", "alphatag", "scanlists")) return "openpsr";
  if (hasAll(h, "decimal", "alphatag", "mode")) return "radioreference";
  return "custom";
}

const CHIRP_MAP: Readonly<Record<string, string>> = {
  name: "tag", frequency: "frequency_mhz", duplex: "chirp_duplex", offset: "chirp_offset", tone: "chirp_tone",
  rtonefreq: "chirp_rtone", ctonefreq: "chirp_ctone", dtcscode: "chirp_dtcs", dtcspolarity: "chirp_polarity",
  rxdtcscode: "chirp_rx_dtcs", crossmode: "chirp_cross", mode: "mode", skip: "chirp_skip",
};

/** Each column's field in a known format, by its header name; a field is used once, by the first column naming it. */
function namedMapping(header: readonly string[], fieldOf: (normalized: string, cell: string) => string | null): (string | null)[] {
  const used = new Set<string>();
  return header.map((cell) => {
    const key = fieldOf(norm(cell), cell);
    if (!key || used.has(key)) return null;
    used.add(key);
    return key;
  });
}

/** The guessed field for each column of a custom file, from the fields' header names. */
export function guessImportMapping(kind: ImportKind, header: readonly string[]): (string | null)[] {
  const byName = new Map<string, string>();
  for (const f of importFields(kind)) for (const n of f.names) if (!byName.has(n)) byName.set(n, f.key);
  return namedMapping(header, (n) => byName.get(n) ?? null);
}

/** Whether a custom file's first row reads as a header. */
export function looksLikeImportHeader(kind: ImportKind, row: readonly string[]): boolean {
  if (kind === "talkgroups") return looksLikeTalkgroupHeader(row);
  return guessImportMapping(kind, row).some((k) => k !== null) && !row.some((c) => /^\d+(\.\d+)?$/.test(c.trim()));
}

/** The column mapping, and whether the first row is a header, that a format gives a file. */
export function formatMapping(kind: ImportKind, format: ImportFormat, rows: readonly (readonly string[])[]): { header: boolean; mapping: (string | null)[] } {
  const h = rows[0] ?? [];
  if (format === "custom") {
    if (kind === "talkgroups") {
      if (looksLikeImportHeader(kind, h)) return { header: true, mapping: guessImportMapping(kind, h) };
      return { header: false, mapping: talkgroupInitialMapping(rows).mapping };
    }
    // a header names known fields, or is all text above a row with a frequency in it
    const isFreq = (c: string) => looseFrequency(c).hz !== undefined;
    const header = looksLikeImportHeader(kind, h) || (!h.some((c) => /^\d+(\.\d+)?$/.test(c.trim())) && (rows[1] ?? []).some(isFreq));
    const mapping = header ? guessImportMapping(kind, h) : h.map(() => null as string | null);
    // without a named frequency or name, the first cell of the first data row that reads as a frequency,
    // and the first other text cell
    const data = (header ? rows[1] : rows[0]) ?? [];
    let freq = mapping.indexOf("frequency_mhz");
    let name = mapping.indexOf("tag");
    data.forEach((c, i) => {
      if (i >= mapping.length || mapping[i]) return;
      if (freq < 0 && isFreq(c)) (freq = i), (mapping[i] = "frequency_mhz");
      else if (name < 0 && /[a-z]/i.test(c)) (name = i), (mapping[i] = "tag");
    });
    return { header, mapping };
  }
  if (kind === "channels") {
    if (format === "openpsr") return { header: true, mapping: namedMapping(h, (_, cell) => ((CHANNEL_CSV_COLUMNS as readonly string[]).includes(cell.trim()) || cell.trim() === "delete" ? cell.trim() : null)) };
    if (format === "chirp") return { header: true, mapping: namedMapping(h, (n) => CHIRP_MAP[n] ?? null) };
    // both layouts: Frequency, Input, Tone, or Frequency Output, Frequency Input, PL Output Tone (the
    // tone the repeater sends, which is the one a scanner hears; PL Input Tone is not used)
    const both = { frequency: "frequency_mhz", frequencyoutput: "frequency_mhz", input: "input", frequencyinput: "input", tone: "squelch", ploutputtone: "squelch", mode: "mode" };
    const alpha = h.some((c) => norm(c) === "alphatag");
    const rr: Record<string, string> = alpha ? { ...both, alphatag: "tag", description: "tag2" } : { ...both, description: "tag", tag: "tag2" };
    return { header: true, mapping: namedMapping(h, (n) => rr[n] ?? null) };
  }
  if (format === "openpsr") {
    const byHeader = new Map<string, string>([["object", "object"], ["delete", "delete"], ...TALKGROUP_CSV_FIELDS.map((f) => [norm(f.header), f.key] as [string, string])]);
    return { header: true, mapping: namedMapping(h, (n) => byHeader.get(n) ?? null) };
  }
  const rr: Record<string, string> = { decimal: "id", alphatag: "tag", mode: "rr_mode" };
  return { header: true, mapping: namedMapping(h, (n) => rr[n] ?? null) };
}

// ------------------------------------------------------------------ lenient cells

/**
 * A frequency in MHz, kHz or Hz as Hz. A number with a decimal point, or below 25000, is MHz; a whole
 * number below 25,000,000 is kHz; a larger one is Hz. A trailing letter (RadioReference marks control
 * channels with c) and "MHz" are ignored.
 */
export function looseFrequency(text: string): { hz?: number; error?: string } {
  const t = text.trim().replace(/\s*mhz$/i, "");
  const m = /^(\d+)(?:\.(\d*))?[a-z]?$/i.exec(t);
  if (!m) return { error: `"${text.trim()}" is not a frequency` };
  let hz: number;
  if (m[2] !== undefined || Number(m[1]) < 25_000) {
    const frac = m[2] ?? "";
    if (/[1-9]/.test(frac.slice(6))) return { error: `${t} MHz is not a multiple of ${FREQ_STEP_HZ} Hz` };
    hz = Number(m[1]) * 1_000_000 + Number(frac.slice(0, 6).padEnd(6, "0"));
  } else if (Number(m[1]) < 25_000_000) hz = Number(m[1]) * 1000;
  else hz = Number(m[1]);
  if (hz === 0) return { error: `"${text.trim()}" is not a frequency` };
  if (hz % FREQ_STEP_HZ !== 0) return { error: `${frequencyText(hz)} MHz is not a multiple of ${FREQ_STEP_HZ} Hz, which the scanner needs` };
  return { hz };
}

/** Hz as the MHz text the channel CSV uses. */
export const frequencyText = (hz: number): string => `${Math.floor(hz / 1_000_000)}.${String(hz % 1_000_000).padStart(6, "0")}`;

/** CTCSS tone text as the channel CSV's squelch text, or none with a warning. */
function ctcssText(text: string, warnings: string[]): string {
  const tone = Number(text.trim());
  const i = CTCSS_TONES.findIndex((v) => v !== null && Math.abs(v - tone) < 0.05);
  if (text.trim() !== "" && Number.isFinite(tone) && i > 0) return `ctcss:${CTCSS_TONES[i]!.toFixed(1)}`;
  warnings.push(`tone ${text.trim()} is not one the scanner has; no tone is set`);
  return "none";
}

/** A DCS code as squelch text, or none with a warning; an inverted receive code is refused because the scanner has none. */
function dcsText(code: string, inverted: boolean, warnings: string[]): string {
  const c = code.trim().padStart(3, "0");
  if (inverted) {
    warnings.push(`DCS ${c} is inverted, which the scanner does not support; no tone is set`);
    return "none";
  }
  if (DCS_CODES.indexOf(c) > 0) return `dcs:${c}`;
  warnings.push(`DCS ${code.trim()} is not a code the scanner has; no tone is set`);
  return "none";
}

/**
 * A tone cell as squelch text: the channel CSV's own forms, CTCSS tones (146.2, 146.2 PL), DCS codes
 * (023, D023N, 023I), P25 NACs in hex (293 NAC, NAC 293, $293, 0x293; $F7E, "any NAC", reads as Search), or blank, CSQ and none for no tone. What the scanner cannot use becomes no tone,
 * with a warning.
 */
export function looseSquelch(text: string, warnings: string[]): string {
  const raw = text.trim();
  if (/^(none|search|(ctcss|dcs|nac):.+)$/i.test(raw)) return raw.toLowerCase();
  // a P25 NAC, in hex, named as one: 293 NAC, NAC 293, NAC $293, $293, 0x293. $F7E is P25's "any NAC", which the
  // scanner's Search squelch covers; `nac:f7e` (the form the CSV export writes) still means that stored NAC.
  const nac = /^(?:NAC\s*\$?(?:0X)?([0-9A-F]{1,3})|\$?(?:0X)?([0-9A-F]{1,3})\s*NAC|(?:\$|0X)([0-9A-F]{1,3}))$/.exec(raw.toUpperCase());
  if (nac) {
    const hex = (nac[1] ?? nac[2] ?? nac[3])!;
    return parseInt(hex, 16) === 0xf7e ? "search" : `nac:${hex.toLowerCase()}`;
  }
  const t = raw.toUpperCase().replace(/\b(PL|CTCSS|DPL|DCS|TONE)\b/g, " ").trim();
  if (t === "" || t === "CSQ" || t === "NONE" || t === "OFF") return "none";
  const first = t.split(/\s+/)[0]!;
  if (/^\d{2,3}\.\d+$/.test(first)) return ctcssText(first, warnings);
  const m = /^D?(\d{3})([NI]?)$/.exec(first);
  if (m) return dcsText(m[1]!, m[2] === "I", warnings);
  warnings.push(`tone "${raw}" is not understood; no tone is set`);
  return "none";
}

/** P25 conventional channels are AUTO with a NAC (memory-map.md), so P25 reads as AUTO. */
const LOOSE_MODES: Readonly<Record<string, string>> = { AM: "AM", FM: "FM", NFM: "NFM", FMN: "NFM", NBFM: "NFM", NARROW: "NFM", AUTO: "AUTO", P25: "AUTO" };

/** The modes of a county list's trunked-system frequencies, which belong to a system rather than a channel. */
const TRUNKED_MODE = /^(project 25|motorola|ltr|edacs)/i;

/** A mode cell as one of the scanner's modes, or null when the scanner cannot receive it. */
export function looseMode(text: string): string | null {
  return LOOSE_MODES[text.trim().toUpperCase()] ?? null;
}

/**
 * The receive tone or code of a CHIRP row, as squelch text. Tone is the transmit tone only, so it gives
 * no receive tone unless `txTone`; TSQL receives on cToneFreq; DTCS on DtcsCode; Cross on the part of
 * CrossMode after the arrow (Tone: cToneFreq, DTCS: RxDtcsCode). The second letter of DtcsPolarity is
 * the receive polarity.
 */
export function chirpSquelch(cells: Readonly<Record<string, string>>, txTone: boolean, warnings: string[]): string {
  const get = (k: string) => (cells[k] ?? "").trim();
  const mode = get("chirp_tone").toUpperCase();
  const rxInverted = get("chirp_polarity").toUpperCase()[1] === "R";
  if (mode === "") return "none";
  if (mode === "TONE") return txTone ? ctcssText(get("chirp_rtone"), warnings) : "none";
  if (mode === "TSQL") return ctcssText(get("chirp_ctone"), warnings);
  if (mode === "DTCS") return dcsText(get("chirp_dtcs"), rxInverted, warnings);
  if (mode === "CROSS") {
    const rx = (get("chirp_cross").split("->")[1] ?? "").trim().toUpperCase();
    if (rx === "") return "none";
    if (rx === "TONE") return ctcssText(get("chirp_ctone"), warnings);
    if (rx === "DTCS") return dcsText(get("chirp_rx_dtcs"), rxInverted, warnings);
    warnings.push(`cross mode "${get("chirp_cross")}" is not understood; no tone is set`);
    return "none";
  }
  warnings.push(`tone mode "${get("chirp_tone")}" is not understood; no tone is set`);
  return "none";
}

/** A CHIRP row's repeater input in Hz, from Duplex and Offset, or null for none (simplex, off, or unreadable). */
export function chirpInput(cells: Readonly<Record<string, string>>, hz: number): number | null {
  const duplex = (cells["chirp_duplex"] ?? "").trim().toLowerCase();
  const offset = looseFrequency((cells["chirp_offset"] ?? "").trim() || "0").hz;
  if (duplex === "split") return offset ?? null;
  if (offset === undefined || offset === 0) return null;
  if (duplex === "+") return hz + offset;
  if (duplex === "-") return hz - offset;
  return null;
}

/** Plain printable ASCII with single spaces, which is all a scanner's name can hold. */
const plain = (s: string): string => s.replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------ plans

export interface ImportSettings {
  format: ImportFormat;
  /** whether the first row is a header (and not imported) */
  header: boolean;
  /** the field of each column, null to ignore it */
  mapping: readonly (string | null)[];
  /** leave out added rows that repeat what the scanner has or an earlier row added */
  skipRepeats: boolean;
  /** channels: also add each row's repeater input as a channel, its name ending in i */
  inputs: boolean;
  /** channels: use CHIRP's transmit-only tone (Tone) as the receive tone */
  txTone: boolean;
  /** the scan list for added rows with no scan lists cell: null keeps the default, 0 is none, 1 to 20 */
  scanList: number | null;
  /** talkgroups: leave out rows whose RadioReference Mode contains E (encrypted), and TDMA rows (T: P25 Phase 2, which the scanner cannot decode); both on by default */
  skipEncrypted: boolean;
  skipTdma: boolean;
}

/** The settings a file starts with: its detected format's mapping, and the usual options for that format. */
export function startSettings(kind: ImportKind, rows: readonly (readonly string[])[], format: ImportFormat = detectFormat(kind, rows)): ImportSettings {
  return { format, ...formatMapping(kind, format, rows), skipRepeats: format !== "openpsr", inputs: false, txTone: false, scanList: null, skipEncrypted: true, skipTdma: true };
}

export type RowAction = "change" | "delete" | "add" | "skip" | "bad";

export interface PlannedRow {
  /** 1-based line in the file */
  line: number;
  action: RowAction;
  /** the object a change or deletion acts on, or that an addition made */
  object: number | null;
  /** why a skipped row is left out */
  reason: string | null;
  errors: string[];
  warnings: string[];
  /** channels: the channel as changed or added, then a repeater input channel when one is added */
  channels: Conventional[];
  /** talkgroups: the talkgroup as changed or added */
  talkgroup: Talkgroup | null;
}

export interface ImportPlan {
  rows: PlannedRow[];
  /** the image with every good row applied; null when nothing would change */
  image: Uint8Array | null;
  /** object numbers: changed (and really different), named but already as written, deleted, added */
  changed: number[];
  unchanged: number[];
  deleted: number[];
  added: number[];
}

const YES = new Set(["yes", "y", "true", "1", "on", "x"]);
const NO = new Set(["no", "n", "false", "0", "off", ""]);

function rowCells(cells: readonly string[], mapping: readonly (string | null)[]): Record<string, string> {
  const out: Record<string, string> = {};
  mapping.forEach((key, c) => {
    if (key && out[key] === undefined) out[key] = (cells[c] ?? "").trim();
  });
  return out;
}

/** The object number and delete cells shared by both kinds; sets errors on `row`. */
function objectAndDelete(cells: Readonly<Record<string, string>>, row: PlannedRow, seen: Set<number>): { n: number | null; remove: boolean } {
  const wanted = (cells["delete"] ?? "").toLowerCase();
  const remove = YES.has(wanted);
  if (!remove && !NO.has(wanted)) row.errors.push(`delete: expected yes/no, got "${cells["delete"]}"`);
  const object = cells["object"] ?? "";
  if (object === "") {
    if (remove) row.errors.push("a row to delete needs its object number");
    return { n: null, remove };
  }
  if (!/^\d+$/.test(object)) {
    row.errors.push(`bad object number "${object}"`);
    return { n: null, remove };
  }
  const n = Number(object);
  if (seen.has(n)) row.errors.push(`object ${n} appears twice`);
  seen.add(n);
  return { n, remove };
}

const newRow = (line: number): PlannedRow => ({ line, action: "add", object: null, reason: null, errors: [], warnings: [], channels: [], talkgroup: null });
const isBlank = (cells: readonly string[]) => cells.every((c) => c.trim() === "");
const squelchKey = (c: Conventional) => `${c.frequencyHz}:${c.squelchType}:${c.squelchValue}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a channel CSV would do to `data`, with the image it makes. `data` is not changed. */
export function planChannelCsv(data: Uint8Array, rows: readonly (readonly string[])[], s: ImportSettings): ImportPlan {
  const work = new ScannerImage(Uint8Array.from(data));
  const strict = s.format === "openpsr";
  const first = s.header ? 2 : 1;
  const out: ImportPlan = { rows: [], image: null, changed: [], unchanged: [], deleted: [], added: [] };
  const seen = new Set<number>();
  const adds: Array<{ row: PlannedRow; cells: Record<string, string>; input: number | null }> = [];

  (s.header ? rows.slice(1) : rows).forEach((raw, i) => {
    if (isBlank(raw)) return;
    const row = newRow(first + i);
    out.rows.push(row);
    const cells = rowCells(raw, s.mapping);
    const { n, remove } = objectAndDelete(cells, row, seen);
    const csv: Record<string, string> = {};
    for (const k of CHANNEL_CSV_COLUMNS) if (k !== "object" && cells[k] !== undefined) csv[k] = cells[k]!;

    let input: number | null = null;
    if (!strict) {
      if (csv["frequency_mhz"]) {
        const f = looseFrequency(csv["frequency_mhz"]);
        if (f.hz === undefined) row.errors.push(`Frequency: ${f.error}`);
        else {
          csv["frequency_mhz"] = frequencyText(f.hz);
          if (cells["input"]) {
            // RadioReference writes no input as 0.00000
            if (!/^0*(\.0*)?$/.test(cells["input"])) {
              const g = looseFrequency(cells["input"]);
              if (g.hz === undefined) row.warnings.push(`input "${cells["input"]}" is not a frequency the scanner can use; left out`);
              else input = g.hz;
            }
          } else if (cells["chirp_duplex"] !== undefined) input = chirpInput(cells, f.hz);
          if (input === f.hz) input = null;
        }
      }
      if (csv["mode"]) {
        const m = looseMode(csv["mode"]);
        if (m === null) {
          row.action = "skip";
          row.reason = TRUNKED_MODE.test(csv["mode"])
            ? `mode ${csv["mode"]} is a trunked system's frequency; make the system from its sites file with Import CSV on the Trunking tab`
            : `mode ${csv["mode"]} is not one the scanner can receive`;
        } else csv["mode"] = m;
      }
      if (cells["chirp_tone"] !== undefined) csv["squelch"] = chirpSquelch(cells, s.txTone, row.warnings);
      else if (csv["squelch"] !== undefined) csv["squelch"] = looseSquelch(csv["squelch"], row.warnings);
      if (csv["squelch"] === "") delete csv["squelch"];
      const skip = (cells["chirp_skip"] ?? "").toUpperCase();
      if (skip === "S") csv["lockout"] = "yes";
      else if (skip !== "") row.warnings.push(`Skip ${skip} is not used; only S locks a channel out`);
      let name = plain(cells["tag"] ?? "") || plain(cells["tag2"] ?? "");
      if (name.length > 16) {
        row.warnings.push("name shortened to 16 characters");
        name = name.slice(0, 16).trimEnd();
      }
      if (name !== "") csv["tag"] = name;
      else delete csv["tag"];
    } else if (!csv["tag"] && cells["tag2"]) csv["tag"] = cells["tag2"];

    if (row.errors.length) return void (row.action = "bad");
    if (row.action === "skip") return;
    if (n !== null) {
      try {
        if (remove) {
          work.deleteConventional(n);
          Object.assign(row, { action: "delete", object: n });
          out.deleted.push(n);
        } else {
          const before = work.getConventional(n);
          const after = applyChannelRow(before, csv);
          work.setConventional(n, after);
          Object.assign(row, { action: "change", object: n, channels: [after] });
          (JSON.stringify(before) === JSON.stringify(after) ? out.unchanged : out.changed).push(n);
        }
      } catch (e) {
        Object.assign(row, { action: "bad", errors: [...row.errors, message(e)] });
      }
      return;
    }
    if (!csv["frequency_mhz"]) return void Object.assign(row, { action: "bad", errors: ["a new channel needs a frequency"] });
    if (!strict && !csv["tag"]) csv["tag"] = csv["frequency_mhz"].replace(/0+$/, "").replace(/\.$/, "");
    if (s.scanList !== null && !csv["scan_lists"]) csv["scan_lists"] = s.scanList ? String(s.scanList) : "-";
    adds.push({ row, cells: csv, input: s.inputs ? input : null });
  });

  // after the file's own changes and deletions, so that a deleted channel can be added again
  const have = new Set(work.conventionalObjects().map(([, c]) => squelchKey(c)));
  for (const { row, cells, input } of adds) {
    try {
      const rec = applyChannelRow(defaultConventional(), cells);
      const recs = [rec];
      if (input !== null) recs.push({ ...rec, tag: `${rec.tag.slice(0, 15).trimEnd()}i`, frequencyHz: input });
      if (s.skipRepeats && have.has(squelchKey(rec))) {
        Object.assign(row, { action: "skip", reason: "the scanner already has a channel on this frequency with this tone, or an earlier row adds one" });
        continue;
      }
      const keep = recs.filter((c, j) => j === 0 || !s.skipRepeats || !have.has(squelchKey(c)));
      if (keep.length < recs.length) row.warnings.push("the repeater input is already there; left out");
      const made = keep.map((c) => work.addConventional(c));
      keep.forEach((c) => have.add(squelchKey(c)));
      Object.assign(row, { action: "add", object: made[0]!, channels: keep });
      out.added.push(...made);
    } catch (e) {
      Object.assign(row, { action: "bad", errors: [...row.errors, message(e)] });
    }
  }
  for (const r of out.rows) if (r.action === "skip") r.warnings = []; // a row that is left out needs no notes
  if (out.changed.length || out.deleted.length || out.added.length) out.image = work.toBytes();
  return out;
}

/** `row` with its RadioReference LTR decimal ID (AHHUUU) as "A-HH-UUU", or as it was when it is not one. */
export function withLtrId(row: readonly string[], column: number): readonly string[] {
  const text = (row[column] ?? "").trim();
  if (!/^\d{1,6}$/.test(text)) return row;
  const n = Number(text);
  const out = [...row];
  out[column] = `${Math.floor(n / 100_000)}-${Math.floor(n / 1000) % 100}-${n % 1000}`;
  return out;
}

/**
 * How many of a talkgroup file's rows carry a RadioReference Mode, and how many of those are TDMA (Mode
 * starts with T: P25 Phase 2, which the scanners cannot decode) or encrypted (contains E).
 */
export function modeCounts(rows: readonly (readonly string[])[], s: Pick<ImportSettings, "header" | "mapping">): { total: number; tdma: number; encrypted: number } {
  const column = s.mapping.indexOf("rr_mode");
  const out = { total: 0, tdma: 0, encrypted: 0 };
  if (column < 0) return out;
  for (const row of s.header ? rows.slice(1) : rows) {
    const mode = (row[column] ?? "").trim().toUpperCase();
    if (mode === "") continue;
    out.total++;
    if (mode.startsWith("T")) out.tdma++;
    if (mode.includes("E")) out.encrypted++;
  }
  return out;
}

const TALKGROUP_KEYS = new Set<string>(TALKGROUP_CSV_FIELDS.map((f) => f.key));

/** What a talkgroup CSV would do to the system whose head object is `system`, with the image it makes. */
export function planTalkgroupCsv(data: Uint8Array, system: number, rows: readonly (readonly string[])[], s: ImportSettings): ImportPlan {
  const work = new ScannerImage(Uint8Array.from(data));
  const systemType = work.getTrunkSystem(system).systemType;
  const first = s.header ? 2 : 1;
  const out: ImportPlan = { rows: [], image: null, changed: [], unchanged: [], deleted: [], added: [] };
  const mine = new Set(work.talkgroups().filter((i) => work.getTalkgroup(i).systemIndex === system));
  const seen = new Set<number>();
  // RadioReference writes an LTR talkgroup as one decimal number with area, home repeater and user run
  // together (1050 is home repeater 1, user 50; 19001 is home repeater 19, user 1); the scanner's own
  // ID is the packed form, so the digits are split and read as A-HH-UUU
  const idColumn = s.mapping.indexOf("id");
  const body = (s.header ? rows.slice(1) : rows).map((r) => (systemType === 6 && s.format === "radioreference" && idColumn >= 0 ? withLtrId(r, idColumn) : r));
  const tgMapping = s.mapping.map((k) => (k && TALKGROUP_KEYS.has(k) ? (k as FieldKey) : null));
  const built = buildTalkgroupRows(body, tgMapping, { systemType }, first);
  const adds: Array<{ row: PlannedRow; patch: Partial<Talkgroup> }> = [];

  body.forEach((raw, i) => {
    if (isBlank(raw)) return;
    const b = built[i]!;
    const row: PlannedRow = { ...newRow(b.line), errors: [...b.errors], warnings: [...b.warnings] };
    out.rows.push(row);
    const cells = rowCells(raw, s.mapping);
    const { n, remove } = objectAndDelete(cells, row, seen);
    const mode = (cells["rr_mode"] ?? "").toUpperCase();
    if (s.skipEncrypted && mode.includes("E")) Object.assign(row, { action: "skip", reason: `encrypted (Mode ${mode})` });
    else if (s.skipTdma && mode.startsWith("T")) Object.assign(row, { action: "skip", reason: `TDMA (Mode ${mode})` });
    if (row.action === "skip") return;
    if (row.errors.length) return void (row.action = "bad");
    const patch: Partial<Talkgroup> = { ...b.patch };
    if (n !== null) {
      if (!mine.has(n)) {
        row.action = "bad";
        row.errors.push(`object ${n} is not a talkgroup of this system; set the Object column to be ignored to add the row as a new talkgroup`);
        return;
      }
      if (remove) {
        work.deleteTalkgroup(n);
        Object.assign(row, { action: "delete", object: n });
        out.deleted.push(n);
        return;
      }
      try {
        const before = work.getTalkgroup(n);
        const after: Talkgroup = { ...before, ...patch, systemIndex: system, scanLists: [...(patch.scanLists ?? before.scanLists)] };
        work.setTalkgroup(n, after);
        Object.assign(row, { action: "change", object: n, talkgroup: after });
        (JSON.stringify(before) === JSON.stringify(work.getTalkgroup(n)) ? out.unchanged : out.changed).push(n);
      } catch (e) {
        Object.assign(row, { action: "bad", errors: [...row.errors, message(e)] });
      }
      return;
    }
    if (patch.wildcard === undefined) return void Object.assign(row, { action: "bad", errors: ["a new talkgroup needs an ID"] });
    if (s.scanList !== null && patch.scanLists === undefined) Object.assign(patch, { scanLists: s.scanList ? [s.scanList] : [], favorites: false, skywarn: false });
    adds.push({ row, patch });
  });

  // after the file's own changes and deletions, so that a deleted talkgroup can be added again
  const here = work.talkgroups().map((i) => work.getTalkgroup(i)).filter((t) => t.systemIndex === system);
  const ids = new Set(here.filter((t) => !t.wildcard).map((t) => t.talkgroupId));
  let wildcard = here.some((t) => t.wildcard);
  for (const { row, patch } of adds) {
    if (s.skipRepeats) {
      if (patch.wildcard ? wildcard : ids.has(patch.talkgroupId!)) {
        Object.assign(row, { action: "skip", reason: patch.wildcard ? "this system already has a wildcard, or an earlier row adds one" : `this system already has ID ${patch.talkgroupId}, or an earlier row adds it` });
        continue;
      }
      if (patch.wildcard) wildcard = true;
      else ids.add(patch.talkgroupId!);
    }
    try {
      const base = work.defaultTalkgroup(system);
      const tg: Talkgroup = { ...base, ...patch, systemIndex: system, scanLists: [...(patch.scanLists ?? base.scanLists)] };
      const made = work.addTalkgroup(tg);
      Object.assign(row, { action: "add", object: made, talkgroup: work.getTalkgroup(made) });
      out.added.push(made);
    } catch (e) {
      Object.assign(row, { action: "bad", errors: [...row.errors, message(e)] });
    }
  }
  for (const r of out.rows) if (r.action === "skip") r.warnings = []; // a row that is left out needs no notes
  if (out.changed.length || out.deleted.length || out.added.length) out.image = work.toBytes();
  return out;
}

/** Reads CSV text into rows (any delimiter the CSV reader accepts). */
export const importRows = (text: string): string[][] => parseCsv(text);
