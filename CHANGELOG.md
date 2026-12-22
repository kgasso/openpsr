# Changelog

What changed in each release of OpenPSR, for people who use it. Downloads and
full notes are on the [releases page](https://github.com/kgasso/openpsr/releases).

## 0.6.0 (beta) - not yet released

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
