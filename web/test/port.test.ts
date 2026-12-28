// SPDX-License-Identifier: GPL-3.0-or-later
import type { WebSerialPortLike } from "@openpsr/core";
import { describe, expect, it } from "vitest";
import { choosePort } from "../src/shell/lib/port";

const failing = (e: unknown) => ({ requestPort: () => Promise.reject(e) });

describe("choosePort", () => {
  it("gives the port chosen, and null when the picker is closed", async () => {
    const port = {} as WebSerialPortLike;
    expect(await choosePort({ requestPort: async () => port })).toBe(port);
    expect(await choosePort(failing(new DOMException("No port selected by the user.", "NotFoundError")))).toBeNull();
  });

  it("goes by the kind of error, not its words", async () => {
    expect(await choosePort(failing(new DOMException("any words", "NotFoundError")))).toBeNull();
    const other = new DOMException("The operation was canceled.", "NetworkError");
    await expect(choosePort(failing(other))).rejects.toBe(other);
  });
});
