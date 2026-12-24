// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { CsvTextError } from "../src";
import {
  CTCSS_TONES,
  DCS_CODES,
  ScannerImage,
  chirpSquelch,
  combinedSystemName,
  defaultConventional,
  defaultTrunkSystem,
  detectFormat,
  formatMapping,
  hasControlMarks,
  looseFrequency,
  looseSquelch,
  makeRrSystem,
  makeRrSystems,
  modeCounts,
  planChannelCsv,
  planTalkgroupCsv,
  readRrSites,
  startSettings,
  talkgroupExportRows,
  type ImportSettings,
} from "../src/radios/psr500";
import { parseCsv } from "../src/shared/csv";
import { fromHex } from "../src";
import { IMAGE_SIZE, POOL_OFFSET, TABLE_OFFSET } from "../src/radios/psr500";
import { loadVectors } from "./helpers";

function blank(): Uint8Array {
  const b = new Uint8Array(65408);
  b[0] = 0x01;
  b[1] = 0x05;
  b.fill(0xff, 0x980, 0x1800);
  return b;
}

const rowsOf = (...lines: string[]) => parseCsv(lines.join("\n"));
const channels = (data: Uint8Array, rows: string[][], over: Partial<ImportSettings> = {}) => planChannelCsv(data, rows, { ...startSettings("channels", rows), ...over });

// made-up rows in the layout of the owner's sample RadioReference file
const RR = rowsOf(
  "Frequency,Input,Tone,Mode,Description,Tag",
  "151.100000,155.200000,131.8,FMN,Example County Sheriff Dispatch,Law Dispatch",
  "462.562500,,141.3,FM,Example Channel One,Interoperability",
  "152.000000,,D023,FM,DCS Example,Business",
  "153.000000,,,AM,No Tone,Other",
  "154.000000,,,DMR,Digital Example,Law",
  "155.000100,,,FM,Off Grid,Other",
  "151.100000,,131.8,FM,Repeated Frequency,Law",
);

// made-up rows in the layout of CHIRP's CSV export
const CHIRP_HEADER = "Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,Mode,TStep,Skip,Power,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE";
const chirpRow = (loc: number, name: string, freq: string, duplex: string, offset: string, tone: string, r: string, c: string, dtcs: string, pol: string, rx: string, cross: string, mode = "FM", skip = "") =>
  [loc, name, freq, duplex, offset, tone, r, c, dtcs, pol, rx, cross, mode, "5.00", skip, "5.0W", "", "", "", "", ""].join(",");
const CHIRP = rowsOf(
  CHIRP_HEADER,
  chirpRow(1, "RPT ONE", "146.940000", "-", "0.600000", "Tone", "100.0", "88.5", "023", "NN", "023", "Tone->Tone"),
  chirpRow(2, "RPT TWO", "444.100000", "+", "5.000000", "TSQL", "88.5", "141.3", "023", "NN", "023", "Tone->Tone"),
  chirpRow(3, "DCS ONE", "462.600000", "", "0.000000", "DTCS", "88.5", "88.5", "743", "NN", "023", "Tone->Tone"),
  chirpRow(4, "DCS REV", "462.625000", "", "0.000000", "DTCS", "88.5", "88.5", "023", "NR", "023", "Tone->Tone"),
  chirpRow(5, "CROSS RX", "462.650000", "", "0.000000", "Cross", "88.5", "88.5", "051", "NN", "125", "DTCS->DTCS"),
  chirpRow(6, "SIMPLEX", "146.520000", "", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "NFM", "S"),
  chirpRow(7, "AIR", "122.100000", "off", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "AM"),
  chirpRow(8, "DIGITAL", "145.000000", "", "0.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone", "DV"),
  chirpRow(9, "SPLIT", "155.000000", "split", "160.000000", "", "88.5", "88.5", "023", "NN", "023", "Tone->Tone"),
);

