// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The page's own install button. Chromium browsers send `beforeinstallprompt` when
 * the app can be installed and is not yet; keeping that event is what lets a button
 * open the browser's install dialog. No DOM here so it is unit-testable;
 * src/pwa.ts connects it to the browser.
 */

export interface InstallPromptEvent {
  preventDefault(): void;
  /** Opens the browser's dialog. Needs a user gesture and works once per event. */
  prompt(): Promise<unknown>;
}

export interface InstallEventSource {
  addEventListener(type: "beforeinstallprompt", listener: (e: InstallPromptEvent) => void): void;
  addEventListener(type: "appinstalled", listener: () => void): void;
}

export class Installer {
  private offer: InstallPromptEvent | null = null;
  private listeners = new Set<() => void>();

  /** True while the browser has an install offer we can open. */
  get available(): boolean {
    return this.offer !== null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(offer: InstallPromptEvent | null): void {
    this.offer = offer;
    this.listeners.forEach((l) => l());
  }

  start(source: InstallEventSource): void {
    source.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault(); // our button replaces the browser's own banner
      this.set(e);
    });
    source.addEventListener("appinstalled", () => this.set(null));
  }

  /** Call directly from a click. The button goes away until the browser offers again. */
  async install(): Promise<void> {
    const offer = this.offer;
    if (!offer) return;
    this.set(null);
    await offer.prompt();
  }
}
