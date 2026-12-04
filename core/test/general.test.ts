// SPDX-License-Identifier: GPL-3.0-or-later
// spec/vectors/psr500/general.json is the contract between implementations.
import { describe, expect, it } from "vitest";
import { ImageError, fromHex, toHex } from "../src";
import {
  CHECKSUM_OFFSET,
  GENERAL_LEN,
  GeneralError,
  IMAGE_SIZE,
  LED_PRESET_DEFAULTS,
  STREAM_FILE_SIZE,
  ScannerImage,
  decodeGeneral,
  encodeGeneral,
  generalChecksum,
  generalChecksumOk,
  imageFromFileBytes,
  toStreamFile,
  type GeneralConfig,
} from "../src/radios/psr500";
import { buildImage, loadVectors, rawRecord } from "./helpers";

const G = loadVectors("general");
const BASES: Record<string, Uint8Array> = Object.fromEntries(
  Object.entries<string>(G.bases).map(([k, v]) => [k, fromHex(v)]),
);

const apply = (cfg: GeneralConfig, changes: object): GeneralConfig => ({ ...cfg, ...changes });

describe("general vectors", () => {
  it("constants", () => {
    expect(GENERAL_LEN).toBe(G.headerLength);
    expect(CHECKSUM_OFFSET).toBe(G.checksumOffset);
  });

  it.each<any>(G.checksumCases)("checksum: $base", (v) => {
    const h = BASES[v.base]!;
    expect(generalChecksum(h)).toBe(v.checksum);
    expect(generalChecksumOk(h)).toBe(true);
  });

  it.each<any>(G.decode)("decode: $name", (v) => {
    const h = BASES[v.base]!;
    const cfg = decodeGeneral(h);
    expect(cfg).toEqual(v.fields);
    expect(toHex(encodeGeneral(cfg, h))).toBe(toHex(h));
  });

  it.each<any>(G.edits)("edit: $name", (v) => {
    const base = BASES[v.base]!;
    const out = encodeGeneral(apply(decodeGeneral(base), v.changes), base);
    const diff: Record<string, string> = {};
    out.forEach((b, i) => {
      if (b !== base[i]) diff[String(i)] = b.toString(16).padStart(2, "0");
    });
    expect(diff).toEqual(v.expectedDiff);
    const allowed = new Set<number>(v.allowedChangedOffsets);
    expect(Object.keys(diff).every((k) => allowed.has(Number(k)))).toBe(true);
    expect(generalChecksumOk(out)).toBe(true);
  });

  it.each<any>(G.invalid)("invalid: $name", (v) => {
    const base = BASES[v.base]!;
    expect(() => encodeGeneral(apply(decodeGeneral(base), v.changes), base)).toThrow(GeneralError);
  });

  it("fuzz: arbitrary headers decode as stated and round-trip identically", () => {
    expect(G.fuzz.length).toBeGreaterThan(0);
    for (const v of G.fuzz) {
      const h = fromHex(v.headerHex);
      const cfg = decodeGeneral(h);
      expect(cfg).toEqual(v.fields);
      expect(toHex(encodeGeneral(cfg, h))).toBe(v.headerHex);
    }
  });
});

describe("general edge cases", () => {
  it("leaves a bad checksum alone unless something is edited", () => {
    const h = Uint8Array.from(BASES.clean!);
    h[CHECKSUM_OFFSET] = h[CHECKSUM_OFFSET]! ^ 0xff;
    expect(generalChecksumOk(h)).toBe(false);
    expect(encodeGeneral(decodeGeneral(h), h)).toEqual(h);
    const edited = encodeGeneral({ ...decodeGeneral(h), keyBeeps: false }, h);
    expect(generalChecksumOk(edited)).toBe(true);
  });

  it("rejects short input", () => {
    expect(() => decodeGeneral(new Uint8Array(100))).toThrow(GeneralError);
  });
});

describe("ScannerImage general + raw-stream files", () => {
  const withGeneral = () => {
    const data = buildImage([rawRecord()]);
    data.set(BASES.noise!, 0);
    return data;
  };

  it("get/setGeneral edits only the header and fixes the checksum", () => {
    const data = withGeneral();
    const img = new ScannerImage(data);
    img.setGeneral({ ...img.getGeneral(), displayContrast: 21 });
    const out = img.toBytes();
    expect(out[9]).toBe(21);
    expect(generalChecksumOk(out)).toBe(true);
    expect(out.slice(GENERAL_LEN)).toEqual(data.slice(GENERAL_LEN));
  });

  it("accepts a settings byte 2 other than 3F (header check is signature only)", () => {
    const data = withGeneral();
    data[2] = 0x2f;
    expect(() => new ScannerImage(data)).not.toThrow();
  });

  it("converts to and from a raw-stream file losslessly", () => {
    const data = buildImage([rawRecord()]);
    const file = toStreamFile(data);
    expect(file.length).toBe(STREAM_FILE_SIZE);
    expect(STREAM_FILE_SIZE).toBe(67452);
    expect(imageFromFileBytes(file)).toEqual(data);
    expect(imageFromFileBytes(data)).toBe(data); // plain images pass through
  });

  it("rejects a damaged raw-stream file", () => {
    const file = toStreamFile(buildImage([rawRecord()]));
    file[500] = file[500]! ^ 0xff;
    expect(() => imageFromFileBytes(file)).toThrow(ImageError);
    expect(IMAGE_SIZE).toBe(65408);
  });
});

describe("LED preset defaults", () => {
  it("match the factory image's presets", () => {
    const factory = G.decode.find((v: any) => v.name === "factory defaults");
    expect(factory.fields.ledPresets).toEqual(LED_PRESET_DEFAULTS.map((p) => [...p]));
  });
});