describe("format detection", () => {
  it("knows each format by its header", () => {
    expect(detectFormat("channels", RR)).toBe("radioreference");
    expect(detectFormat("channels", CHIRP)).toBe("chirp");
    expect(detectFormat("channels", rowsOf("object,tag,frequency_mhz"))).toBe("openpsr");
    expect(detectFormat("channels", rowsOf("Freq,Label"))).toBe("custom");
    expect(detectFormat("talkgroups", rowsOf("Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category"))).toBe("radioreference");
    expect(detectFormat("talkgroups", talkgroupExportRows([]))).toBe("openpsr");
  });

  it("maps CHIRP's columns and ignores what a receiver does not use", () => {
    const { mapping } = formatMapping("channels", "chirp", CHIRP);
    expect(mapping.slice(0, 6)).toEqual([null, "tag", "frequency_mhz", "chirp_duplex", "chirp_offset", "chirp_tone"]);
    expect(mapping.slice(13)).toEqual([null, "chirp_skip", null, null, null, null, null, null]);
  });

  it("guesses a custom file's columns from their names, and reads a file without a header", () => {
    expect(formatMapping("channels", "custom", rowsOf("Freq,Label,Tone,Whatever"))).toEqual({ header: true, mapping: ["frequency_mhz", "tag", "squelch", null] });
    expect(formatMapping("channels", "custom", rowsOf("Fire Dispatch,154.43"))).toEqual({ header: false, mapping: ["tag", "frequency_mhz"] });
  });
});

describe("lenient cells", () => {
  it("reads MHz, kHz and Hz", () => {
    expect(looseFrequency("462.5625").hz).toBe(462_562_500);
    expect(looseFrequency("155").hz).toBe(155_000_000);
    expect(looseFrequency("155370").hz).toBe(155_370_000);
    expect(looseFrequency("851012500").hz).toBe(851_012_500);
    expect(looseFrequency("851.01250c").hz).toBe(851_012_500);
    expect(looseFrequency("155.000100").error).toMatch(/625 Hz/);
    expect(looseFrequency("abc").error).toMatch(/not a frequency/);
  });

  it("reads tones in many spellings", () => {
    const w: string[] = [];
    expect(["146.2", "146.2 PL", "D023N", "023", "CSQ", "", "ctcss:88.5"].map((t) => looseSquelch(t, w))).toEqual(["ctcss:146.2", "ctcss:146.2", "dcs:023", "dcs:023", "none", "none", "ctcss:88.5"]);
    expect(w).toEqual([]);
    expect(looseSquelch("99.9", w)).toBe("none");
    expect(looseSquelch("D023I", w)).toBe("none");
    expect(w).toHaveLength(2);
  });

  it("takes CHIRP's receive tone from the right column", () => {
    const cells = (tone: string, extra: Record<string, string> = {}) => ({ chirp_tone: tone, chirp_rtone: "100.0", chirp_ctone: "141.3", chirp_dtcs: "743", chirp_polarity: "NN", chirp_rx_dtcs: "125", chirp_cross: "Tone->Tone", ...extra });
    const w: string[] = [];
    expect(chirpSquelch(cells(""), false, w)).toBe("none");
    expect(chirpSquelch(cells("Tone"), false, w)).toBe("none");
    expect(chirpSquelch(cells("Tone"), true, w)).toBe("ctcss:100.0");
    expect(chirpSquelch(cells("TSQL"), false, w)).toBe("ctcss:141.3");
    expect(chirpSquelch(cells("DTCS"), false, w)).toBe("dcs:743");
    expect(chirpSquelch(cells("Cross", { chirp_cross: "DTCS->DTCS" }), false, w)).toBe("dcs:125");
    expect(chirpSquelch(cells("Cross", { chirp_cross: "DTCS->Tone" }), false, w)).toBe("ctcss:141.3");
    expect(chirpSquelch(cells("Cross", { chirp_cross: "Tone->" }), false, w)).toBe("none");
    expect(w).toEqual([]);
    expect(chirpSquelch(cells("DTCS", { chirp_polarity: "NR" }), false, w)).toBe("none");
    expect(w[0]).toMatch(/inverted/);
  });
});

