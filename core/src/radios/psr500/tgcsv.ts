// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Talkgroup CSV: export, and import with column mapping. Both implementations read and write the
 * same files (vectors: tgcsv.json).
 *
 * The header names match existing talkgroup exports where those are correct ("Talkgroup/Radio ID",
 * "Object Type", "Alpha Tag", "Delay Time", "Scan Lists"); their Priority and Lock-Out columns repeat the delay
 * time, so they cannot be trusted and these use Yes/No. The import reads the header, guesses the mapping
 * and lets the user
 * correct it. IDs are written in decimal; on import an EDACS `AA-FFS` or LTR `A-HH-UUU` ID is also read.
 */
import { ALARMS, BACKLIGHT, DELAY_TENTHS, LED_COLORS } from "./conventional";
import { type Talkgroup, TG_OBJECT_PRIVATE, TG_OBJECT_TALKGROUP } from "./trunking";

export type FieldKey =
  | "id"
  | "type"
  | "tag"
  | "delayOn"
  | "delay"
  | "priority"
  | "lockout"
  | "audioBoost"
  | "lists"
  | "alarm"
  | "backlight"
  | "ledColor"
  | "ledLatch"
  | "ledFlash";

export interface FieldDef {
  key: FieldKey;
  header: string;
  /** Normalized header spellings that map to this field (see `norm`). */
  names: string[];
}

export const TALKGROUP_CSV_FIELDS: readonly FieldDef[] = [
  { key: "id", header: "Talkgroup/Radio ID", names: ["talkgroupradioid", "talkgroup", "talkgroupid", "tgid", "tg", "radioid", "id", "decimal"] },
  { key: "type", header: "Object Type", names: ["objecttype", "type", "calltype"] },
  { key: "tag", header: "Alpha Tag", names: ["alphatag", "name", "label"] },
  { key: "delayOn", header: "Delay", names: ["delay", "delayenabled"] },
  { key: "delay", header: "Delay Time", names: ["delaytime", "delayseconds"] },
  { key: "priority", header: "Priority", names: ["priority", "pri"] },
  { key: "lockout", header: "Lock-Out", names: ["lockout", "lo"] },
  { key: "audioBoost", header: "Audio Boost", names: ["audioboost", "boost"] },
  { key: "lists", header: "Scan Lists", names: ["scanlists", "scanlist", "lists"] },
  { key: "alarm", header: "Alarm Type", names: ["alarmtype", "alarm"] },
  { key: "backlight", header: "Backlight Mode", names: ["backlightmode", "backlight"] },
  { key: "ledColor", header: "LED Color", names: ["ledcolor", "ledcolour"] },
  { key: "ledLatch", header: "LED Latch", names: ["ledlatch"] },
  { key: "ledFlash", header: "LED Flash", names: ["ledflash"] },
];

/** Lower case with everything but letters and digits removed: "Lock-Out" and "lock out" both give "lockout". */
export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const byName = new Map(TALKGROUP_CSV_FIELDS.flatMap((f) => f.names.map((n) => [n, f.key] as const)));

/** The field a header cell names, or null. */
export const fieldForHeader = (cell: string): FieldKey | null => byName.get(norm(cell)) ?? null;

/** Whether a row reads as a header: at least one cell names a field and none of them is a plain number. */
export function looksLikeHeader(row: readonly string[]): boolean {
  return row.some((c) => fieldForHeader(c) !== null) && !row.some((c) => /^\d+(\.\d+)?$/.test(c.trim()));
}

/** The guessed field for each column (a field is used by at most one column, the first that names it). */
export function guessMapping(header: readonly string[]): (FieldKey | null)[] {
  const used = new Set<FieldKey>();
  return header.map((c) => {
    const k = fieldForHeader(c);
    if (!k || used.has(k)) return null;
    used.add(k);
    return k;
  });
}

/**
 * Rows copied from another talkgroup list can arrive without a header: object ID, talkgroup ID, type
 * (`Grp`/`Pvt`), name, delay, priority, lockout, the 22-character lists and hits.
 */
