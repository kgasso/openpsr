// SPDX-License-Identifier: GPL-3.0-or-later
/** How keyboard shortcuts are named on this computer: Command and Return on a Mac, Ctrl and Enter elsewhere. */

export interface PlatformInfo {
  /** navigator.userAgentData.platform, where the browser has it (Chromium) */
  uaPlatform?: string;
  /** navigator.platform, which is deprecated but still there in every browser */
  platform?: string;
  userAgent?: string;
}

/** True on macOS, and on iPadOS and iOS, where the same key names are used. */
export function isMacPlatform(p: PlatformInfo): boolean {
  const text = p.uaPlatform || p.platform || "";
  if (text) return /mac|iphone|ipad|ipod/i.test(text);
  return /Macintosh|iPhone|iPad/i.test(p.userAgent ?? "");
}

export function onMac(): boolean {
  if (typeof navigator === "undefined") return false;
  const n = navigator as Navigator & { userAgentData?: { platform?: string } };
  return isMacPlatform({ uaPlatform: n.userAgentData?.platform, platform: n.platform, userAgent: n.userAgent });
}

/** A shortcut such as "Mod+D" worded for the platform: "Ctrl+D" or "⌘D". Other words are left as they are. */
export function keyLabel(keys: string, mac: boolean): string {
  return keys.replace(/\bMod\+/g, mac ? "⌘" : "Ctrl+").replace(/\bEnter\b/g, mac ? "Return" : "Enter");
}
