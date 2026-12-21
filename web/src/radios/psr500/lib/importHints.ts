// SPDX-License-Identifier: GPL-3.0-or-later
import { type ImportKind, detectFormat, isRrSitesFile } from "@openpsr/core/psr500";

/**
 * Why a file belongs on the other tab, in words for the person who chose it, or null when it fits the import it
 * was chosen in. A RadioReference download of one trunked system is a sites file and a talkgroups file, imported
 * together on the Trunking tab; a list of frequencies goes in on the Conventional tab.
 */
export function misplacedFile(kind: ImportKind, rows: readonly (readonly string[])[]): string | null {
  const head = rows[0] ?? [];
  if (kind === "channels") {
    if (isRrSitesFile(head)) {
      return "That is a RadioReference sites file. Make a system from it on the Trunking tab: Import CSV… there reads it together with the system's talkgroups file.";
    }
    if (detectFormat("talkgroups", rows) === "radioreference") {
      return "That is a RadioReference talkgroups file. Import it on the Trunking tab, with the system's sites file: Import CSV… there reads both.";
    }
    return null;
  }
  const format = detectFormat("channels", rows);
  if (format === "radioreference" || format === "chirp") {
    return "That looks like a list of frequencies, which are conventional channels. Import it on the Conventional tab: CSV ▾, then Import CSV….";
  }
  return null;
}
