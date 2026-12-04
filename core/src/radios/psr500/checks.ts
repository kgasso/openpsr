// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Faults that make an image one that must not be written to a scanner: it is not recognised, or it
 * holds an object that cannot be decoded or a talkgroup with no system. Doubtful but well-formed
 * settings are not faults. Both implementations report the same faults (vectors: checks.json).
 */
import { validateImage } from "./image";
import { decodeSearchObject, decodeSweeper, listSearchObjects, listSweepers } from "./search";
import { decodeTalkgroup, decodeTrunkSystem, listTalkgroups, listTrunkSystems } from "./trunking";

export type FaultArea = "general" | "trunking" | "search" | "sweepers";

export interface ImageFault {
  area: FaultArea;
  message: string;
}

export function imageFaults(data: Uint8Array): ImageFault[] {
  const out: ImageFault[] = validateImage(data).map((p) => ({ area: "general", message: `Image check: ${p}` }));
  if (out.length) return out; // nothing below means anything in an unrecognised image

  const decoding = (area: FaultArea, what: string, decode: () => void) => {
    try {
      decode();
    } catch (e) {
      out.push({ area, message: `${what}: ${(e as Error).message}` });
    }
  };
  const heads = new Set(listTrunkSystems(data));
  for (const h of heads) decoding("trunking", `System at object ${h}`, () => void decodeTrunkSystem(data, h));
  for (const t of listTalkgroups(data)) {
    decoding("trunking", `Talkgroup at object ${t}`, () => {
      const tg = decodeTalkgroup(data, t);
      if (!heads.has(tg.systemIndex)) {
        out.push({ area: "trunking", message: `Talkgroup "${tg.tag}" (object ${t}) belongs to system ${tg.systemIndex}, which does not exist.` });
      }
    });
  }
  for (const h of listSearchObjects(data)) decoding("search", `Search object at ${h}`, () => void decodeSearchObject(data, h));
  for (const h of listSweepers(data)) decoding("sweepers", `Sweeper at ${h}`, () => void decodeSweeper(data, h));
  return out;
}
