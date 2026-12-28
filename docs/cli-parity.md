# Command line and web app: what differs

How the `openpsr` command line tool and the [web app](web-app.md) differ. Checked
against the code on 2026-12-10. Update this file when either tool gains a
feature.

The command line can now show everything the web app edits, and change all of it:
with object commands, CSV files or a JSON copy of the image. What is left is
mostly the difference between a screen and a script.

In the tables, **Library** is what a Python script can do with the `openpsr`
package.

## Editing

| Task | Web app | Command line | Library |
|---|---|---|---|
| Add, edit, duplicate, delete conventional channels | yes | `add`, `duplicate`, `delete`, CSV, JSON | yes |
| Type into a channel's name, frequency, mode, squelch, delay, scan lists, flags or alert settings in the table (Spreadsheet mode), with suggestions, small editors, paste and fill down | yes | not applicable (the command line edits a whole file, with `apply` or CSV) | no |
| Type into a search's or sweeper's name, range or service, groups, mode, delay, flags, scan lists or alert settings, or into a trunking system's name, dwell, multi site mode, ROAM thresholds, tables, LCNs or lockout, in the table (Spreadsheet mode) | yes | not applicable (the command line edits a whole file, with `apply` or CSV) | no |
| Type into a talkgroup's ID, name, type, delay, flags, scan lists or alert settings in the table (Spreadsheet mode) | yes | not applicable (the command line edits a whole file, with `apply` or CSV) | no |
| Show, edit, assign to a system and delete talkgroups that belong to no system | yes (the Unassigned talkgroups table) | `check` reports them; `tg-move` assigns and `delete` removes (by object number) | no |
| Add common US channels (FRS/GMRS, MURS, CB, amateur calling, business) from a built-in list | yes, Quick add | no; `add` or a CSV | no |
| Duplicate several channels or talkgroups at once | yes | `duplicate`, any kind | one call per object |
| Delete several objects at once | channels and talkgroups | `delete`, any kind | one call per object |
| Channels to and from CSV | yes | `export`, `import` | `csvio`, `csvimport` |
| Import any CSV (OpenPSR, RadioReference, CHIRP or another table), columns mapped automatically or by hand | yes, mappings made by hand are remembered in the browser | `import`, `tg-import` with `--format` and `--map` | `csvimport` |
| Export only chosen channels to CSV | yes, the checked ones | `export --objects` or `--list` | `csvio.export_csv(only=...)` |
| General settings, scan lists, Quick Text, LED color presets | yes | `general`, JSON | yes |
| Welcome text alignment (left, center, right) | yes | `welcome` | `welcome` |
| Weather, Advanced, SAME entries | yes | `advanced`, JSON | yes |
| Trunking systems | yes | `add`, `duplicate`, `delete`, JSON | yes |
| Trunking table choice when the system type changes | automatic | automatic in `add` and `apply` | `rules.with_system_type` |
| Fleet map blocks that span 2, 4 or 8 | set together | written as given in JSON | `rules.set_fleet_block` |
| Custom table presets | yes | `preset` | `rules` |
| Talkgroups, including wildcards | yes | `add`, `duplicate`, `delete`, JSON | yes |
| Copy, move, renumber talkgroups | yes | `tg-copy`, `tg-move`, `tg-renumber` | yes |
| Copy channels, systems with their talkgroups, talkgroups, searches or sweepers from a second image file | yes, Copy from file | `copy-from` | `objects.transfer_objects` |
| Copy from an ARC500 `.gr5` file | yes, Copy from file | `copy-from` | `gr5.read_gr5` |
| Compare two image files (settings, objects, hit counts) | yes, Compare | `diff` | `changes.describe_changes` |
| See what an ARC500 `.gr5` file holds | yes, in Copy from file's list | `list`, `trunking`, `search` | `gr5.read_gr5` |
| Move a channel or talkgroup up or down in object order | yes | `move` | `Image.move_object` |
| Copy, move or swap whole scan lists | yes, Scanlist mapping | `scanlist` | `scanlists` |
| Cut and paste talkgroups between images | yes | `copy-from --talkgroups`, then `delete` to cut | `objects.paste_talkgroups` |
| Find duplicate talkgroups | yes | `duplicates` | `rules` |
| Talkgroup CSV, changing and deleting by object number | yes, columns can be re-assigned | `tg-export`, `tg-import`, by header name or `--map` | `tgcsv`, `csvimport` |
| Searches, sweepers, lockout list | yes | `search`, `add`, `delete`, JSON | yes |
| Add channels, or a system with its talkgroups, from RadioReference files; one system per site | yes, channels, and systems with sites and talkgroups, combined or one for each site | `import`, `system-import` (`--per-site`) | `csvimport`, `rrimport` |
| Hit counts | shows and clears | shows, `clear-hits` | yes |
| Enter a frequency in Tune (remote control) | yes, the Tune to box; the digits go out only while the scanner shows Tune | `key TUNE 1 4 6 . 5 2 0 ENT`, with no check that Tune was reached | `remote.send_key` |
| Show where the scanner's cursor is (remote control) | yes, in Tune and settings lists | no: `lcd` prints the text only | no |