describe("RadioReference channels", () => {
  it("makes channels from the rows it can use and says why it left out the others", () => {
    const plan = channels(blank(), RR, { scanList: 3 });
    expect(plan.rows.filter((r) => r.action === "add").map((r) => r.channels[0]!.frequencyHz)).toEqual([151_100_000, 462_562_500, 152_000_000, 153_000_000]);
    expect(plan.rows.filter((r) => r.action !== "add").map((r) => [r.line, r.action, r.reason ?? r.errors[0]])).toEqual([
      [6, "skip", "mode DMR is not one the scanner can receive"],
      [7, "bad", "Frequency: 155.000100 MHz is not a multiple of 625 Hz, which the scanner needs"],
      [8, "skip", "the scanner already has a channel on this frequency with this tone, or an earlier row adds one"],
    ]);
    expect(plan.added).toEqual([0, 1, 2, 3]);
    const [a, b, c, d] = plan.rows.filter((r) => r.action === "add").map((r) => r.channels[0]!);
    expect([a!.mode, b!.mode, d!.mode]).toEqual([2, 1, 0]);
    expect(a).toMatchObject({ squelchType: 1, tag: "Example County S", scanLists: [3] });
    expect(CTCSS_TONES[a!.squelchValue]).toBe(131.8);
    expect(DCS_CODES[c!.squelchValue]).toBe("023");
    expect(new ScannerImage(plan.image!).getConventional(1).frequencyHz).toBe(462_562_500);
  });

  it("reads P25 rows as AUTO with their NAC", () => {
    const rows = rowsOf(
      "Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,PL Output Tone,PL Input Tone,Mode,Class Station Code,Tag",
      "155.01,159.01,,,EXPD,EXPD,107 NAC,,P25,BM,Law",
    );
    expect(detectFormat("channels", rows)).toBe("radioreference");
    expect(channels(blank(), rows).rows[0]!.channels[0]).toMatchObject({ tag: "EXPD", frequencyHz: 155_010_000, mode: 3, squelchType: 3, squelchValue: 0x107 });
  });

  it("uses the Tag column for a blank description, and adds repeater inputs only when asked", () => {
    const rows = rowsOf("Frequency,Input,Tone,Mode,Description,Tag", "151.100000,155.200000,,FM,,Law Dispatch");
    expect(channels(blank(), rows).rows[0]!.channels.map((c) => c.tag)).toEqual(["Law Dispatch"]);
    expect(channels(blank(), rows, { inputs: true }).rows[0]!.channels.map((c) => [c.tag, c.frequencyHz])).toEqual([
      ["Law Dispatch", 151_100_000],
      ["Law Dispatchi", 155_200_000],
    ]);
  });

  it("leaves out a channel the scanner already has, unless asked not to", () => {
    const img = new ScannerImage(blank());
    img.addConventional({ ...defaultConventional(), tag: "HAVE", frequencyHz: 151_100_000, squelchType: 1, squelchValue: CTCSS_TONES.indexOf(131.8) });
    expect(channels(img.toBytes(), RR).rows[0]!.action).toBe("skip");
    expect(channels(img.toBytes(), RR, { skipRepeats: false }).rows[0]!.action).toBe("add");
  });
});

describe("CHIRP channels", () => {
  const plan = channels(blank(), CHIRP);
  const by = (line: number) => plan.rows.find((r) => r.line === line)!;

  it("adds what a receiver can use", () => {
    expect(plan.rows.map((r) => r.action)).toEqual(["add", "add", "add", "add", "add", "add", "add", "skip", "add"]);
    expect(by(9).reason).toBe("mode DV is not one the scanner can receive");
    expect(by(2).channels[0]).toMatchObject({ tag: "RPT ONE", squelchType: 0 });
    expect(CTCSS_TONES[by(3).channels[0]!.squelchValue]).toBe(141.3);
    expect(DCS_CODES[by(4).channels[0]!.squelchValue]).toBe("743");
    expect(by(5).channels[0]!.squelchType).toBe(0);
    expect(by(5).warnings[0]).toMatch(/inverted/);
    expect(DCS_CODES[by(6).channels[0]!.squelchValue]).toBe("125");
    expect(by(7).channels[0]).toMatchObject({ lockout: true, mode: 2 });
    expect(by(8).channels[0]!.mode).toBe(0);
  });

  it("works out repeater inputs from Duplex and Offset", () => {
    const withInputs = channels(blank(), CHIRP, { inputs: true });
    const input = (line: number) => withInputs.rows.find((r) => r.line === line)!.channels[1]?.frequencyHz;
    expect([input(2), input(3), input(4), input(8), input(10)]).toEqual([146_340_000, 449_100_000, undefined, undefined, 160_000_000]);
  });
});

