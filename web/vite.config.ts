import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { serviceWorker } from "./pwa/plugin";

/** The commit being built: from CI if it says, else from git, else nothing (a copy without history). */
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const hash = commit();

// Relative base so the built site works from any path (e.g. GitHub Pages).
export default defineConfig({
  base: "./",
  // Shown at the foot of the page, for bug and compatibility reports.
  define: { __APP_VERSION__: JSON.stringify(hash ? `${version} (${hash})` : version) },
  plugins: [serviceWorker()],
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
});
