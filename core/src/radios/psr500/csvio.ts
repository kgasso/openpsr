// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * CSV export and import of conventional channels. Both implementations read and write the same files
 * (vectors: csvio.json).
 *
 * Export writes every field the codec knows. Import is sparse: a blank cell leaves that setting alone.
 * A row with an `object` number changes that channel, or deletes it when an added `delete` column says
 * yes; a row with a blank `object` adds a channel. Nothing is changed unless every row is good.
 */
import { parseCsv } from "../../shared/csv";
import {
  ALARMS,
  BACKLIGHT,
  CTCSS_TONES,
  type Conventional,
  DCS_CODES,
  FREQ_STEP_HZ,
  MODES,
} from "./conventional";
import { ScannerImage } from "./image";
import { defaultConventional } from "./objects";

export const CHANNEL_CSV_COLUMNS = [
  "object", "tag", "frequency_mhz", "mode", "squelch", "super_track", "delay_s", "priority", "digital_agc",
  "attenuator", "backlight", "lockout", "audio_boost", "alarm", "led_color", "led_latch", "led_flash", "scan_lists",
] as const;

/** Accepted on import only. */
const DELETE_COLUMN = "delete";

export class ChannelCsvError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
    this.name = "ChannelCsvError";
  }
}

// ----------------------------------------------------------------- formatting

const yn = (v: boolean) => (v ? "yes" : "no");
const freqText = (hz: number) => `${Math.floor(hz / 1_000_000)}.${String(hz % 1_000_000).padStart(6, "0")}`;

function squelchCell(rec: Conventional): string {
  const t = rec.squelchType;
  const v = rec.squelchValue;
  if (t === 0) return "none";
  if (t === 4) return "search";
  if (t === 1) return v === 0 ? "ctcss:srch" : v < CTCSS_TONES.length ? `ctcss:${CTCSS_TONES[v]!.toFixed(1)}` : `ctcss:#${v}`;
  if (t === 2) return v === 0 ? "dcs:srch" : v < DCS_CODES.length ? `dcs:${DCS_CODES[v]}` : `dcs:#${v}`;
  if (t === 3) return `nac:${v.toString(16).toUpperCase().padStart(3, "0")}`;
  return `type${t}:#${v}`;
}

function listsCell(rec: Conventional): string {
  const items = [...rec.scanLists].sort((a, b) => a - b).map(String);
  if (rec.favorites) items.push("fav");
  if (rec.skywarn) items.push("sky");
  return items.length ? items.join(" ") : "-";
}

function channelCells(n: number, r: Conventional): string[] {
  return [
    String(n), r.tag, freqText(r.frequencyHz), MODES[r.mode]!, squelchCell(r), yn(r.superTrack),
    r.delayEnabled ? String(r.delayTenths / 10) : "off", yn(r.priority), yn(r.digitalAgc), yn(r.attenuator),
    BACKLIGHT[r.backlight] ?? `#${r.backlight}`, yn(r.lockout), yn(r.audioBoost), ALARMS[r.alarm]!,
    String(r.ledColor), yn(r.ledLatch), yn(r.ledFlash), listsCell(r),
  ];
}

/** The header and one row per conventional channel. */
export function channelCsvRows(data: Uint8Array): string[][] {
  const img = new ScannerImage(data);
  return [[...CHANNEL_CSV_COLUMNS], ...img.conventionalObjects().map(([n, r]) => channelCells(n, r))];
}

// -------------------------------------------------------------------- parsing

function yesNo(s: string): boolean {
  const v = s.trim().toLowerCase();
  if (["yes", "y", "true", "1", "on", "x"].includes(v)) return true;
  if (["no", "n", "false", "0", "off"].includes(v)) return false;
  throw new Error(`expected yes/no, got "${s}"`);
}

/** The index of `s` in `names`; `#N` picks a raw value, so that values without a name round-trip. */
function choice(s: string, names: readonly string[], what: string, spare = 0): number {
  const v = s.trim().toLowerCase();
  const i = names.findIndex((n) => n.toLowerCase() === v);
  if (i >= 0) return i;
  const raw = /^#(\d+)$/.exec(v);
  if (raw && Number(raw[1]) < names.length + spare) return Number(raw[1]);
  throw new Error(`unknown ${what} "${s}" (expected one of ${names.join(", ")})`);
}

function ledPreset(s: string): number {
  const v = s.trim();
  if (/^\d+$/.test(v) && Number(v) < 8) return Number(v);
  throw new Error(`bad LED color "${s}" (a preset number, 0 to 7)`);
}

