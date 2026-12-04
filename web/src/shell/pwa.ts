// SPDX-License-Identifier: GPL-3.0-or-later
/** Offline use in the browser: the built app registers its service worker; the dev server never does. */
import { type InstallEventSource, Installer } from "./lib/install";
import { transferRunning } from "./lib/transfer";
import { type ContainerHandle, Updater } from "./lib/updates";

const CHECK_EVERY_MS = 60 * 60 * 1000;

export const updater = new Updater(() => location.reload(), transferRunning);
export const installer = new Installer();

export function startOfflineSupport(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  // Listen right away: the browser sends the offer once, soon after the page loads.
  installer.start(window as unknown as InstallEventSource);
  updater.start(navigator.serviceWorker as unknown as ContainerHandle).then(
    () => {
      // An installed app can stay open for days without a navigation to trigger the browser's own check.
      setInterval(() => updater.check(), CHECK_EVERY_MS);
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && updater.check());
    },
    (e) => console.warn("Offline use is unavailable:", e),
  );
}