export function headerlessCopyMapping(row: readonly string[]): (FieldKey | null)[] | null {
  const cell = (i: number) => row[i]!.trim();
  if (row.length !== 9 || !/^\d{4}$/.test(cell(0)) || !/^(grp|pvt)$/i.test(cell(2)) || !/^[0-9-]{20}[F-][S-]$/.test(cell(7))) return null;
  return [null, "id", "type", "tag", "delay", "priority", "lockout", "lists", null];
}

/** The mapping to start from: by header names, else the headerless copy layout, else ID then name. */
export function initialMapping(rows: readonly (readonly string[])[]): { header: boolean; mapping: (FieldKey | null)[] } {
  const first = rows[0] ?? [];
  if (looksLikeHeader(first)) return { header: true, mapping: guessMapping(first) };
  return { header: false, mapping: headerlessCopyMapping(first) ?? first.map((_, i) => (i === 0 ? "id" : i === 1 ? "tag" : null)) };
}

export interface Context {
  /** The system type: 4/5 EDACS and 6 LTR change how a hyphenated ID is read */
  systemType: number;
}

// ------------------------------------------------------------------ export

const yn = (b: boolean) => (b ? "Yes" : "No");

/** The 22-character scan list string: a digit per list 1-20 (the last digit of its number) or `-`, then F, S. */
export function listsText(tg: Pick<Talkgroup, "scanLists" | "favorites" | "skywarn">): string {
  let out = "";
  for (let n = 1; n <= 20; n++) out += tg.scanLists.includes(n) ? String(n % 10) : "-";
  return out + (tg.favorites ? "F" : "-") + (tg.skywarn ? "S" : "-");
}

export const talkgroupCsvHeader = (): string[] => TALKGROUP_CSV_FIELDS.map((f) => f.header);

export function talkgroupRow(tg: Talkgroup): string[] {
  return [
    tg.wildcard ? "Wildcard" : String(tg.talkgroupId),
    tg.objectType === TG_OBJECT_PRIVATE ? "Private" : tg.objectType === TG_OBJECT_TALKGROUP ? "Group" : String(tg.objectType),
    tg.tag.trimEnd(),
    yn(tg.delayEnabled),
    (tg.delayTenths / 10).toFixed(1),
    yn(tg.priority),
    yn(tg.lockout),
    yn(tg.audioBoost),
    listsText(tg),
    ALARMS[tg.alarm] ?? String(tg.alarm),
    BACKLIGHT[tg.backlight] ?? String(tg.backlight),
    // a preset number: the presets' colors are user settings, so a color name could be wrong
    String(tg.ledColor),
    yn(tg.ledLatch),
    yn(tg.ledFlash),
  ];
}

export const talkgroupCsvRows = (tgs: readonly Talkgroup[]): string[][] => [talkgroupCsvHeader(), ...tgs.map(talkgroupRow)];

/**
 * The export file: the rows above with each talkgroup's object number first, so that importing the
 * file into the same system changes those talkgroups (csvimport.ts) instead of adding copies.
 */
export const talkgroupExportRows = (items: ReadonlyArray<{ index: number; tg: Talkgroup }>): string[][] => [
  ["Object", ...talkgroupCsvHeader()],
  ...items.map(({ index, tg }) => [String(index), ...talkgroupRow(tg)]),
];

// ------------------------------------------------------------------ import

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = (error: string): Parsed<never> => ({ ok: false, error });

const TRUE = new Set(["yes", "y", "true", "t", "1", "on", "x"]);
const FALSE = new Set(["no", "n", "false", "f", "0", "off", "-"]);

export function parseBool(text: string): Parsed<boolean> {
  const s = text.trim().toLowerCase();
  if (TRUE.has(s)) return ok(true);
  if (FALSE.has(s)) return ok(false);
  return bad(`"${text}" is not yes or no`);
}

