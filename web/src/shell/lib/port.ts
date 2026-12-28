// SPDX-License-Identifier: GPL-3.0-or-later
import type { WebSerialLike, WebSerialPortLike } from "@openpsr/core";

/**
 * The browser's serial port picker: the port chosen, or null when it was closed without choosing one. Told by the
 * kind of error and only for this step, so that no later failure can pass for a closed picker.
 */
export async function choosePort(serial: Pick<WebSerialLike, "requestPort">): Promise<WebSerialPortLike | null> {
  try {
    return await serial.requestPort();
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === "NotFoundError" || name === "AbortError") return null;
    throw e;
  }
}
