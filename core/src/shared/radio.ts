// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the rest of OpenPSR needs to know about a kind of scanner. A radio type is
 * one memory layout and transfer protocol (a folder under radios/), shared by one
 * or more scanner models that the software does not tell apart. Codecs are not part
 * of this interface: there is only one radio type so far, and callers import its
 * codecs directly.
 */
import type { Progress, SerialLink, Timing } from "./link";

export interface SerialSettings {
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: "none" | "even" | "odd";
  flowControl: "none" | "hardware";
  dataTerminalReady: boolean;
  requestToSend: boolean;
}

export interface TransferOptions {
  onProgress?: Progress;
  timing?: Partial<Timing>;
}

function joinWords(parts: readonly string[]): string {
  if (parts.length < 3) return parts.join(" and ");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Joins the brands. A brand with two models already holds an "and", so the next brand gets a comma before its own: "GRE PSR-500 and PSR-600, and RadioShack PRO-106 and PRO-651". */
function joinBrands(parts: readonly string[]): string {
  if (parts.length === 2 && parts[0]!.includes(" and ")) return `${parts[0]}, and ${parts[1]}`;
  return joinWords(parts);
}

/**
 * Names the models for a sentence, one brand at a time: ["RadioShack PRO-651", "RadioShack PRO-652"]
 * becomes "RadioShack PRO-651 and PRO-652".
 */
export function describeModels(models: readonly string[]): string {
  const brands: Array<{ brand: string; names: string[] }> = [];
  for (const model of models) {
    const space = model.indexOf(" ");
    const brand = space < 0 ? "" : model.slice(0, space);
    const name = space < 0 ? model : model.slice(space + 1);
    const group = brands.find((g) => g.brand === brand);
    if (group) group.names.push(name);
    else brands.push({ brand, names: [name] });
  }
  return joinBrands(brands.map((g) => `${g.brand ? `${g.brand} ` : ""}${joinWords(g.names)}`));
}

/** "RadioShack PRO-651 and PRO-652 have been validated" ("has" for one model): the notice shown before a write. */
export function validatedNotice(models: readonly string[]): string {
  return `${describeModels(models)} ${models.length === 1 ? "has" : "have"} been validated`;
}

export interface RadioDefinition {
  id: string;
  name: string;
  imageSize: number;
  serial: SerialSettings;
  /** The models (brand and model, such as "RadioShack PRO-652") reading and writing have been checked on; shown to the user before a write. */
  validatedOn: readonly string[];
  /** Reasons `data` is not an image of this radio type (empty array = OK). */
  validateImage(data: Uint8Array): string[];
  /** Reasons `data` must not be written: it is not an image of this type, or what it holds is broken. */
  writeBlockers(data: Uint8Array): string[];
  /** Sends a harmless status request; false when the scanner gives no valid answer. */
  isResponding(link: SerialLink, timing?: Partial<Timing>): Promise<boolean>;
  readImage(link: SerialLink, opts?: TransferOptions): Promise<Uint8Array>;
  /** The bare write: no backup and no read-back. Use `safeUpload`. */
  writeImage(link: SerialLink, image: Uint8Array, opts?: TransferOptions): Promise<void>;
  /** Waits for the scanner to answer again after a write. */
  waitForScanner(link: SerialLink, timeoutMs?: number, timing?: Partial<Timing>): Promise<boolean>;
}