/** A talkgroup ID: decimal, 0x hex, `Wildcard`, and by system type EDACS `AA-FFS` or LTR `A-HH-UUU`. */
export function parseId(text: string, ctx: Context): Parsed<{ wildcard: true } | { wildcard: false; id: number }> {
  const s = text.trim();
  if (/^(wildcard|\*)$/i.test(s)) return ok({ wildcard: true });
  let m = /^0x([0-9a-f]{1,4})$/i.exec(s);
  if (m) return ok({ wildcard: false, id: parseInt(m[1]!, 16) });
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n <= 65535 ? ok({ wildcard: false, id: n }) : bad(`ID ${s} is above 65535`);
  }
  if (ctx.systemType === 6 && (m = /^(\d)-(\d{1,2})-(\d{1,3})$/.exec(s))) {
    const [a, h, u] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (a > 7 || h > 31 || u > 255) return bad(`LTR ID ${s} is out of range (area 0-7, home 0-31, user 0-255)`);
    return ok({ wildcard: false, id: (a << 13) | (h << 8) | u });
  }
  if ((ctx.systemType === 4 || ctx.systemType === 5) && (m = /^(\d{1,2})-(\d{1,2})(\d)$/.exec(s))) {
    const [a, f, u] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (a > 15 || f > 15 || u > 7) return bad(`EDACS ID ${s} is out of range (agency 0-15, fleet 0-15, subfleet 0-7)`);
    return ok({ wildcard: false, id: (a << 7) | (f << 3) | u });
  }
  return bad(`"${text}" is not an ID`);
}

const byLabel = (names: readonly string[], text: string, what: string): Parsed<number> => {
  const s = text.trim().toLowerCase();
  const i = names.findIndex((n) => n.toLowerCase() === s);
  if (i >= 0) return ok(i);
  if (/^\d$/.test(s) && Number(s) < names.length) return ok(Number(s));
  return bad(`"${text}" is not a ${what} (${names.join(", ")})`);
};

export function parseType(text: string): Parsed<number> {
  const s = text.trim().toLowerCase();
  if (["group", "talkgroup", "tg", "grp", "0"].includes(s)) return ok(TG_OBJECT_TALKGROUP);
  if (["private", "pvt", "priv", "pc", "1"].includes(s)) return ok(TG_OBJECT_PRIVATE);
  return bad(`"${text}" is not an object type (Group or Private)`);
}

export function parseDelay(text: string): Parsed<number> {
  const n = Number(text.trim().replace(/\s*s$/i, ""));
  const tenths = Math.round(n * 10);
  if (!Number.isFinite(n) || !DELAY_TENTHS.includes(tenths) || Math.abs(n * 10 - tenths) > 1e-6) return bad(`"${text}" is not a delay time (0.5 to 25.0 s in 0.5 s steps)`);
  return ok(tenths);
}

/** The 22-character string, or a list such as `1, 2, 11, F, S` / `1 2 favorites`. */
export function parseLists(text: string): Parsed<{ lists: number[]; favorites: boolean; skywarn: boolean }> {
  const s = text.trim();
  if (/^[0-9-]{20}[Ff-][Ss-]$/.test(s)) {
    const lists: number[] = [];
    for (let i = 0; i < 20; i++) if (s[i] !== "-") lists.push(i + 1);
    return ok({ lists, favorites: /f/i.test(s[20]!), skywarn: /s/i.test(s[21]!) });
  }
  const lists: number[] = [];
  let favorites = false;
  let skywarn = false;
  for (const tok of s.split(/[\s,;]+/).filter(Boolean)) {
    const t = tok.toLowerCase();
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      if (n < 1 || n > 20) return bad(`scan list ${tok} is not 1 to 20`);
      if (!lists.includes(n)) lists.push(n);
    } else if (t === "f" || t.startsWith("fav")) favorites = true;
    else if (t === "s" || t.startsWith("sky")) skywarn = true;
    else return bad(`"${tok}" is not a scan list`);
  }
  return ok({ lists: lists.sort((a, b) => a - b), favorites, skywarn });
}

export interface ImportRow {
  /** 1-based line in the file */
  line: number;
  /** What the row sets; only meaningful when `errors` is empty */
  patch: Partial<Talkgroup>;
  errors: string[];
  warnings: string[];
}

