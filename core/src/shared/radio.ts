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

export interface RadioDefinition {
  id: string;
  name: string;
  imageSize: number;
  serial: SerialSettings;
  /** The one model reading and writing have been checked on; shown to the user before a write. */
  validatedOn: string;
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
