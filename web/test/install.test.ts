// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type InstallEventSource, type InstallPromptEvent, Installer } from "../src/shell/lib/install";

function setup() {
  const handlers: Record<string, (e?: InstallPromptEvent) => void> = {};
  const source = { addEventListener: (type: string, fn: (e?: InstallPromptEvent) => void) => (handlers[type] = fn) } as unknown as InstallEventSource;
  const calls = { prevented: 0, prompted: 0, changed: 0 };
  const offer: InstallPromptEvent = { preventDefault: () => void calls.prevented++, prompt: async () => void calls.prompted++ };
  const installer = new Installer();
  installer.subscribe(() => calls.changed++);
  installer.start(source);
  return { installer, calls, offerNow: () => handlers.beforeinstallprompt!(offer), installed: () => handlers.appinstalled!() };
}

describe("Installer", () => {
  it("offers nothing until the browser does", async () => {
    const { installer, calls } = setup();
    expect(installer.available).toBe(false);
    await installer.install();
    expect(calls.prompted).toBe(0);
  });

  it("keeps the browser's offer and opens its dialog once", async () => {
    const { installer, calls, offerNow } = setup();
    offerNow();
    expect(installer.available).toBe(true);
    expect(calls.prevented).toBe(1);
    const first = installer.install();
    expect(calls.prompted).toBe(1); // opened within the click, before anything is awaited
    await Promise.all([first, installer.install()]);
    expect(calls.prompted).toBe(1);
    expect(installer.available).toBe(false);
    offerNow(); // offered again, e.g. after the user cancelled
    expect(installer.available).toBe(true);
  });

  it("withdraws the offer when the app gets installed another way", () => {
    const { installer, calls, offerNow, installed } = setup();
    offerNow();
    installed();
    expect(installer.available).toBe(false);
    expect(calls.changed).toBe(2);
  });
});
