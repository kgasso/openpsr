# OpenPSR

Open-source (GPL-3.0-or-later) programming tool for GRE PSR-500-family
scanners; only the GRE PSR-600 and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 are validated. The product is a **web app
using the Web Serial API (Chrome, Edge, Opera and Firefox; Safari has none)**. Read
docs/radios/psr500/protocol.md and memory-map.md before touching codec or
transport code; docs/radios/README.md says how radio types are organized.

## Ground rules

- **Clean-room only.** Never disassemble or decompile PSREdit500, Win500 or
  firmware. Sources: GRE's published RCIP spec, USB/serial wire captures, and
  diffs of memory images after one known change. Code (comments, names, tests) describes what was observed
  without naming other programs, except where user-facing text states file or paste compatibility; the docs
  record how things were learned.
- **Writes go through `safeUpload`, are backed up and read back unless the user opts out of either.** `safeUpload` (core/src/shared/upload.ts; takes the radio definition; Python: `safe_upload` in openpsr/upload.py, which `openpsr upload` uses): refuse unknown or broken images (the definition's `writeBlockers` / `write_blockers`), backup (the caller must persist it or the upload aborts), write, read-back verify (on by default; `verify: false` is an explicit user choice and gives the status `unverified`). The backup is the default and the web dialog asks each time (remembered, on by default); skipping it needs an explicit `skipBackup: true` from a user choice, and a caller that passes neither is refused. The read-back is the only proof the radio kept the data (the upload protocol has no acks), so it is on by default and the web dialog remembers the user's choice like the backup's; a caller that turns it off must say so and must not report the write as verified. Never run download/upload or send key presses to real hardware unless the user asks.
- **Preserve unknown bytes.** Records are edited in place over the original
  bytes (`encodeConventional(rec, base)`); decode then encode must be
  byte-identical.
- **Never assume compatibility.** Refuse/warn on unrecognized image size/header
  (signature = bytes 0-1 only; byte 2 and others are settings). There is no model
  selection (the owner's decision, 2026-12-04: the ten models share one layout in
  the editor's files, and the choice changed nothing in a transfer). Before a
  write the web dialog and `openpsr upload` say which models have been validated
  (the radio definition's `validatedOn` / `validated_on`, a list; the owner
  reported a full test of the PRO-651 on 2026-12-06, so it joined the PRO-652; a user's compatibility report on 2026-12-16,
  issue 11, added the PRO-197: firmware F1.1, web app 0.5.1 in Firefox 162,
  read matched the scanner and a write was read back identical; the owner reported on 2026-12-17 a full test of a PRO-106 with the web app and the CLI, firmware not stated; the owner relayed on 2026-12-21 that a friend tested a PSR-600 with the web app, Remote control and V-Scanner, reading, editing and writing conventional and trunked systems, all working, firmware not stated, so it joined the list); keep that notice, and
  do not describe other models as validated.
- **General Configuration checksum.** Bytes 0x6FB-0x6FC are a 16-bit LE checksum
  over 0x0000-0x06FA (`(5 - sum) mod 65536`). Any code that changes those bytes
  must recompute it; `encodeGeneral`/`encodeAdvanced` (and the Python
  equivalents) do via `refreshChecksum`/`refresh_checksum`, only when something
  changed. Object records are outside it.
- **Privacy.** `research/*` and `backups/` hold the owner's real programming and
  are gitignored. Don't commit them or paste their contents (frequencies, tags)
  into public text. Tests and vectors use synthetic data only.
- Trademarks: "RadioShack"/"Whistler" only to describe compatibility, never in
  names or logos.

## Layout

A **radio type** is one memory layout and transfer protocol covering several
models that the software does not tell apart; each has its own folders (`psr500`, the GRE PSR-500 family, is the only
one). There is no common editor interface yet: the web shell and the CLI's file
commands import psr500 directly (listed in docs/radios/README.md).

- `core/` TypeScript library. `src/shared/` (`@openpsr/core`): `link.ts`
  (`SerialLink`, timing), `radio.ts` (`RadioDefinition`), `upload.ts`
  (safeUpload), `csv.ts` (delimited text), `webserial.ts` (the only browser-specific file);
  `src/radios/index.ts` lists the types. `src/radios/psr500/`
  (`@openpsr/core/psr500`): `radio.ts` (the definition),
  `transport.ts` (frames, blocks, status and screen requests), `remote.ts` (key presses and what the replies mean; vectors remote.json), `conventional.ts` (32-byte record codec),
  `general.ts` (General Configuration codec + checksum), `checks.ts` (image faults that block a write; vectors checks.json), `gr5.ts` (reads the objects of an ARC500 .gr5 into an otherwise empty image; vectors gr5.json), `csvio.ts` (channel CSV: change, add, delete), `tgcsv.ts` (talkgroup CSV fields and export), `csvimport.ts` (the one CSV import for channels and talkgroups: detects OpenPSR, RadioReference and CHIRP files, maps columns, plans each row; vectors csvimport.json) and `rrimport.ts` (a system from a RadioReference sites file), `rules.ts` (what an editor does beyond the bytes: table choice per system type, fleet map blocks, table presets, duplicates; the codecs do not apply these themselves; all three with vectors), `advanced.ts`
  (Weather/Advanced tab: WX, timers, ZeroMatic, SAME entries; same edit-in-place
  contract), `trunking.ts` (trunking systems and talkgroups; works on the whole
  image and follows the object-table chains; a type change across Motorola/P25 <->
  EDACS/LTR resizes the chain), `objects.ts` (add/duplicate/delete channels, talkgroups, systems, search objects and sweepers, plus copy/move/renumber/paste of talkgroups; byte-for-byte what PSREdit500 does, except duplicating search/sweeper objects, which the editor has no command for, and moving a channel or talkgroup up or down, which swaps two records, our own reading of object order, which the owner reported working on a scanner on 2026-12-06; `transferObjects` copies channels, systems with their talkgroups and talkgroups from another image, also our own, reported working on a scanner by the owner on 2026-12-06), `search.ts` (limit/service search objects and sweepers: two-object chains, kinds 3 and 4), `lockouts.ts` (the search/sweeper lockout list at 0x029B, inside the checksummed area), `image.ts` (also reads/writes
  PSREdit500 `.bin` raw-stream files), `vscanner.ts` (V-Scanner folders: frames, header, folder <-> image, list/read/write/erase with `safeWriteFolder` and `safeEraseFolder`, which follow safeUpload's backup and read-back rules, and `readAllFolders`, which reads every folder in one session; vectors vscanner.json; Python: vscanner.py)
- `web/` Vite + Preact app (TSX, no other UI dependency); uses core via the npm workspace. `src/App.tsx` composes the two halves.
  `src/shell/`: `lib/` is DOM-free apart from `transfer.ts` (worker timer + Web Lock for transfers) and `useStore.ts` (`store.ts` undo/redo image store, `radio.ts` the one radio type, `numbers.ts`, `compatReport.ts` the prefilled compatibility report link, shown by `ui/ReportButton.tsx` in the read and write dialogs); `ui/kit.tsx` is the
  field/modal/table kit (fields return codec errors instead of throwing; `DataTable` takes a `sheet` prop for spreadsheet-style editing of the columns that have an `editor`: `ui/sheet.tsx` the box that opens in a cell, or the small editor (`SheetPopover`) under a cell that holds several settings, `lib/suggest.ts` its suggestions; an open cell reports to the tab's `Validity` like a field; `MenuButton` the small command menu); `ui/` also has the read, write and backup dialogs.
  `src/radios/psr500/`: `tabs/` one file per tab, `lib/` DOM-free helpers (`format.ts`, `problems.ts`, `clipboard.ts` for talkgroup cut/copy, `selection.ts` for what commands do with checked rows (duplicate several, channels to export), `listing.ts` for the Scanlist mapping and object search, `changes.ts` the list of what differs between two images (the Write dialog's review and Compare; `ui/CompareDialog.tsx`, `compare.ts` reads the other file; the CLI's `diff` and `upload` list use `changes.py`), `csvMappings.ts` the column mappings Import CSV remembers, `sheet.ts` what the channels table's Spreadsheet editing does with the text typed into a cell (name, MHz, mode, squelch, delay, and the plain text of the Lists, Flags and Alert cells, whose small editors are in `ui/CellPopovers.tsx`; the keys are listed in `ui/SheetShortcuts.tsx`; reads the CSV import's spellings and takes its last check from the codec; a NAC of F7E, P25's "any NAC", is read as the Search squelch (the owner reported on 2026-12-21 that a channel entered that way, written to a scanner, searched on that memory slot) and a stored NAC F7E copies as `nac:F7E`; `tgSheet.ts` does the same for the talkgroup table on the Trunking tab (ID, name, type, delay, flags, sharing the lists and alert cells), `ui/useEditView.ts` is the remembered Dialog or Spreadsheet choice for both tables; typed in the cells and checked in the in-app browser with made-up data, not tried on a scanner), `printSheet.ts` the printable scan list page, `remoteSession.ts` the Remote tab's polling and key queue (also `tune()`, which sends TUNE, the digits and ENT, each digit only while the status shows Tune), `tuneEntry.ts` the keys for the Tune to box, `keyboard.ts` which computer keys press which scanner keys, `lcdFont.ts` the screen font, `screenCursor.ts` where the scanner's cursor is, worked out from the screen, and along a line estimated from the keys sent, because no reply says), `ui/` (`ui/remote/` the desktop and handheld front panels; colors `--sc-*` in tokens.css). The Remote tab needs no image, owns the serial port while connected and lets go for Read and Write.
  Tests in `web/test/`. `src/styles/tokens.css` holds all colors (light/dark). Every change goes through `store.edit()` so the codec validates it.
  **Nothing saves while a field is invalid:** fields keep the refused text and report to a `Validity` form (`shell/lib/validity.ts`);
  dialogs use `SubmitButton` for their saving button, and `App.tsx` holds back Save, Write and tab changes for the open tab.
  Offline use: `public/manifest.webmanifest`, `pwa/sw.js` (hand-written service worker; `pwa/plugin.ts` writes it
  into the build with the file list, a fingerprint of each file that the browser checks on download, and a version
  hash; the dev server serves `pwa/dev-sw.js`, which only removes a leftover one), `pwa/gen-icons.mjs` (`npm run icons -w web` redraws `public/icons`),
  `src/shell/lib/updates.ts` + `src/shell/pwa.ts` + `src/shell/ui/UpdateNotice.tsx`; the header's Install app button is
  `src/shell/lib/install.ts` + `src/shell/ui/InstallButton.tsx` (built app only). **A new version never reloads a page by
  itself**: no `skipWaiting` on install; the user chooses, and not during a transfer (`transferRunning()`).
  The link preview card is `pwa/social-card.html`, drawn into `public/social.png` (how is in the file; left out of the offline files); `index.html` has the canonical address and the Open Graph and Twitter tags that point to it. The theme color in the manifest, `index.html` and the icons is a literal copy of the light accent
- `spec/vectors/psr500/*.json` shared contract; generated by `python/tools/psr500/gen_vectors.py`
  (hand-written known answers plus codec-generated fuzz). Both the TS and Python
  implementations must pass them. Change a codec rule: update the generator,
  regenerate, make every implementation pass.
- `python/` reference implementation + `openpsr` CLI (test oracle): `openpsr/link.py`, `openpsr/upload.py` and `openpsr/radios/base.py` shared, codecs in `openpsr/radios/psr500/` (with `remote.py`, `csvio.py`, `tgcsv.py`, `csvimport.py`, `rrimport.py`, `rules.py` mirroring the TypeScript, `problems.py`, `scanlists.py`, `welcome.py`, `changes.py` and `formatting.py` mirroring the web app's `lib/` helpers (shared vectors, run by `web/test/vectors.test.ts`) and `config.py` for the JSON dump/apply); the CLI is `cli.py` (scanner commands, listings via `show.py`) plus `commands.py` (editing commands: input never modified, output always a new file); `python/tools/psr500/general_vectors.py` `advanced_vectors.py` `trunking_vectors.py` and `search_vectors.py` build the General, Weather/Advanced, trunking and search/sweeper/lockout vectors from the hand-built `general_header()`/`advanced_header()`/
  `build_trunk_scene()` in tests/synthetic.py (trunking scenes are sparse: table entries plus objects)
- `docs/radios/` protocol and memory-map notes per radio type; `docs/web-app.md`, `docs/cli.md` and `docs/cable.md` are the user guides (keep them in step with the UI and CLI; `docs/images/` screenshots use made-up data only); `docs/cli-parity.md` compares the CLI with the web app (update it when either gains a feature)
- `tools/` USB-capture parsers and the original probe prototype
- Nothing hardware-dependent is unit-tested except through `SerialLink` fakes
  (`core/test/helpers.ts` FakeScanner)

## Commands

```powershell
npm test                 # core tests
npm run typecheck
npm run dev              # web app on :5173 (npx vite web --port 5173)
cd python; .\.venv\Scripts\python -m pytest
.\python\.venv\Scripts\python python\tools\psr500\gen_vectors.py   # from repo root
```

## Forks and pull requests

Read CONTRIBUTING.md first. "The owner" in this file and in the docs means the
maintainer; dated owner reports record what the maintainer tried.

First-time setup, from the repo root (on Linux or macOS: `python3`, `.venv/bin/python`):

```powershell
npm ci
cd python
python -m venv .venv
.\.venv\Scripts\python -m pip install -e ".[dev]"
```

Before a pull request:

- `npm run typecheck`, `npm test`, `npm run build` and `pytest` (in `python/`) pass.
  Tests that need private scanner images skip without them.
- Codec rule changed: update the generator, regenerate and commit the vectors.
- Web or CLI behavior changed: update docs/web-app.md, docs/cli.md and docs/cli-parity.md.
- New source files start with the SPDX license line. Python must stay 3.9 compatible.
- Say what was tried on a scanner (model, firmware, tool), or that nothing was.
  Never write "validated" or "confirmed" for something that was not tried.
- No scanner images, captures, or real frequencies or talkgroups in commits,
  issues or pull requests.

## Known gaps

- The web UI edits every mapped setting (General, Scan lists, Weather, Advanced, conventional channels, trunking systems and talkgroups, search objects, sweepers and the lockout list) with undo/redo, but
  **Write to radio is enabled** (WriteDialog: safeUpload; the backup is optional, on by default, kept in IndexedDB and downloaded as a file; then a confirm step showing the changed-byte count, write, read-back). Verified on a PRO-652 through the Python CLI and through Chrome/Web Serial (a one-name change written and verified, then the original written back; a CLI download afterward was byte-identical to the original). A larger edit (326 bytes: 4 channels, 2 trunking systems with 3 talkgroups, a limit and a service search, a sweeper, 2 lockouts, a Quick Text change) also wrote and verified through the CLI and the original was restored byte-identically. The owner reported on 2026-12-04 that the radio works correctly with objects OpenPSR created.
  Add/duplicate/delete work for channels, talkgroups, systems, search objects and sweepers. The owner reported on 2026-12-04 having tested the web UI
  fairly extensively on multiple PRO-652 scanners, and on 2026-12-06 that duplicating, deleting and exporting several checked channels and talkgroups at once was tried on a scanner too. The owner also reported on 2026-12-06, after trying them on a scanner, that the write review, the RadioReference imports (with real downloads), moving channels and talkgroups up and down, whole scan list copy, move and swap, and Copy from file all work. The owner confirmed installing the published app and using it offline (2026-12-05), and reported on 2026-12-07 having installed it (PWA) and that it functions properly. The owner also reported on 2026-12-07 that the Update now prompt works in their browsers. Layout at phone width was checked only in the in-app browser.
- The CLI's editing commands (add/delete/duplicate, talkgroup copy/move/renumber and CSV, preset, dump/apply, channel CSV add/delete): an image built with them was written to a PRO-652, read back identical and restored (2026-12-04); The owner then reported (2026-12-04) that the scanner behaves correctly with objects made by those commands, and that a channel CSV import written from the browser works.
- The CLI's `check`, `move`, `scanlist` and `welcome` commands, and `duplicate` and `export` taking a choice of objects, were added on 2026-12-07. That day, at the owner's request, a file built with `duplicate`, `move`, `scanlist` and `welcome` (plus `add`) was written to a scanner and read back identical (model not stated); the screen then showed the moved channel as object 0. The owner then reported that it all appeared correct on the scanner and in a read of the test trunking system. `check` and `export` only read files. `copy-from` and the list of changes `upload` prints before asking were added later that day; at the owner's request a file made with `copy-from` (two channels, a system with its talkgroups, and one talkgroup into another system) was written to the same scanner and read back identical, with the list shown first, and answering no to it wrote nothing. The owner reported that it worked flawlessly. The change list (web Write dialog and `upload`) was then reworked (single places in lists, moved objects, hit counts of every kind of object); `openpsr upload` printed the new list in later writes to the scanner that day; the owner reported on 2026-12-07 having tested the web dialog's version against a scanner too.
- Trunking: systems, talkgroups and the custom frequency tables are mapped; the
  codec preserves everything unmapped; add, duplicate and delete are implemented from
  the editor's behavior (docs/radios/psr500/memory-map.md).
  Talkgroup IDs are raw LE16 (EDACS AFS, LTR formats are display only).
- General Configuration: a few bytes with no editor control, meaning unknown (docs/radios/psr500/memory-map.md);
  editable ranges of some numeric fields are untested. Weather/Advanced: field widths
  are settled (the editor truncates most boxes silently to the stored width; the
  codecs refuse out-of-width values); the SAME alert types and the 54-entry
  event-code list come from the editor's dropdowns and two saves.
- Background tabs: browsers clamp `setTimeout` to ~1 s in a hidden tab, which stretched the per-block upload pacing. Transfers now take their sleeps from a Web Worker timer and hold a Web Lock (`web/src/shell/lib/transfer.ts`); the worker timer is unit-tested, and the owner confirmed on a PRO-652 that a read and a write run at the normal pace with the tab in the background and with the whole browser in the background (Chrome).
- Search/sweeper: mapped from PSREdit500 saves (docs/radios/psr500/memory-map.md). The lockout list's capacity of 250 is validated on a PRO-652. Not probed: the meaning of a few constant bytes (preserved). The service-search frequencies are the editor's own band plans, not stored.
- CTCSS and DCS lists were read from the editor's dropdowns and the owner has validated both in full; the scanners do not support inverted DCS codes. Alarm types 0-7 are confirmed.
- Remote control (docs/radios/psr500/protocol.md, "Remote control"): library, CLI (`status`, `lcd`, `key`) and the web app's Remote tab. On a PRO-652 (2026-12-04) status and screen replies were recorded, and the keys FUNC, DIM, MAN, SCAN, WX and FUNC+WX worked through `openpsr key` and the Python library (`status` and `lcd` too). The LED color in status replies was matched against the color presets, factory and changed (blue arrives divided by 16; red, yellow, green, aqua and LED latch not seen). The owner reported (2026-12-04) that the Remote tab, and so the TypeScript library, works well on a PRO-652, and (2026-12-06) that every other key, every printed secondary function (FUNC, a 200 ms pause once F shows, then the key; the Skywarn label failed without the pause), the TUNE key, the keyboard shortcuts (web/src/radios/psr500/lib/keyboard.ts) and the handheld panel layout work too, the last on a PRO-651 (only remote control was reported for it). Holding a key is not supported (the app sends one press; the manual's 0xA0 for holding Light is untried) and the RCIP Tune command is not implemented. The cursor the web app draws (protocol.md, "The cursor") rests on photos and recorded replies; the owner tried it on a PRO-652 and reported on 2026-12-06 that it holds at both ends of the contrast digits and the editor line. Moving along the contrast digits or a line of the text editor changes nothing in the replies (recorded 2026-12-05), so the app marks the range and estimates the column from the keys it sends (`CursorFollower`). The owner reported on 2026-12-17 that Remote control works fully on a PRO-106, and on 2026-12-21 that it worked on a friend's PSR-600 (firmware not stated). The Tune to box (2026-12-17; `RemoteSession.tune`, `tuneEntry.ts`) sends TUNE, the digits and ENT, each digit only while the status shows Tune; it was checked against a stand-in port, and the owner reported on 2026-12-17 having tried it on a scanner and that it works (model not stated).
- V-Scanner (docs/radios/psr500/protocol.md, "V-Scanner folders"): the libraries, the CLI (`vs-list`, `vs-download`, `vs-upload`, `vs-erase`) and the web app's V-Scanner tab (`tabs/VScanner.tsx`, `lib/folders.ts`) exist. On 2026-12-07 the owner ran `vs-list` on a scanner, and reported the web tab working in full: a folder opened, edited and written back, an opened file written to a folder, a folder saved to a file, and a folder erased, and that a folder made with it loaded from the front panel and works (model not stated). Later that day, at the owner's request, all four CLI commands were run on the same scanner: folder 00 copied to 20, 20 downloaded (identical to 00), written to 05, 05 erased with its backup identical to what was written. That run found that the scanner stays silent for 5 to 6 s after leaving folder mode; entering now retries for about 14 s. The CLI says its support has had little testing. The protocol comes from USB captures; the owner reported (2026-12-06) that the scanner loads folders written by another editor, and that a main-memory write leaves folders alone. The meaning of the first header byte is unknown. Loading a folder is done on the scanner's keys; there is no command for it. Save all folders (web, into a directory the user chooses) and `vs-download --all DIR` (CLI) read every folder in one session; both were added on 2026-12-09. The owner reported that day that the web dialog (into a chosen directory; Chrome and Edge refuse Downloads, Documents and Desktop themselves, so a subdirectory is needed) and the print sheet (Print sheet… on the Scanlist mapping tab, `printSheet.ts`) worked, and at the owner's request `vs-download --all` was run on a scanner (model not stated): the four folders that held something were saved in about 24 s, a separate `vs-download` of one folder was byte-identical to its file, and `check` passed all four. The owner reported on 2026-12-17 that V-Scanner works fully on a PRO-106 (which tool is not stated), and on 2026-12-21 that it worked on a friend's PSR-600 (firmware not stated).
- ARC500 `.gr5` files: the format is written up in docs/radios/psr500/gr5.md (2026-12-07, from saved files and ARC500's screens). Copy from file (web) and `copy-from` (CLI) read their channels, systems, talkgroups, searches and sweepers, never their settings, and say what such a file may not carry; nothing writes `.gr5`. The owner chose this on 2026-12-07. At the owner's request on 2026-12-07, every object of a `.gr5` ARC500 saved from made-up data (55 channels, 25 systems, 41 talkgroups, 26 searches, 9 sweepers) was copied into the scanner's memory with `copy-from`, written and read back identical (model not stated). The owner then reported that the scanner all looked good, with what was expected written to it.
- CSV import (2026-12-09): one Import CSV per tab (web) and `import` / `tg-import` / `system-import` (CLI) read OpenPSR exports, RadioReference files, CHIRP exports and other tables through `csvimport.ts` / `csvimport.py`; the separate RadioReference channel import and the old talkgroup import are gone, and the talkgroup export gained an Object column. The CHIRP layout is from two exports the owner supplied (2026-12-09), which the CLI read into a made-up image; the web dialogs were tried in the in-app browser with made-up files only. Later on 2026-12-09 a second RadioReference conventional layout (Frequency Output, PL Output Tone, ...) and P25 rows (AUTO with the NAC) were added from the owner's recollection of a download. The owner reported on 2026-12-10 that the import was tried on a scanner with a real RadioReference file in the second (Frequency Output) layout, including a P25 conventional channel with a NAC, so both are confirmed; the older layout is still read for older downloads. On 2026-12-11 the sites/talkgroups import was rebuilt after the owner supplied P25 Phase 2, P25 Phase 1, EDACS, LTR and Motorola Type II files: the TDMA filter is on by default (the scanner is FDMA only), EDACS and LTR keep the file's order and blanks as LCN positions, an LTR talkgroup's RadioReference decimal is read as A-HH-UUU, and one system per site is offered (`--per-site`, the dialog's Make choice) for systems with more than 32 frequencies. At the owner's request on 2026-12-17, two made-up Motorola systems (same control channels; one with a talkgroup in an enabled list, one with none) were written to a PRO-652 and read back identical, the screen was watched while scanning, and the original memory was written back and a fresh read was byte-identical: only the system with the talkgroup was ever scanned, so a system left without talkgroups by one-system-per-site did not come up while scanning (a system holding only a wildcard talkgroup did not either, in two more 150 s watches on 2026-12-17, still with no trunked system in range; docs/radios/psr500/memory-map.md); the owner then reported on 2026-12-21 that a wildcard talkgroup in a system they could hear worked, so those watches are no guide to what is scanned, and the Problems tab no longer warns about such systems. None of the system imports themselves has been written to a scanner yet, and the LTR ID reading and the EDACS file order being the LCN order are inferences from the files.
- Prefilled compatibility report (`compatReport.ts`, `ReportButton.tsx`, `openpsr report`): works. The PRO-197 report (issue 11, 2026-12-16) arrived with the version and commit, the connect log and the write result filled in by the web app's button. `openpsr report` has not been seen in a real report.
- Firefox: Web Serial arrived in Firefox 151 (per the owner). The owner reported on 2026-12-11 a full end-to-end test in Firefox 161 and 162, including installing and using the PWA. Firefox sends no `beforeinstallprompt`, so the header's Install app button does not appear there; its own install option works.
- Talkgroups with no system (2026-12-21): the owner added a talkgroup ID from a scanner's front panel and a read showed a wildcard named `ID: Wildcard` with system index `0xFFFF` (`NO_SYSTEM`), listed in the scan list it was put in and in no system. A talkgroup with `NO_SYSTEM` is not a write fault (the owner's decision, 2026-12-21: the image is supported, the scanner made it); the Problems tab and `openpsr check` warn about it, while a talkgroup whose system does not exist (any other missing index) is still a fault that blocks a write. The web app's Unassigned talkgroups table (Trunking tab) edits, assigns (`moveTalkgroups`) and deletes them, and the CLI's `tg-move` and `delete` do the same by object number. Checked in the in-app browser with made-up data only; a write of an image holding one has not been tried on a scanner.
- See docs/radios/psr500/memory-map.md "Not yet mapped" for decoding work.