/** Turns data rows into talkgroup changes using the column mapping. A blank cell leaves the default alone. */
export function buildTalkgroupRows(rows: readonly (readonly string[])[], mapping: readonly (FieldKey | null)[], ctx: Context, firstLine = 1): ImportRow[] {
  return rows.map((cells, r) => {
    const out: ImportRow = { line: firstLine + r, patch: {}, errors: [], warnings: [] };
    const patch = out.patch as Record<string, unknown>;
    mapping.forEach((key, c) => {
      const text = (cells[c] ?? "").trim();
      if (!key || text === "") return;
      const fail = (e: string) => out.errors.push(`${TALKGROUP_CSV_FIELDS.find((f) => f.key === key)!.header}: ${e}`);
      switch (key) {
        case "id": {
          const p = parseId(text, ctx);
          if (!p.ok) return fail(p.error);
          if (p.value.wildcard) patch.wildcard = true;
          else (patch.wildcard = false, (patch.talkgroupId = p.value.id));
          return;
        }
        case "type": {
          const p = parseType(text);
          return p.ok ? void (patch.objectType = p.value) : fail(p.error);
        }
        case "tag": {
          if (!/^[\x20-\x7e]*$/.test(text)) return fail("the name must be plain ASCII text");
          if (text.length > 16) out.warnings.push(`Alpha Tag shortened to 16 characters`);
          patch.tag = text.slice(0, 16);
          return;
        }
        case "delayOn":
        case "priority":
        case "lockout":
        case "audioBoost":
        case "ledLatch":
        case "ledFlash": {
          const p = parseBool(text);
          const field = { delayOn: "delayEnabled", priority: "priority", lockout: "lockout", audioBoost: "audioBoost", ledLatch: "ledLatch", ledFlash: "ledFlash" }[key];
          return p.ok ? void (patch[field] = p.value) : fail(p.error);
        }
        case "delay": {
          const p = parseDelay(text);
          return p.ok ? void (patch.delayTenths = p.value) : fail(p.error);
        }
        case "lists": {
          const p = parseLists(text);
          if (!p.ok) return fail(p.error);
          patch.scanLists = p.value.lists;
          patch.favorites = p.value.favorites;
          patch.skywarn = p.value.skywarn;
          return;
        }
        case "alarm": {
          const p = byLabel(ALARMS, text, "alarm type");
          return p.ok ? void (patch.alarm = p.value) : fail(p.error);
        }
        case "backlight": {
          const p = byLabel(BACKLIGHT, text, "backlight mode");
          return p.ok ? void (patch.backlight = p.value) : fail(p.error);
        }
        case "ledColor": {
          // a preset number; other talkgroup lists name the preset's factory color, which is read too
          const p = byLabel(LED_COLORS, text, "LED color preset (0 to 7)");
          return p.ok ? void (patch.ledColor = p.value) : fail(p.error);
        }
      }
    });
    if (patch.wildcard === true && patch.tag === undefined) patch.tag = "WILDCARD";
    return out;
  });
}

export type RowPlan = "add" | "repeat" | "bad" | "empty" | "filtered";

/**
 * What to do with each row: rows with problems and rows that set nothing are left out, and so, if
 * `skipRepeats`, are rows whose ID (or wildcard) the system already has or an earlier row used. Rows
 * flagged in `exclude` (by index, for example by a mode filter) are left out first and use up no ID.
 */
export function planTalkgroupImport(built: readonly ImportRow[], existing: readonly Talkgroup[], skipRepeats: boolean, exclude: readonly boolean[] = []): RowPlan[] {
  const seen = new Set(existing.filter((t) => !t.wildcard).map((t) => t.talkgroupId));
  let wildcard = existing.some((t) => t.wildcard);
  return built.map((r, i) => {
    if (exclude[i]) return "filtered";
    if (r.errors.length) return "bad";
    if (Object.keys(r.patch).length === 0) return "empty";
    if (skipRepeats) {
      if (r.patch.wildcard) {
        if (wildcard) return "repeat";
        wildcard = true;
      } else if (r.patch.talkgroupId !== undefined) {
        if (seen.has(r.patch.talkgroupId)) return "repeat";
        seen.add(r.patch.talkgroupId);
      }
    }
    return "add";
  });
}

/** The new talkgroups for the rows planned as "add", each starting from `base` (the system's default). */
export function importedTalkgroups(base: Talkgroup, built: readonly ImportRow[], plan: readonly RowPlan[]): Talkgroup[] {
  return built
    .filter((_, i) => plan[i] === "add")
    .map((r) => ({ ...base, ...r.patch, systemIndex: base.systemIndex, scanLists: [...(r.patch.scanLists ?? base.scanLists)] }));
}
