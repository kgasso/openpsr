# Changelog

What changed in each release of OpenPSR, for people who use it. Downloads and
full notes are on the [releases page](https://github.com/kgasso/openpsr/releases).

## 0.7.0 (beta) - not yet released

### Added

- **Quick add…** on the Conventional tab adds common US channels: FRS/GMRS, MURS,
  CB, amateur calling and business. Choose which ones, their scan lists, and
  whether the scanner shows the tone or code it hears (it does by default).

### Changed

- The arrow keys in a spreadsheet table now select the row too, so **Duplicate**
  and **Delete** act on the row you moved to.
- **Go to…** puts the keyboard on the row it finds, ready to edit.
- Working on the code now needs Node 22.12 or newer (Vite 8 and Vitest 5).

### Fixed

- Using the app without a mouse:
  - In a spreadsheet table, Enter and Space now work on the column headings, row
    checkboxes and pencils. They edited the selected cell instead.
  - **Esc** leaves the cells, so Tab can go on to the rest of the page.
  - Tab stays inside an open dialog instead of going to the page behind it.
  - The Open, Save and CSV menus work with the arrow keys, and Esc closes them.
- Moving up a table with the arrow keys no longer hides the cell behind the bar
  at the top of the page.
- The suggestions for a cell near the bottom of the window open above it, where
  they can be seen.
- With the scanner's memory full, Enter on the bottom row says so right away
  instead of opening a blank row that could not be kept.

## 0.6.1 (beta) - 2026-12-28

### Added

- Spreadsheet editing: **Enter** on the bottom row starts a new, blank row for
  channels, talkgroups, searches and sweepers. It is added once you type in it.

### Changed

- The command line no longer replaces an existing file without asking: every
  command that writes one with `-o` now needs `--force` for that, and never writes
  over the image it reads. **Scripts that reuse an output file need `--force`.**
- **Recent downloads** keeps reads, backups and **Save all folders** copies under
  separate limits.
- An image whose settings checksum is wrong, from a damaged file or a write that
  was cut short, is no longer written to a scanner or a V-Scanner folder. Repair
  it with **Repair checksum** on the Problems tab or `openpsr repair-checksum`,
  after looking over the settings.
- Channel names take only plain ASCII characters without control characters (such
  as a pasted tab), as all other names already did.
- The Problems tab and `openpsr check` warn about delay, squelch and backlight
  values that are not known settings. **Export CSV** and `openpsr export` say so
  too, and **Save**, `dump`, `convert` and the editing commands say when the
  image has errors that stop a write.
- CSV import refuses a tone or code given by a place that is not in the list,
  such as `ctcss:#200`.
- `openpsr apply` refuses delay, squelch, backlight, dwell and ROAM values that
  the web app does not offer. Before, it took a delay of 1.3 s, which a CSV
  import then refused.

### Fixed

- Two open tabs no longer overwrite each other's autosave. Each keeps its own,
  and copies left by closed tabs are offered when the app opens.
- An error during a transfer is no longer reported as "No port was chosen" when
  its text mentions canceling.
- **Save all folders** in a browser that cannot save into a directory could push
  its own first copies, and older backups, out of **Recent downloads**.
- A write cut short by a loose cable now says that the scanner's memory may be
  incomplete and how to recover, in the app and on the command line, also after
  Ctrl+C.
- The browser asks before the page is closed during a transfer, or before the
  last change is kept.
- CSV files: a quote mark inside a cell (`Tower 5" mast`) no longer swallows the
  rows after it, and a quote that is never closed is reported.
- CSV import: a channel or talkgroup deleted by a file can be added again by a
  later row of the same file.
- Ctrl+Z no longer changes the image behind an open dialog, and a file dropped on
  the page while a dialog is open is not opened.
- V-Scanner: a link that fails at the end no longer hides the real error or
  turns a finished write into a failure.
- A port that could not be set up is closed again, so trying again works.
- The app opens when the browser blocks site storage; it then forgets your choices.

## 0.6.0 (beta) - 2026-12-22

OpenPSR is now **beta**.

### Added

- **Spreadsheet-style editing** of conventional channels, talkgroups, trunking
  systems, searches and sweepers. Switch a table between Dialog and
  Spreadsheet, type into cells, copy, paste and fill down.
- **Go to** (Ctrl+K, or Command+K on a Mac): jump to a channel, talkgroup,
  system, search or sweeper by name, frequency or talkgroup ID.
- **Scan order** view on the Scanlist mapping tab: what each scan list scans, in
  order, and why anything is skipped.
- **One-click fixes** for many rows on the Problems tab.
- **Compare two image files**: **Compare with another file…** in the web app,
  `openpsr diff` on the command line.
- **Unassigned talkgroups**, which have no system, can be edited, assigned to a
  system or deleted.
- `openpsr list`, `trunking` and `search` read ARC500 `.gr5` files.
- A guide to programming an area from RadioReference.
- The **PSR-500 and PSR-600** are validated, joining the PRO-106, PRO-197,
  PRO-651 and PRO-652.

### Changed

- The toolbar has **Open** and **Save** menus, and the channel and talkgroup
  tables have a **CSV** menu.
- The write dialog is shorter. It asks you to confirm that there is no backup
  only when you turn the backup off.
- A talkgroup with no system is a warning on the Problems tab and no longer
  blocks a write.
- The warning about trunking systems with no talkgroups now leaves alone a
  system that holds a wildcard, which a scanner does scan.
- A CSV file opened on the wrong tab now says which tab to use.
- The squelch accepts a NAC written `$293` or `0x293`, and reads `$F7E` (any
  NAC) as the Search squelch.

### Fixed

- `openpsr system-import --site` accepts a region and site written with leading
  zeros, such as `2.001`.

## 0.5.2 (alpha) - 2026-12-18

### Added

- **Tune to** box on the Remote tab.
- A warning for trunking systems with no talkgroups.
- The **PRO-106 and PRO-197** are validated.

## 0.5.1 (alpha) - 2026-12-15

### Added

- **One system per site** when importing a large system from RadioReference
  files.
- **Firefox** 151 or later works, as do Chrome, Edge and Opera.

### Changed

- TDMA (P25 Phase 2) talkgroups are left out of imports by default.
- Clearer notes when making a system, and quieter imports of county frequency
  lists.

### Fixed

- EDACS and LTR systems keep their channel positions.
- LTR talkgroup IDs are converted from area, home repeater and user.

## 0.5.0 (alpha) - 2026-12-10

### Added

- **One Import CSV** for channels and talkgroups, which recognizes OpenPSR,
  RadioReference and CHIRP files and lets you map the columns of any other.
- `openpsr system-import` makes a trunking system from RadioReference files.
- **Report compatibility** from the app after a read or a write.

## 0.4.0 (alpha) - 2026-12-09

### Added

- **Save all V-Scanner folders** (`openpsr vs-download --all`).
- **Print sheet** of the scan lists.

## 0.3.0 (alpha) - 2026-12-09

### Added

- Copy channels, systems, talkgroups, searches and sweepers from an ARC500
  `.gr5` file.
- A clearer list of changes before a write.
- The `check`, `move`, `scanlist`, `welcome` and `copy-from` commands.

## 0.2.0 (alpha) - 2026-12-07

First tagged release: reading and writing the scanner with a backup and
read-back check, editing of settings and programming, CSV and RadioReference
import, V-Scanner folders, Remote control and the command line tool.
