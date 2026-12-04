// SPDX-License-Identifier: GPL-3.0-or-later
/** Every radio type OpenPSR knows. */
import type { RadioDefinition } from "../shared/radio";
import { PSR500 } from "./psr500/radio";

export const RADIOS: readonly RadioDefinition[] = [PSR500];
