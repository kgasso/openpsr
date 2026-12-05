// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import swTemplate from "../pwa/sw.js?raw";
import { beginTransfer, transferRunning } from "../src/shell/lib/transfer";
import { type ContainerHandle, type RegistrationHandle, Updater, type WorkerHandle } from "../src/shell/lib/updates";

class FakeWorker implements WorkerHandle {
  messages: unknown[] = [];
  private listeners: Array<() => void> = [];
  constructor(public state = "installing") {}
  postMessage(m: unknown) {
    this.messages.push(m);
  }
  addEventListener(_: "statechange", l: () => void) {
    this.listeners.push(l);
  }
  become(state: string) {
    this.state = state;
    this.listeners.forEach((l) => l());
  }
}

class FakeRegistration implements RegistrationHandle {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  private found: Array<() => void> = [];
  addEventListener(_: "updatefound", l: () => void) {
    this.found.push(l);
  }
  update = () => Promise.reject(new Error("offline"));
  /** A new worker downloads and finishes installing. */
  install(): FakeWorker {
    const w = new FakeWorker();
    this.installing = w;
    this.found.forEach((l) => l());
    this.installing = null;
    this.waiting = w;
    w.become("installed");
    return w;
  }
}

async function setup(opts: { controlled: boolean; waiting?: boolean }) {
  const registration = new FakeRegistration();
  if (opts.controlled) registration.active = new FakeWorker("activated");
  if (opts.waiting) registration.waiting = new FakeWorker("installed");
  let change = () => {};
  const container: ContainerHandle = {
    controller: opts.controlled ? {} : null,
    register: async () => registration,
    addEventListener: (_, l) => void (change = l),
  };
  const page = { reloads: 0, busy: false };
  const updater = new Updater(
    () => page.reloads++,
    () => page.busy,
  );
  await updater.start(container);
  return { updater, registration, page, controllerChange: () => change() };
}

describe("Updater", () => {
  it("says nothing about the first install, or the first worker taking over", async () => {
    const t = await setup({ controlled: false });
    t.registration.install();
    t.controllerChange();
    expect([t.updater.state, t.page.reloads]).toEqual(["none", 0]);
  });

  it("offers a new version and reloads only after the user chooses it", async () => {
    const t = await setup({ controlled: true });
    const w = t.registration.install();
    expect([t.updater.state, t.page.reloads, w.messages]).toEqual(["ready", 0, []]);
    expect(t.updater.apply()).toBe(true);
    expect([t.updater.state, t.page.reloads, w.messages]).toEqual(["applying", 0, ["skip-waiting"]]);
    t.controllerChange();
    expect(t.page.reloads).toBe(1);
  });

  it("offers a version that was already waiting when the page opened", async () => {
    const t = await setup({ controlled: true, waiting: true });
    expect(t.updater.state).toBe("ready");
  });

  it("does not reload when another tab switches versions", async () => {
    const t = await setup({ controlled: true });
    t.registration.install();
    t.registration.waiting = null;
    t.controllerChange();
    expect([t.updater.state, t.page.reloads]).toEqual(["ready", 0]);
    t.updater.apply();
    expect(t.page.reloads).toBe(1);
  });

  it("refuses to update during a transfer, including one that starts while switching", async () => {
    const t = await setup({ controlled: true });
    const w = t.registration.install();
    t.page.busy = true;
    expect(t.updater.apply()).toBe(false);
    expect(w.messages).toEqual([]);
    t.page.busy = false;
    t.updater.apply();
    t.page.busy = true;
    t.controllerChange();
    expect([t.updater.state, t.page.reloads]).toEqual(["ready", 0]);
  });

  it("ignores a failed update check", async () => {
    const t = await setup({ controlled: true });
    t.updater.check();
  });

  it("knows while a transfer is running", () => {
    const a = beginTransfer({ locks: null });
    const b = beginTransfer({ locks: null });
    a.end();
    a.end();
    expect(transferRunning()).toBe(true);
    b.end();
    expect(transferRunning()).toBe(false);
  });
});

