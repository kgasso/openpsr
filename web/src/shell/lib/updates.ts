// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Registering the service worker and handing a new version to the user. No DOM here so it is
 * unit-testable; src/pwa.ts connects it to the browser.
 *
 * The rule: the page is never reloaded unless the user asked for it in this tab, because a radio
 * transfer or unsaved edits may be in progress. A new version installs, waits, and is only told to
 * take over by `apply()`. If another tab does that, this one is told a new version is ready and
 * keeps running.
 */

export interface WorkerHandle {
  readonly state: string;
  postMessage(message: unknown): void;
  addEventListener(type: "statechange", listener: () => void): void;
}

export interface RegistrationHandle {
  readonly installing: WorkerHandle | null;
  readonly waiting: WorkerHandle | null;
  readonly active: WorkerHandle | null;
  addEventListener(type: "updatefound", listener: () => void): void;
  update(): Promise<unknown>;
}

export interface ContainerHandle {
  /** The worker controlling this page, if any. */
  readonly controller: unknown;
  register(url: string, options: { scope: string; updateViaCache: "none" }): Promise<RegistrationHandle>;
  addEventListener(type: "controllerchange", listener: () => void): void;
}

/** "ready": a new version can be switched to. "applying": the user asked for it. */
export type UpdateState = "none" | "ready" | "applying";

export class Updater {
  state: UpdateState = "none";
  private container: ContainerHandle | null = null;
  private registration: RegistrationHandle | null = null;
  private listeners = new Set<() => void>();
  private requested = false;

  constructor(
    private readonly reload: () => void,
    /** True while the page must not be reloaded (a radio transfer is running). */
    private readonly busy: () => boolean,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(state: UpdateState): void {
    if (this.state === state) return;
    this.state = state;
    this.listeners.forEach((l) => l());
  }

  /** Register `sw.js` beside the page. Rejects if the browser refuses; the app works without it. */
  async start(container: ContainerHandle): Promise<void> {
    this.container = container;
    let controlled = !!container.controller;
    container.addEventListener("controllerchange", () => {
      const replaced = controlled; // false: the first worker taking over a page that had none
      controlled = true;
      if (this.requested) {
        this.requested = false;
        if (!this.busy()) return this.reload();
        this.set("ready");
      } else if (replaced) this.set("ready"); // another tab switched versions
    });
    const registration = await container.register("./sw.js", { scope: "./", updateViaCache: "none" });
    this.registration = registration;
    registration.addEventListener("updatefound", () => this.watch(registration.installing));
    this.watch(registration.installing);
    if (registration.waiting && registration.active) this.set("ready");
  }

  private watch(worker: WorkerHandle | null): void {
    if (!worker) return;
    const look = () => {
      // With no active worker this is the first install, not an update.
      const active = this.registration?.active;
      if (worker.state === "installed" && active && active !== worker && this.state === "none") this.set("ready");
    };
    worker.addEventListener("statechange", look);
    look();
  }

  /** Ask the server whether there is a newer version. Quietly does nothing when offline. */
  check(): void {
    this.registration?.update().catch(() => {});
  }

  /** The user chose to update. Returns false, and does nothing, while the page is busy. */
  apply(): boolean {
    if (this.busy()) return false;
    const waiting = this.registration?.waiting;
    if (!waiting) {
      this.reload(); // already switched by another tab
      return true;
    }
    this.requested = true;
    this.set("applying");
    waiting.postMessage("skip-waiting"); // the reload follows on "controllerchange"
    return true;
  }
}