describe("OpenPSR channel files", () => {
  it("are read strictly, and change and delete by object number", () => {
    const img = new ScannerImage(blank());
    img.addConventional({ ...defaultConventional(), tag: "ONE", frequencyHz: 151_100_000 });
    img.addConventional({ ...defaultConventional(), tag: "TWO", frequencyHz: 152_100_000 });
    const rows = rowsOf("object,tag,squelch,delete", "0,RENAMED,,", "1,,,yes", ",NEW,ctcss:99.9,");
    const plan = channels(img.toBytes(), rows);
    expect(plan.rows.map((r) => r.action)).toEqual(["change", "delete", "bad"]);
    expect(plan.rows[2]!.errors.join()).toMatch(/needs a frequency/);
    expect([plan.changed, plan.deleted]).toEqual([[0], [1]]);
    expect(new ScannerImage(plan.image!).getConventional(0).tag).toBe("RENAMED");
  });
});

describe("talkgroups", () => {
  function scene() {
    const img = new ScannerImage(blank());
    const head = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "SYS" });
    const t = img.addTalkgroup({ ...img.defaultTalkgroup(head), tag: "HAVE", talkgroupId: 100 });
    return { img, head, t };
  }

  it("adds RadioReference talkgroups, leaving out encrypted ones and IDs the system has", () => {
    const { img, head } = scene();
    const rows = rowsOf("Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category", "100,64,HAVE,D,x,x,x", "200,c8,NEW,D,x,x,x", "300,12c,SECRET,DE,x,x,x");
    const plan = planTalkgroupCsv(img.toBytes(), head, rows, startSettings("talkgroups", rows));
    expect(plan.rows.map((r) => [r.action, r.reason])).toEqual([
      ["skip", "this system already has ID 100, or an earlier row adds it"],
      ["add", null],
      ["skip", "encrypted (Mode DE)"],
    ]);
    expect(plan.rows[1]!.talkgroup).toMatchObject({ tag: "NEW", talkgroupId: 200, systemIndex: head });
  });

  it("changes and deletes the system's own talkgroups from an export, and refuses another system's", () => {
    const { img, head, t } = scene();
    const exported = talkgroupExportRows([{ index: t, tg: { ...img.getTalkgroup(t), tag: "RENAMED" } }]);
    const plan = planTalkgroupCsv(img.toBytes(), head, exported, startSettings("talkgroups", exported));
    expect(plan.rows.map((r) => r.action)).toEqual(["change"]);
    expect(new ScannerImage(plan.image!).getTalkgroup(t).tag).toBe("RENAMED");

    const other = img.addTrunkSystem({ ...defaultTrunkSystem(), tag: "OTHER" });
    const elsewhere = planTalkgroupCsv(img.toBytes(), other, exported, startSettings("talkgroups", exported));
    expect(elsewhere.rows[0]!.errors[0]).toMatch(/not a talkgroup of this system/);

    const del = [[...exported[0]!, "Delete"], [...exported[1]!, "yes"]];
    expect(planTalkgroupCsv(img.toBytes(), head, del, startSettings("talkgroups", del)).deleted).toEqual([t]);
  });
});

