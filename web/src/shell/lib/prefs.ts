// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Small choices remembered in this browser. When the browser blocks site storage, reading or writing it throws;
 * the app then works with its defaults and simply forgets the choices.
 */
export function getPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setPref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // blocked or full: not remembered
  }
}
