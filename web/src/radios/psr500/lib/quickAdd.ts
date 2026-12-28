// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Quick add: sets of common US channels that can be added to the conventional channels.
 *
 * Frequencies come from the FCC rules (47 CFR 95.563, 95.1763, 95.2763, 95.963, 90.35), the ARRL band plan
 * and ARISS. The dot and star names are common usage, not in the rules. FM or NFM follows the bandwidth each
 * service allows. No set says anything about what a given scanner model can receive.
 */
import { MODES, defaultConventional, type Conventional, type ScannerImage } from "@openpsr/core/psr500";

export interface QuickChannel {
  /** at most 16 characters, as stored */
  tag: string;
  frequencyHz: number;
  mode: "AM" | "FM" | "NFM";
  /** ticked when the set is opened */
  suggested: boolean;
}

export interface QuickSet {
  id: string;
  name: string;
  note: string;
  channels: readonly QuickChannel[];
}

/** `none` does not decode anything; `search` has the scanner look for the tone or code in use and show it. Neither mutes a channel. */
export type QuickSquelch = "none" | "search";

const SQUELCH_NONE = 0;
const SQUELCH_SEARCH = 4;

const ch = (tag: string, mhz: number, mode: QuickChannel["mode"], suggested = true): QuickChannel => ({ tag, frequencyHz: Math.round(mhz * 1e6), mode, suggested });
const two = (n: number) => String(n).padStart(2, "0");
const run = (first: number, mhz: readonly number[], tag: (n: string) => string, mode: QuickChannel["mode"], suggested = true) =>
  mhz.map((f, i) => ch(tag(two(first + i)), f, mode, suggested));

const GMRS_MAIN = [462.55, 462.575, 462.6, 462.625, 462.65, 462.675, 462.7, 462.725];

/** In channel order; 23 to 25 are out of frequency order in the rules too. */
const CB_MHZ = [
  26.965, 26.975, 26.985, 27.005, 27.015, 27.025, 27.035, 27.055, 27.065, 27.075,
  27.085, 27.105, 27.115, 27.125, 27.135, 27.155, 27.165, 27.175, 27.185, 27.205,
  27.215, 27.225, 27.255, 27.235, 27.245, 27.265, 27.275, 27.285, 27.295, 27.305,
  27.315, 27.325, 27.335, 27.345, 27.355, 27.365, 27.375, 27.385, 27.395, 27.405,
];
const CB_NAMES: Record<number, string> = { 9: "CB 09 EMERGENCY", 19: "CB 19 HIGHWAY" };

