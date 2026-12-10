// SPDX-License-Identifier: GPL-3.0-or-later
/** Build step for offline use: writes sw.js into the built site with the list of files to keep. */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";

const source = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

/** Every file under `dir`, as paths relative to it with forward slashes. */
const walk = (dir: string, root = dir): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path, root) : [relative(root, path).split(sep).join("/")];
  });

export function serviceWorker(): Plugin {
  let outDir = "";
  return {
    name: "openpsr-service-worker",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== `${server.config.base}sw.js`) return next();
        res.setHeader("Content-Type", "text/javascript");
        res.setHeader("Cache-Control", "no-store");
        res.end(source("./dev-sw.js"));
      });
    },
    // The bundle and the files from public/ are all on disk by now.
    writeBundle() {
      const files = walk(outDir)
        // social.png is only for link previews on other sites, never shown by the app
        .filter((f) => f !== "sw.js" && f !== "social.png" && !f.endsWith(".map"))
        .sort();
      const template = source("./sw.js");
      const hash = createHash("sha256").update(template);
      const list = files.map((f) => {
        const contents = readFileSync(join(outDir, f));
        hash.update(`\0${f}\0`).update(contents);
        // The page itself is kept as "./": some hosts redirect index.html there.
        const path = f === "index.html" ? "./" : `./${f}`;
        // The browser refuses a download that does not match this.
        return [path, `sha256-${createHash("sha256").update(contents).digest("base64")}`];
      });
      const code = template
        .replace('"__VERSION__"', () => JSON.stringify(hash.digest("hex").slice(0, 16)))
        .replace("= __FILES__;", () => `= ${JSON.stringify(list)};`);
      writeFileSync(join(outDir, "sw.js"), code);
    },
  };
}