function frequency(s: string): number {
  const m = /^\+?(\d*)(?:\.(\d*))?$/.exec(s.trim());
  if (!m || (!m[1] && !m[2])) throw new Error(`bad frequency "${s}"`);
  const frac = m[2] ?? "";
  const hz = Number(m[1] || "0") * 1_000_000 + Number(frac.slice(0, 6).padEnd(6, "0"));
  if (/[1-9]/.test(frac.slice(6)) || hz % FREQ_STEP_HZ !== 0) throw new Error(`frequency "${s}" MHz is not a multiple of ${FREQ_STEP_HZ} Hz`);
  return hz;
}

function squelch(s: string): { squelchType: number; squelchValue: number } {
  const v = s.trim().toLowerCase();
  const is = (squelchType: number, squelchValue: number) => ({ squelchType, squelchValue });
  if (v === "none") return is(0, 0);
  if (v === "search") return is(4, 0);
  const m = /^(ctcss|dcs|nac):(.+)$/.exec(v);
  if (!m) throw new Error(`bad squelch "${s}" (none, search, ctcss:146.2, ctcss:srch, ctcss:#24, dcs:srch, dcs:023, nac:293)`);
  const [kind, arg] = [m[1]!, m[2]!];
  if (kind === "nac") {
    if (!/^(0x)?[0-9a-f]+$/.test(arg)) throw new Error(`bad NAC "${arg}" (hex)`);
    const nac = parseInt(arg, 16);
    if (nac > 0xfff) throw new Error(`NAC "${arg}" must be 12-bit (000..FFF)`);
    return is(3, nac);
  }
  const type = kind === "ctcss" ? 1 : 2;
  if (arg === "srch") return is(type, 0);
  if (arg.startsWith("#")) {
    if (!/^#\d+$/.test(arg)) throw new Error(`bad squelch index "${arg}"`);
    const at = Number(arg.slice(1));
    const last = (type === 1 ? CTCSS_TONES : DCS_CODES).length - 1;
    if (at > last) throw new Error(`squelch index "${arg}" is past the end of the ${type === 1 ? "CTCSS" : "DCS"} list (#0 to #${last})`);
    return is(type, at);
  }
  if (kind === "dcs") {
    const i = DCS_CODES.indexOf(arg);
    if (i < 0) throw new Error(`"${arg}" is not in the DCS code list`);
    return is(2, i);
  }
  const tone = /^\d+(\.\d*)?$/.test(arg) ? Number(arg) : NaN;
  if (Number.isNaN(tone)) throw new Error(`bad CTCSS tone "${arg}"`);
  const i = CTCSS_TONES.findIndex((t) => t !== null && Math.abs(t - tone) < 0.005);
  if (i < 0) throw new Error(`${arg} Hz is not in the CTCSS tone list`);
  return is(1, i);
}

function delay(s: string): { delayEnabled: boolean; delayTenths?: number } {
  const v = s.trim().toLowerCase();
  if (v === "off" || v === "no") return { delayEnabled: false };
  const secs = /^(\d+(\.\d*)?|\.\d+)$/.test(v) ? Number(v) : NaN;
  if (Number.isNaN(secs)) throw new Error(`bad delay "${s}" (off, or 0.5..25 in 0.5 s steps)`);
  if (secs < 0.5 || secs > 25 || !Number.isInteger(secs * 2)) throw new Error(`delay "${s}" must be 0.5..25 s in 0.5 s steps`);
  return { delayEnabled: true, delayTenths: Math.round(secs * 10) };
}

function scanLists(s: string): { scanLists: number[]; favorites: boolean; skywarn: boolean } {
  const v = s.trim().toLowerCase();
  const out = new Set<number>();
  let favorites = false;
  let skywarn = false;
  if (v !== "-" && v !== "none") {
    for (const tok of v.split(/[\s,]+/).filter(Boolean)) {
      if (tok === "fav" || tok === "favorites") favorites = true;
      else if (tok === "sky" || tok === "skywarn") skywarn = true;
      else if (/^\d+$/.test(tok) && Number(tok) >= 1 && Number(tok) <= 20) out.add(Number(tok));
      else throw new Error(`bad scan list "${tok}" (1-20, fav, sky)`);
    }
  }
  return { scanLists: [...out].sort((a, b) => a - b), favorites, skywarn };
}

/** `rec` updated by the non-blank cells of a row. */
export function applyChannelRow(rec: Conventional, row: Readonly<Record<string, string>>): Conventional {
  const out: Conventional = { ...rec, scanLists: [...rec.scanLists] };
  const cell = (name: string, use: (v: string) => void) => {
    const v = row[name];
    if (v !== undefined && v.trim() !== "") use(v);
  };
  cell("tag", (v) => (out.tag = v.trimEnd()));
  cell("frequency_mhz", (v) => (out.frequencyHz = frequency(v)));
  cell("mode", (v) => (out.mode = choice(v, MODES, "mode")));
  cell("squelch", (v) => Object.assign(out, squelch(v)));
  cell("delay_s", (v) => Object.assign(out, delay(v)));
  cell("backlight", (v) => (out.backlight = choice(v, BACKLIGHT, "backlight", 1)));
  cell("alarm", (v) => (out.alarm = choice(v, ALARMS, "alarm")));
  cell("led_color", (v) => (out.ledColor = ledPreset(v)));
  cell("super_track", (v) => (out.superTrack = yesNo(v)));
  cell("priority", (v) => (out.priority = yesNo(v)));
  cell("digital_agc", (v) => (out.digitalAgc = yesNo(v)));
  cell("attenuator", (v) => (out.attenuator = yesNo(v)));
  cell("lockout", (v) => (out.lockout = yesNo(v)));
  cell("audio_boost", (v) => (out.audioBoost = yesNo(v)));
  cell("led_latch", (v) => (out.ledLatch = yesNo(v)));
  cell("led_flash", (v) => (out.ledFlash = yesNo(v)));
  cell("scan_lists", (v) => Object.assign(out, scanLists(v)));
  return out;
}

export interface ChannelImport {
  /** the image with every row applied */
  image: Uint8Array;
  /** object numbers: rows that named an existing channel, channels deleted, and channels made */
  updated: number[];
  deleted: number[];
  added: number[];
}

/**
 * Applies a CSV to a copy of `data`. Changes and deletions come first, in file order, then the new
 * channels, which take the lowest free slots. Throws ChannelCsvError listing every bad row.
 */
export function importChannelsCsv(data: Uint8Array, text: string): ChannelImport {
  const [header = [], ...rows] = parseCsv(text);
  const names = header.map((h) => h.trim());
  if (!names.includes("object")) throw new ChannelCsvError(["CSV needs an 'object' column"]);
  const unknown = names.filter((n) => n !== DELETE_COLUMN && !(CHANNEL_CSV_COLUMNS as readonly string[]).includes(n));
  if (unknown.length) throw new ChannelCsvError([`unknown column(s): ${unknown.join(", ")}`]);

  const img = new ScannerImage(data);
  const problems: string[] = [];
  const out: Omit<ChannelImport, "image"> = { updated: [], deleted: [], added: [] };
  const adds: { line: number; row: Record<string, string> }[] = [];
  const seen = new Set<number>();
  const attempt = (where: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      problems.push(`${where}: ${(e as Error).message}`);
    }
  };

  rows.forEach((cells, i) => {
    const line = i + 2;
    const row: Record<string, string> = Object.fromEntries(names.map((n, c) => [n, cells[c] ?? ""]));
    if (Object.values(row).every((v) => v.trim() === "")) return;
    const object = row["object"]!.trim();
    let remove = false;
    const wanted = (row[DELETE_COLUMN] ?? "").trim();
    if (wanted !== "") {
      try {
        remove = yesNo(wanted);
      } catch (e) {
        problems.push(`line ${line}: delete: ${(e as Error).message}`);
        return;
      }
    }
    if (object === "") {
      if (remove) problems.push(`line ${line}: a row to delete needs its object number`);
      else adds.push({ line, row });
      return;
    }
    if (!/^\d+$/.test(object)) return void problems.push(`line ${line}: bad object number "${object}"`);
    const n = Number(object);
    if (seen.has(n)) return void problems.push(`line ${line}: object ${n} appears twice`);
    seen.add(n);
    attempt(`line ${line} (object ${n})`, () => {
      if (remove) {
        img.deleteConventional(n);
        out.deleted.push(n);
      } else {
        img.setConventional(n, applyChannelRow(img.getConventional(n), row));
        out.updated.push(n);
      }
    });
  });

  for (const { line, row } of adds) {
    attempt(`line ${line} (new channel)`, () => {
      if ((row["frequency_mhz"] ?? "").trim() === "") throw new Error("a new channel needs frequency_mhz");
      out.added.push(img.addConventional(applyChannelRow(defaultConventional(), row)));
    });
  }
  if (problems.length) throw new ChannelCsvError(problems);
  return { image: img.toBytes(), ...out };
}