## Looking through an image

| Task | Web app | Command line |
|---|---|---|
| All scannable objects in one list, by scan list | Scanlist mapping tab | no: `list`, `trunking` and `search` by kind |
| Search by name, frequency range, ID range, lockout | yes | no |
| A printable page of what is on each scan list | Print sheet… (print or save a PDF from the browser) | no: the browser does the printing |
| Change lists and alerts on many objects at once | yes | edit the CSV or JSON |

## Writing and safety

| Behavior | Web app | Command line | Library |
|---|---|---|---|
| Backup before writing | on by default, can be turned off | always | `safe_upload`: required unless skipped explicitly |
| Read back and compare | on by default, can be turned off | on unless `--no-verify` | `safe_upload`: on unless `verify=False` |
| Asks before writing, showing how many bytes differ | when a backup is taken | yes, unless `-y` | through its `confirm` callback |
| Lists what will change (settings, added, removed and changed objects) before the confirmation | yes, when a backup is taken | `upload`, always | `changes.describe_changes` |
| Refuses an unrecognized or broken image (a wrong settings checksum, a talkgroup whose system does not exist, an object that cannot be decoded) | yes | yes | `safe_upload` and `image_faults`; the bare `write_image` checks only the size |
| Repair a wrong settings checksum | **Repair checksum** on the Problems tab | `repair-checksum` | `Image.repair_checksum` |
| Warnings and notes about doubtful settings | Problems tab | `check` | `problems.find_problems` |
| A notice when a saved image has errors or an exported value is not a known setting | after **Save** and **Export CSV** | `dump`, `convert`, editing commands, `export`, `tg-export` | `rules.odd_values`, `image_faults` |
| Go to: jump to an object by name, frequency or talkgroup ID | yes (Ctrl+K) | no (`show` lists objects; search the output) | no |
| Scan order of a scan list: what is scanned, in order, and why each skipped object is skipped (lockout, system locked out or without channels, list off, on no list), with fixes | yes (Scanlist mapping, View: Scan order) | no (`show` lists the objects of a list, `check` reports the problems) | no |
| One-click fixes beside a problem (wildcard into an empty system, assign or delete an unassigned talkgroup, a talkgroup onto a list, switch on the default list, delete or name a channel, groups back on) | yes, each one step for Undo | not applicable (`check` lists them; `add`, `tg-move`, `delete` and `apply` make the same changes) | no |
| A compatibility report with the tool's details filled in | **Report compatibility…** after a read or write: version, system, read log, write result | `report`: version and system; `--status FILE` adds `status` output | `cli.report_url` |

## V-Scanner folders

| Behavior | Web app | Command line |
|---|---|---|
| List folder names, save one as an image file, write an image to one, erase one | V-Scanner tab | `vs-list`, `vs-download`, `vs-upload`, `vs-erase` |
| Save every folder that holds something as its own file | Save all folders… (into a new directory, or Recent downloads) | `vs-download --all DIR` |
| Open a folder straight into the editor | yes | download it, then use the file |
| Backup before replacing or erasing | on by default, can be turned off | always |
| Read back after writing | on by default, can be turned off | on unless `--no-verify` |
| Default name of a new folder | line 4 of the welcome text; a replaced folder keeps its name | line 4 of the welcome text, or `--name` |
| Load a folder into the scanner's memory | no: on the scanner | no: on the scanner |

## Files

Both tools open plain images and PSREdit500 `.bin` files and can write either.

## Only in the command line

- pressing keys from a script (`key`, `lcd` and `status`; the web app's Remote
  tab does the same by hand, with a picture of the front panel);
- the JSON copy of an image;
- use from scripts: exit status, `-y`, `--backup-dir`, `--baud`, `--gap`.

Undo and redo, the restored working copy and **Recent downloads** belong to the
web app by nature: the command line never changes its input file, and keeps its
backups as files.

## Not planned for the command line

A search screen, batch editing by selection and the welcome text preview. A
script covers the first two through the library or the JSON copy.
