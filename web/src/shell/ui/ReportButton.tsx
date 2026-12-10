// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "preact/hooks";
import { type BrowserInfo, describeSystem, reportUrl, sessionFacts } from "../lib/compatReport";

interface UADataLike {
  brands?: ReadonlyArray<{ brand: string; version: string }>;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string; fullVersionList?: ReadonlyArray<{ brand: string; version: string }> }>;
}

/** The browser's details: Chromium's userAgentData where it has them, else the user agent string. */
async function browserInfo(): Promise<BrowserInfo> {
  const data = (navigator as unknown as { userAgentData?: UADataLike }).userAgentData;
  const info: BrowserInfo = { userAgent: navigator.userAgent, brands: data?.brands, platform: data?.platform };
  try {
    const more = await data?.getHighEntropyValues?.(["platformVersion"]);
    if (more?.platformVersion) info.platformVersion = more.platformVersion;
  } catch {
    /* the browser keeps them to itself */
  }
  return info;
}

/**
 * Opens GitHub's compatibility report form in a new tab, with the version, system, read log and write
 * result already filled in. The user adds the scanner model and firmware and posts it themselves.
 */
export function ReportButton(props: { small?: boolean }) {
  const [system, setSystem] = useState(() => describeSystem({ userAgent: navigator.userAgent }));
  useEffect(() => {
    let live = true;
    browserInfo().then((b) => live && setSystem(describeSystem(b)));
    return () => void (live = false);
  }, []);
  return (
    <a
      class={`btn${props.small ? " small" : ""}`}
      href={reportUrl(__APP_VERSION__, system, sessionFacts)}
      target="_blank"
      rel="noopener noreferrer"
      title="Opens a compatibility report on GitHub with what this session knows filled in. Add your scanner's model and firmware, check it, and post it (a GitHub account is needed)."
    >
      Report compatibility…
    </a>
  );
}