// ------------------------------------------------------------------ the service worker itself

const SCOPE = "https://example.test/tools/openpsr/";

function loadWorker(existing: string[] = []) {
  const handlers: Record<string, (e: any) => void> = {};
  const stores = new Map<string, Map<string, string>>(existing.map((n) => [n, new Map()]));
  const log = { skipped: 0, claimed: 0, requested: [] as Request[] };
  const self = {
    registration: { scope: SCOPE },
    clients: { claim: async () => void log.claimed++ },
    skipWaiting: () => void log.skipped++,
    addEventListener: (type: string, l: (e: any) => void) => void (handlers[type] = l),
  };
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
    open: async (n: string) => {
      const files = stores.get(n) ?? new Map<string, string>();
      stores.set(n, files);
      return {
        addAll: async (requests: Request[]) => requests.forEach((r) => (log.requested.push(r), files.set(r.url, `cached ${r.url}`))),
        match: async (url: string) => files.get(url),
      };
    },
  };
  const code = swTemplate.replace('"__VERSION__"', '"v2"').replace("= __FILES__;", '= [["./", "sha256-page"], ["./assets/app.js", "sha256-app"]];');
  new Function("self", "caches", "fetch", code)(self, caches, async () => "network");

  const run = async (type: string) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]!({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  /** What the worker answers with, or undefined when it leaves the request to the browser. */
  const get = async (url: string, mode = "cors", method = "GET") => {
    let answer: Promise<unknown> | undefined;
    handlers.fetch!({ request: { url, mode, method }, respondWith: (p: Promise<unknown>) => (answer = p) });
    return answer;
  };
  return { handlers, stores, log, run, get };
}

describe("service worker", () => {
  it("installs beside the running version without taking over", async () => {
    const w = loadWorker();
    await w.run("install");
    expect([...w.stores.get(`openpsr|${SCOPE}|v2`)!.keys()]).toEqual([SCOPE, `${SCOPE}assets/app.js`]);
    expect(w.log.skipped).toBe(0);
    w.handlers.message!({ data: "something else" });
    expect(w.log.skipped).toBe(0);
    w.handlers.message!({ data: "skip-waiting" });
    expect(w.log.skipped).toBe(1);
  });

  it("asks the server for each file afresh and accepts only the build's own contents", async () => {
    const w = loadWorker();
    await w.run("install");
    expect(w.log.requested.map((r) => [r.url, r.integrity, r.cache])).toEqual([
      [SCOPE, "sha256-page", "reload"],
      [`${SCOPE}assets/app.js`, "sha256-app", "reload"],
    ]);
  });

  it("removes only this app's older caches", async () => {
    const other = ["unrelated", `openpsr|${SCOPE}beta/|v1`];
    const w = loadWorker([`openpsr|${SCOPE}|v1`, ...other]);
    await w.run("install");
    await w.run("activate");
    expect([...w.stores.keys()].sort()).toEqual([...other, `openpsr|${SCOPE}|v2`].sort());
  });

  it("answers the built files under its sub-path and nothing else", async () => {
    const w = loadWorker();
    await w.run("install");
    const page = `cached ${SCOPE}`;
    expect(await w.get(SCOPE, "navigate")).toBe(page);
    expect(await w.get(`${SCOPE}index.html?from=bookmark#x`, "navigate")).toBe(page);
    expect(await w.get(`${SCOPE}assets/app.js`)).toBe(`cached ${SCOPE}assets/app.js`);
    expect(await w.get(`${SCOPE}other.html`, "navigate")).toBeUndefined();
    expect(await w.get(`${SCOPE}assets/app.js?v=2`)).toBeUndefined();
    expect(await w.get("https://example.test/", "navigate")).toBeUndefined();
    expect(await w.get(SCOPE, "cors", "POST")).toBeUndefined();
  });

  it("falls back to the network if the browser dropped a cached file", async () => {
    const w = loadWorker();
    expect(await w.get(`${SCOPE}assets/app.js`)).toBe("network");
  });
});
