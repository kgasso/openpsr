// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { serviceWorker } from "../pwa/plugin";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** The sw.js the build step writes for a site made of `files`. */
function build(files: Record<string, string>): { version: string; files: Array<[string, string]> } {
  const root = mkdtempSync(join(tmpdir(), "openpsr-sw-"));
  dirs.push(root);
  mkdirSync(join(root, "assets"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const plugin = serviceWorker() as unknown as { configResolved(c: unknown): void; writeBundle(): void };
  plugin.configResolved({ root, build: { outDir: "." } });
  plugin.writeBundle();
  const code = readFileSync(join(root, "sw.js"), "utf8");
  return {
    version: JSON.parse(/^const VERSION = (.*);$/m.exec(code)![1]!),
    files: JSON.parse(/^const FILES = (.*);$/m.exec(code)![1]!),
  };
}

const sri = (text: string) => `sha256-${createHash("sha256").update(text).digest("base64")}`;

describe("service worker build step", () => {
  it("lists each built file with the fingerprint of its contents", () => {
    const sw = build({ "index.html": "<p>page</p>", "assets/app.js": "app()", "assets/app.js.map": "{}" });
    expect(sw.files).toEqual([
      ["./assets/app.js", sri("app()")],
      ["./", sri("<p>page</p>")],
    ]);
  });

  it("names a new version when any file changes", () => {
    const one = build({ "index.html": "<p>one</p>" });
    expect(build({ "index.html": "<p>one</p>" }).version).toBe(one.version);
    expect(build({ "index.html": "<p>two</p>" }).version).not.toBe(one.version);
  });
});
