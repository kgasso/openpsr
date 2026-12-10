// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * A compatibility report, filled in from what this session knows: the app's version, the operating
 * system and browser, the Read from radio message log and how a write ended. It opens GitHub's
 * compatibility-report form (.github/ISSUE_TEMPLATE/compatibility-report.yml) with those fields set;
 * the user adds the scanner model and firmware, checks everything and posts it. Nothing is sent until
 * then. DOM-free: the browser's details are passed in.
 */

export const REPORT_FORM = "https://github.com/kgasso/openpsr/issues/new";

/** What the session has seen, kept for the report: the last read's log and outcome, and the last write's. */
export interface ReportFacts {
  readLog: string[];
  read: "ok" | "failed" | null;
  write: "verified" | "failed" | null;
}

export const sessionFacts: ReportFacts = { readLog: [], read: null, write: null };

export function noteRead(log: readonly string[], ok: boolean): void {
  sessionFacts.readLog = [...log];
  sessionFacts.read = ok ? "ok" : "failed";
}

export function noteWrite(ok: boolean): void {
  sessionFacts.write = ok ? "verified" : "failed";
}

/** The browser's details, as navigator gives them (userAgentData only in Chromium browsers). */
export interface BrowserInfo {
  userAgent: string;
  brands?: ReadonlyArray<{ brand: string; version: string }>;
  platform?: string;
  /** high-entropy platformVersion; on Windows a major version of 13 or more is Windows 11 */
  platformVersion?: string;
}

/** "Windows 11, Edge 140", as well as the browser lets us tell. */
export function describeSystem(b: BrowserInfo): string {
  const ua = b.userAgent;
  const brand = (name: string) => b.brands?.find((x) => x.brand === name)?.version;
  const browser =
    (brand("Microsoft Edge") && `Edge ${brand("Microsoft Edge")}`) ||
    (brand("Opera") && `Opera ${brand("Opera")}`) ||
    (brand("Google Chrome") && `Chrome ${brand("Google Chrome")}`) ||
    (/Edg\/(\d+)/.exec(ua) && `Edge ${/Edg\/(\d+)/.exec(ua)![1]}`) ||
    (/OPR\/(\d+)/.exec(ua) && `Opera ${/OPR\/(\d+)/.exec(ua)![1]}`) ||
    (/Chrome\/(\d+)/.exec(ua) && `Chrome ${/Chrome\/(\d+)/.exec(ua)![1]}`) ||
    (/Firefox\/(\d+)/.exec(ua) && `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}`) ||
    (/Version\/(\d+).*Safari/.exec(ua) && `Safari ${/Version\/(\d+).*Safari/.exec(ua)![1]}`) ||
    "browser not known";
  const platform = b.platform || (/Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "Chrome OS" : /Android/.test(ua) ? "Android" : /Linux/.test(ua) ? "Linux" : "");
  const major = Number((b.platformVersion ?? "").split(".")[0]);
  const os = platform === "Windows" && b.platformVersion ? `Windows ${major >= 13 ? "11" : "10"}` : platform || "operating system not known";
  return `${os}, ${browser}`;
}

const MAX_LOG = 1500;

/** The link to the report form with the known fields filled in. */
export function reportUrl(version: string, system: string, facts: ReportFacts): string {
  const q = new URLSearchParams({ template: "compatibility-report.yml", tool: "Web app", version, system });
  let log = facts.readLog.join("\n");
  if (log.length > MAX_LOG) log = `…\n${log.slice(-MAX_LOG)}`;
  if (log) q.set("link", log);
  if (facts.read === "failed") q.set("download", "No (details below)");
  if (facts.write === "verified") q.set("roundtrip", "Yes, written and read back identical");
  else if (facts.write === "failed") q.set("roundtrip", "No, mismatch or error (details below)");
  return `${REPORT_FORM}?${q.toString()}`;
}
