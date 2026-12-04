// SPDX-License-Identifier: GPL-3.0-or-later
// Extra checks against real downloads in the gitignored research/ folder.
// Skipped when absent (e.g. a fresh clone). No values from those files are asserted.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatCsv } from "../src";
import {
  ScannerImage,
  channelCsvRows,
  decodeAdvanced,
  decodeGeneral,
  decodeTalkgroup,
  decodeTrunkSystem,
  encodeAdvanced,
  encodeGeneral,
  encodeTalkgroup,
  encodeTrunkSystem,
  listTalkgroups,
  listTrunkSystems,
  generalChecksumOk,
  imageFromFileBytes,
  importChannelsCsv,
  toStreamFile,
} from "../src/radios/psr500";
import { ROOT } from "./helpers";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".bin") ? [p] : [];
  });
}

const dir = join(ROOT, "research", "images");
const files = existsSync(dir) ? walk(dir) : [];

describe.skipIf(files.length === 0)("real images", () => {
  it.each(files.map((f) => [f.slice(dir.length + 1), f]))("%s", (_name, path) => {
    const raw = new Uint8Array(readFileSync(path as string));
    const data = imageFromFileBytes(raw);
    const img = new ScannerImage(data); // accepted: signature is bytes 0-1 only
    expect(generalChecksumOk(data)).toBe(true);
    expect(encodeGeneral(decodeGeneral(data), data)).toEqual(data);
    expect(encodeAdvanced(decodeAdvanced(data), data)).toEqual(data);
    expect(importChannelsCsv(data, formatCsv(channelCsvRows(data))).image).toEqual(data);
    for (const head of listTrunkSystems(data)) {
      expect(encodeTrunkSystem(decodeTrunkSystem(data, head), data, head)).toEqual(data);
    }
    for (const i of listTalkgroups(data)) expect(encodeTalkgroup(decodeTalkgroup(data, i), data, i)).toEqual(data);
    for (const [n, rec] of img.conventionalObjects()) img.setConventional(n, rec);
    expect(img.toBytes()).toEqual(data);
    if (raw.length === 67452) expect(toStreamFile(data)).toEqual(raw); // lossless raw-stream round trip
  });
});
