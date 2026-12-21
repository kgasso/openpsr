// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { misplacedFile } from "../src/radios/psr500/lib/importHints";

// Headers only, as RadioReference and CHIRP write them; every value here is made up.
const SITES = [["RFSS", "Site Dec", "Site Hex", "Site NAC", "Description", "County Name", "Lat", "Lon", "Range", "Frequencies"], ["1", "1", "1", "293", "Example", "Example County", "0", "0", "10", "851.0125c, 851.5125"]];
const TALKGROUPS = [["Decimal", "Hex", "Alpha Tag", "Mode", "Description", "Tag", "Category"], ["100", "064", "DISPATCH", "D", "Dispatch", "Law Dispatch", "Example"]];
const FREQUENCIES = [["Frequency Output", "Frequency Input", "FCC Callsign", "Agency/Category", "Description", "Alpha Tag", "PL Output Tone", "PL Input Tone", "Mode", "Class Station Code", "Tag"], ["155.010", "", "", "", "Example", "EXAMPLE", "107 NAC", "", "P25", "BM", "Law"]];
const OLD_FREQUENCIES = [["Frequency", "Input", "Tone", "Mode", "Description", "Tag"], ["155.010", "", "100.0", "FM", "Example", "Law"]];
const CHIRP = [["Location", "Name", "Frequency", "Duplex", "Offset", "Tone", "rToneFreq", "cToneFreq", "DtcsCode", "DtcsPolarity", "Mode"], ["0", "EXAMPLE", "146.52", "", "0.6", "", "88.5", "88.5", "023", "NN", "FM"]];

describe("a file chosen on the wrong tab", () => {
  it("sends a sites file and a talkgroups file from the channel import to the Trunking tab", () => {
    expect(misplacedFile("channels", SITES)).toMatch(/sites file.*Trunking tab/);
    expect(misplacedFile("channels", TALKGROUPS)).toMatch(/talkgroups file.*Trunking tab.*sites file/);
  });

  it("sends a list of frequencies from the talkgroup import to the Conventional tab", () => {
    for (const rows of [FREQUENCIES, OLD_FREQUENCIES, CHIRP]) expect(misplacedFile("talkgroups", rows)).toMatch(/Conventional tab/);
  });

  it("lets a file through that fits the import it was chosen in", () => {
    for (const rows of [FREQUENCIES, OLD_FREQUENCIES, CHIRP]) expect(misplacedFile("channels", rows)).toBeNull();
    expect(misplacedFile("talkgroups", TALKGROUPS)).toBeNull();
  });

  it("leaves a table of unknown columns for the user to map", () => {
    const custom = [["Freq", "Label"], ["155.01", "A"]];
    expect(misplacedFile("channels", custom)).toBeNull();
    expect(misplacedFile("talkgroups", custom)).toBeNull();
    expect(misplacedFile("channels", [])).toBeNull();
  });
});
