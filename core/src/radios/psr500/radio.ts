// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The GRE PSR-500 family as a radio type: one 65,408-byte memory layout and one
 * transfer protocol for ten models, as far as factory-default images show
 * (docs/radios/psr500/memory-map.md, "Models"). Only the PSR-500, PSR-600, PRO-106, PRO-197, PRO-651 and PRO-652 are validated.
 */
import type { RadioDefinition } from "../../shared/radio";
import { imageFaults } from "./checks";
import { validateImage } from "./image";
import { DEFAULT_BAUD, IMAGE_SIZE, getStatus, readImage, waitForScanner, writeImage } from "./transport";

export const PSR500: RadioDefinition = {
  id: "psr500",
  name: "GRE PSR-500 family",
  imageSize: IMAGE_SIZE,
  serial: {
    baudRate: DEFAULT_BAUD,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "none",
    dataTerminalReady: true,
    requestToSend: true,
  },
  validatedOn: ["GRE PSR-500", "GRE PSR-600", "RadioShack PRO-106", "RadioShack PRO-197", "RadioShack PRO-651", "RadioShack PRO-652"],
  validateImage,
  writeBlockers: (data) => imageFaults(data).map((f) => f.message),
  isResponding: async (link, timing) => (await getStatus(link, timing)) !== null,
  readImage,
  writeImage,
  waitForScanner,
};