export const QUICK_SETS: readonly QuickSet[] = [
  {
    id: "gmrs",
    name: "FRS/GMRS",
    note: "The 22 channels of FRS and GMRS radios. Repeaters are heard on 15 to 22; the repeater inputs are listed too, not checked.",
    channels: [
      ...run(1, [462.5625, 462.5875, 462.6125, 462.6375, 462.6625, 462.6875, 462.7125], (n) => `FRS/GMRS ${n}`, "FM"),
      ...run(8, [467.5625, 467.5875, 467.6125, 467.6375, 467.6625, 467.6875, 467.7125], (n) => `FRS/GMRS ${n}`, "NFM"),
      ...run(15, GMRS_MAIN, (n) => `FRS/GMRS ${n}`, "FM"),
      ...run(15, GMRS_MAIN.map((f) => f + 5), (n) => `GMRS ${n} INPUT`, "FM", false),
    ],
  },
  {
    id: "murs",
    name: "MURS",
    note: "The five license-free VHF channels.",
    channels: [
      ch("MURS 1", 151.82, "NFM"),
      ch("MURS 2", 151.88, "NFM"),
      ch("MURS 3", 151.94, "NFM"),
      ch("MURS 4 BLUE DOT", 154.57, "FM"),
      ch("MURS 5 GRN DOT", 154.6, "FM"),
    ],
  },
  {
    id: "cb",
    name: "CB",
    note: "The 40 Citizens Band channels, in AM. Single sideband voice cannot be understood on these scanners.",
    channels: CB_MHZ.map((f, i) => ch(CB_NAMES[i + 1] ?? `CB ${two(i + 1)}`, f, "AM")),
  },
  {
    id: "ham",
    name: "Amateur calling",
    note: "FM calling frequencies by band, and the space station's voice downlink.",
    channels: [
      ch("HAM 10M FM", 29.6, "FM"),
      ch("HAM 6M CALL", 52.525, "FM"),
      ch("HAM 2M CALL", 146.52, "FM"),
      ch("HAM 1.25M CALL", 223.5, "FM"),
      ch("HAM 70CM CALL", 446, "FM"),
      ch("ISS VOICE", 145.8, "FM"),
      ch("HAM 33CM CALL", 927.5, "FM", false),
      ch("HAM 23CM CALL", 1294.5, "FM", false),
    ],
  },
  {
    id: "business",
    name: "Business",
    note: "The “color dot” and “star” channels of off-the-shelf business radios, and other itinerant frequencies.",
    channels: [
      ch("RED DOT", 151.625, "NFM"),
      ch("PURPLE DOT", 151.955, "NFM"),
      ch("BROWN DOT", 464.5, "NFM"),
      ch("YELLOW DOT", 464.55, "NFM"),
      ch("SILVER STAR", 467.85, "NFM"),
      ch("GOLD STAR", 467.875, "NFM"),
      ch("RED STAR", 467.9, "NFM"),
      ch("BLUE STAR", 467.925, "NFM"),
      ch("ITIN 151.505", 151.505, "NFM", false),
      ch("ITIN 151.5125", 151.5125, "NFM", false),
      ch("ITIN 151.700", 151.7, "NFM", false),
      ch("ITIN 151.760", 151.76, "NFM", false),
      ch("ITIN 158.400", 158.4, "NFM", false),
      ch("ITIN 451.800", 451.8, "NFM", false),
      ch("ITIN 451.8125", 451.8125, "NFM", false),
      ch("ITIN 456.800", 456.8, "NFM", false),
      ch("ITIN 456.8125", 456.8125, "NFM", false),
    ],
  },
];

/** Whether the squelch choice means anything for a set: tones and codes are not used in AM. */
export const hasTones = (set: QuickSet): boolean => set.channels.some((c) => c.mode !== "AM");

/** The frequencies the image already has a conventional channel for. */
export const knownFrequencies = (img: ScannerImage): Set<number> => new Set(img.conventionalObjects().map(([, r]) => r.frequencyHz));

/** The channels checked when a set is opened: the suggested ones the image does not have yet. */
export const startChecked = (set: QuickSet, known: ReadonlySet<number>): Set<string> =>
  new Set(set.channels.filter((c) => c.suggested && !known.has(c.frequencyHz)).map((c) => c.tag));

export interface QuickOptions {
  squelch: QuickSquelch;
  scanLists: number[];
  favorites: boolean;
  skywarn: boolean;
}

/** A new channel as Add channel makes it, with the set's name, frequency and mode and the chosen squelch and lists. */
export function quickRecord(c: QuickChannel, o: QuickOptions): Conventional {
  return {
    ...defaultConventional(),
    tag: c.tag,
    frequencyHz: c.frequencyHz,
    mode: MODES.indexOf(c.mode),
    squelchType: o.squelch === "search" && c.mode !== "AM" ? SQUELCH_SEARCH : SQUELCH_NONE,
    squelchValue: 0,
    scanLists: [...o.scanLists],
    favorites: o.favorites,
    skywarn: o.skywarn,
  };
}

/** Adds the channels to the image in the order given; returns their object numbers. */
export const quickAdd = (img: ScannerImage, channels: readonly QuickChannel[], o: QuickOptions): number[] => channels.map((c) => img.addConventional(quickRecord(c, o)));