// spec/vectors/psr500/csvimport.json is the contract between implementations.
describe("csv import vectors", () => {
  const V = loadVectors("csvimport");
  const base = () => {
    const img = new Uint8Array(IMAGE_SIZE);
    img.set(fromHex(V.header), 0);
    img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
    for (const [i, hex] of Object.entries(V.baseHex as Record<string, string>)) {
      img.set([0xff, 0x0f], TABLE_OFFSET + 2 * Number(i));
      img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
    }
    return img;
  };
  const trunk = () => {
    const img = base();
    for (const [i, hex] of Object.entries(V.trunkChanges as Record<string, string>)) img[Number(i)] = parseInt(hex, 16);
    return img;
  };
  const check = (c: any, start: Uint8Array, plan: ReturnType<typeof planChannelCsv>) => {
    expect(plan.rows.map((r) => ({ line: r.line, action: r.action, object: r.object, reason: r.reason, errors: r.errors.length, warnings: r.warnings.length }))).toEqual(c.planned);
    expect([plan.changed, plan.unchanged, plan.deleted, plan.added]).toEqual([c.changed, c.unchanged, c.deleted, c.added]);
    const changes: Record<string, string> = {};
    plan.image?.forEach((v, i) => v !== start[i] && (changes[i] = v.toString(16).padStart(2, "0")));
    expect(changes).toEqual(c.changes);
  };

  it.each(V.csvText as any[])("CSV text $text", (c) => {
    if (c.rows) expect(parseCsv(c.text)).toEqual(c.rows);
    else expect(() => parseCsv(c.text)).toThrow(CsvTextError);
  });
  it.each(V.frequencies as any[])("frequency $text", (c) => expect(looseFrequency(c.text).hz ?? null).toBe(c.hz));
  it.each(V.squelch as any[])("squelch $text", (c) => {
    const w: string[] = [];
    expect([looseSquelch(c.text, w), w.length]).toEqual([c.result, c.warnings]);
  });
  it.each(V.chirpSquelch as any[])("CHIRP squelch $result", (c) => {
    const w: string[] = [];
    expect([chirpSquelch(c.cells, c.txTone, w), w.length]).toEqual([c.result, c.warnings]);
  });
  it.each(V.detect as any[])("detects $format for $kind", (c) => {
    expect(detectFormat(c.kind, c.rows)).toBe(c.format);
    expect(formatMapping(c.kind, c.format, c.rows)).toEqual({ header: c.header, mapping: c.mapping });
  });
  it.each(V.channels as any[])("channels: $name", (c) => {
    const start = base();
    check(c, start, planChannelCsv(start, c.rows, c.settings));
    expect(start).toEqual(base());
  });
  it.each(V.talkgroups as any[])("talkgroups: $name", (c) => {
    const start = trunk();
    check(c, start, planTalkgroupCsv(start, c.system, c.rows, c.settings));
  });
});

describe("systems from RadioReference sites files (vectors)", () => {
  const V = loadVectors("csvimport");
  const blankImage = () => {
    const img = new Uint8Array(IMAGE_SIZE);
    img.set(fromHex(V.header), 0);
    img.fill(0xff, TABLE_OFFSET, POOL_OFFSET);
    for (const [i, hex] of Object.entries(V.baseHex as Record<string, string>)) {
      img.set([0xff, 0x0f], TABLE_OFFSET + 2 * Number(i));
      img.set(fromHex(hex), POOL_OFFSET + 32 * Number(i));
    }
    return img;
  };
  it.each(V.rrSystems as any[])("$name", (c) => {
    const read = readRrSites(c.sites);
    const sites = c.choose.length ? read.sites.filter((x) => c.choose.includes(`${x.rfss}.${x.siteDec.replace(/^0+/, "")}`)) : read.sites;
    const got = c.perSite
      ? (() => {
          const made = makeRrSystems(blankImage(), { type: c.type, sites, filter: { skipEncrypted: true, skipTdma: true }, scanList: 0, talkgroupsTo: "all" });
          return made.names.map((name, i) => ({ name, frequenciesHz: made.frequencies[i]!.frequenciesHz.slice(0, 16), dropped: made.frequencies[i]!.dropped }));
        })()
      : (() => {
          const made = makeRrSystem(blankImage(), { name: "COMBINED", type: c.type, sites, filter: { skipEncrypted: true, skipTdma: true }, scanList: 0 });
          return [{ name: "COMBINED", frequenciesHz: made.frequencies.frequenciesHz.slice(0, 16), dropped: made.frequencies.dropped }];
        })();
    expect(got).toEqual(c.systems);
  });

  it("refuses talkgroups that do not fit, and says where", () => {
    const sites = readRrSites(V.rrSystems[2].sites).sites;
    const ids = Array.from({ length: 1700 }, (_, i) => `${i + 1},,T${i},A,x,x,x`);
    const talkgroups = ["Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category", ...ids].join("\n");
    expect(() => makeRrSystems(blankImage(), { type: 4, sites, talkgroups, filter: { skipEncrypted: true, skipTdma: true }, scanList: 0, talkgroupsTo: "all" })).toThrow(/Out of room at system \d of 3/);
  });
});

describe("what a talkgroups file and a sites file say (vectors)", () => {
  const V = loadVectors("csvimport");
  it.each(V.rrHelpers.modes as any[])("modes: $name", (c) => {
    expect(modeCounts(c.rows, startSettings("talkgroups", c.rows))).toEqual(c.expected);
  });
  it.each(V.rrHelpers.sites as any[])("sites: $name", (c) => {
    const sites = readRrSites(c.sites).sites;
    expect([hasControlMarks(sites), combinedSystemName(sites)]).toEqual([c.controlMarks, c.combinedName]);
  });
});
