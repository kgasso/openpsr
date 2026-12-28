# Using the command line tool

`openpsr` is the Python tool. It reads and writes the scanner, shows what is in
an image file, and edits image files: object by object, through CSV files, or as
a JSON copy of everything. The [web app](web-app.md) is the easier way to edit by
hand ([what differs](cli-parity.md)); use the command line for scripting,
spreadsheets, or where a Web Serial browser is not available.

> **Beta.** Only the GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 have been validated on hardware;
> the other models are supported but not yet validated. Keep a copy of what was on
> your scanner before you write to it.

## Install

You need Python 3.9 or newer, and for the scanner commands a suitable
[cable](cable.md). From a copy of this repository:

Windows (PowerShell):

```powershell
cd python
python -m venv .venv
.\.venv\Scripts\python -m pip install .
.\.venv\Scripts\openpsr --version
```

Linux and macOS (tested on Linux; macOS is untried):

```sh
cd python
python3 -m venv .venv
.venv/bin/pip install .
.venv/bin/openpsr --version
```

The examples below write just `openpsr`. Either activate the environment first
(`.\.venv\Scripts\Activate.ps1`, or `source .venv/bin/activate`) or give the
full path as above. Replace `COM3` with [your port](cable.md#which-port-is-it).

## Commands

Only the first nine talk to the scanner. All the others work on image files (except
`report`), and those that change anything write a **new** file: the input is never
modified.

| Command | What it does |
|---|---|
| `openpsr status COM3` | Link test: shows mode, frequency, squelch, signal and power |
| `openpsr lcd COM3` | Shows the scanner's display and its icons |
| `openpsr key COM3 SCAN` | [Presses keys](#remote-control) and shows the display |
| `openpsr download COM3 -o mine.bin` | Saves the scanner's memory to a file. Writes nothing to the scanner |
| `openpsr upload COM3 new.bin` | Backs up, writes a file to the scanner, reads back and compares |
| `openpsr vs-list COM3` | Names of the [V-Scanner folders](#v-scanner-folders) |
| `openpsr vs-download COM3 5 -o five.bin` | Saves folder 05 as an image file |
| `openpsr vs-download COM3 --all folders` | Saves every folder that holds something as a file in the `folders` directory |
| `openpsr vs-upload COM3 5 new.bin` | Backs up folder 05, writes a file to it, reads back |
| `openpsr vs-erase COM3 5` | Backs up folder 05, then empties it |
| `openpsr list mine.bin` | Lists the conventional channels |
| `openpsr trunking mine.bin` | Shows trunking systems and talkgroups |
| `openpsr search mine.bin` | Shows searches, sweepers and the lockout list |
| `openpsr diff old.bin new.bin` | Shows what differs between two image files |
| `openpsr general mine.bin` | Shows the general settings, scan list names and Quick Text |
| `openpsr advanced mine.bin` | Shows the weather and advanced settings |
| `openpsr check mine.bin` | Lists [faults and doubtful settings](#checking-a-file) |
| `openpsr export` / `import` | Conventional channels [to and from CSV](#editing-channels-in-a-spreadsheet), and [other CSV files](#importing-other-csv-files) (RadioReference, CHIRP, any table) |
| `openpsr tg-export` / `tg-import` | One system's talkgroups [to and from CSV](#talkgroups-in-a-spreadsheet) |
| `openpsr system-import` | A trunking system [from RadioReference files](#a-system-from-radioreference) |
| `openpsr add` / `delete` / `duplicate` | [Objects](#adding-deleting-and-copying) of any kind |
| `openpsr tg-copy` / `tg-move` / `tg-renumber` | Talkgroups between systems and object numbers |
| `openpsr copy-from` | Copies objects [from a second image or an ARC500 file](#copying-from-another-file) |
| `openpsr duplicates mine.bin` | Finds duplicate talkgroups, and can delete the extra copies |
| `openpsr move` | Moves a channel or talkgroup up or down |
| `openpsr scanlist` | Copies, moves or swaps whole scan lists |
| `openpsr welcome` | Aligns the welcome text |
| `openpsr clear-hits` | Resets hit counts |
| `openpsr repair-checksum` | Makes a [wrong settings checksum](#checking-a-file) match the settings |
| `openpsr preset` | Gives a system a preset custom trunking table |
| `openpsr dump` / `apply` | Every setting and object [as JSON](#editing-everything-else-as-json) |
| `openpsr convert` | Rewrites a file in the other format |
| `openpsr report` | Prints a link to a [compatibility report](#reporting-results) with this tool's details filled in |

`openpsr COMMAND --help` lists every option.

Files may be plain 65,408-byte images or PSREdit500 `.bin` files (67,452 bytes);
both are accepted everywhere a file is read (`copy-from` also reads an ARC500 `.gr5`
as the file it copies from). Anything else is refused.

### Options for the scanner commands

| Option | Meaning |
|---|---|
| `--baud N` | Serial speed, if you ever need other than 115200 |

`download` and `vs-download` also take `--force` to overwrite an existing file. Without `-o` the
file is named after the time.

If the link fails or you press Ctrl+C partway through `upload`, the scanner may hold only part of the
image. The command says so and names the backup it took: write the image again, or write the backup back.

You do not say which model you have. Only the GRE PSR-500 and PSR-600, and RadioShack PRO-106,
PRO-197, PRO-651 and PRO-652 have been validated; the other models in the family are supported but not yet validated.

## Reading the scanner

Leave the scanner on its normal scan or hold screen.

```powershell
openpsr status COM3
```

```powershell
openpsr download COM3 -o mine.bin
```

Reading takes about 8 seconds. Keep `mine.bin` somewhere safe: it is your way
back. Wait about 10 seconds before starting another transfer.

## V-Scanner folders

The scanner keeps 21 saved copies of its memory, folders 0 to 20. These commands
never change the memory the scanner is using; load a folder on the scanner itself
(FUNC, then the VS key). Just after one folder command the scanner takes about 6
seconds to answer the next; the command waits for it. All four commands, and
`--all`, have been run on a scanner.

```powershell
openpsr vs-list COM3
```

```powershell
openpsr vs-download COM3 5 -o five.bin
```

```powershell
openpsr vs-download COM3 --all folders
```

```powershell
openpsr vs-upload COM3 5 new.bin --name "Road trip"
```

```powershell
openpsr vs-erase COM3 5
```

A downloaded folder is an ordinary image file (`--psredit` for the other format).
`--all DIRECTORY` does it for every folder that holds something, in one session,
naming each file `vscanner_NN_name.bin`; it creates the directory if needed, never
replaces a file unless you pass `--force` (it says which it skipped and exits with
1), and only reads from the scanner. On 2026-12-09 it was run on a scanner
(model not stated): the four folders that held something were saved in about 24
seconds, and a single `vs-download` of one of them was byte-identical.
`vs-upload` names the folder after line 4 of the welcome text unless you give
`--name`. Before replacing or erasing a folder that holds something, both
commands save it as an image file in `./backups` (`--backup-dir`) and then ask
(`-y` skips the question). `vs-upload` reads the folder back afterwards unless
you pass `--no-verify`.

## Remote control

(The web app has a [Remote tab](web-app.md#remote-control) that does this with a
picture of the scanner.)

`status` and `lcd` only ask. `status` gives the LED as the color it is showing
(red, green and blue, 0-255; all zero while dark). `key` presses keys on the
scanner and shows the display after each one:

```powershell
openpsr key COM3 MAN
```

```powershell
openpsr key COM3 FUNC+WX
```

`openpsr key --help` lists the key names; give several to press them in turn,
half a second apart (`--gap`). To enter a frequency, press `TUNE`, the digits and
`.`, then `ENT` (`openpsr key COM3 TUNE 1 4 6 . 5 2 0 ENT`); unlike the web app's
**Tune to** box, the command does not check that the scanner reached Tune before the
digits go out, so look at the display first. `FUNC+KEY` presses the function printed above a
key: the second key is only sent once the display shows the **F** icon, so a
missed FUNC cannot turn it into the key's ordinary action.

**Keys act like the scanner's own.** Some change its programming (for example
L/OUT, PRI, ATT, or anything under PROG, which handhelds label PGM), with no backup
and no read-back. The
scanner does not answer a key press; look at the display to see what happened.

SCAN, MAN, WX, DIM, FUNC and FUNC+WX have been tried with this command on a
PRO-652. The owner reported on 2026-12-06 that every other key and printed function
works through the web app's Remote tab, which sends the same key codes (from GRE's
published table). On the display, `>` and `<` stand for the
scanner's arrows, and `.` in the scan list rows is a list that is not enabled.

## Checking a file

```powershell
openpsr check new.bin
```

This is the same list as the web app's Problems tab. Each line is an `error`,
`warning` or `info`. Errors are what stop `upload` from writing the file;
warnings and notes are advice, such as a channel with no frequency, a talkgroup
on no scan list, a talkgroup that belongs to no system, a trunking system with no
talkgroup (the scanner never tries it) or a delay, squelch or backlight value that is
not a known setting. The command's exit status is 1 when there is an error (or the
file cannot be read) and 0 otherwise.

A wrong settings checksum is an error too. It means that a setting was changed by something
other than an editor, such as a damaged file or a write that was cut short, and it cannot say
which one. Use an undamaged backup if you have one. Otherwise look the settings over with
`openpsr general`, `openpsr advanced` and `openpsr search`, then make the checksum match them:

```powershell
openpsr repair-checksum damaged.bin -o repaired.bin
```

Commands that read an image still work on one with errors, so you can get your data out. `dump`,
`convert` and the editing commands then add a note that the image cannot be written to a scanner,
and `export` and `tg-export` add one when a value they exported is not a known setting. The notes
go to standard error, so they never end up in the output.

## Comparing two files

```powershell
openpsr diff backup.bin mine.bin
```

This lists what differs from the first file to the second, in the same words as
the list `upload` prints before a write: settings that changed, channels,
trunking systems, talkgroups, searches and sweepers that were added, removed,
moved or changed, lockouts, and how many hit counts differ. The number of
differing bytes comes first. Bytes the app does not interpret are compared too, so
that number can be larger than what is listed. Swap the two files to read it the
other way (what was added becomes removed). The exit status is 0 when the files
were compared; add `--exit-code` to get 1 when they differ, as `git diff
--exit-code` does. An ARC500 `.gr5` holds no settings, so `diff` refuses it; see
what one holds with `list`, `trunking` or `search`.

## Editing channels in a spreadsheet

```powershell
openpsr export mine.bin -o channels.csv
```

`export` writes every channel. To write only some, give `--objects 4 5 9`, or
`--list 3` for the channels on one scan list (`fav` and `sky` for Favorites and
Skywarn).

Edit `channels.csv`, then:

```powershell
openpsr import mine.bin channels.csv -o new.bin
```

```powershell
openpsr list new.bin
```

Rules:

- A row with a number in the `object` column **changes** that channel. A blank
  cell leaves that setting alone, and you may delete columns or rows you do not
  want to change.
- A row with a **blank** `object` **adds** a channel. It needs `frequency_mhz`;
  anything else left blank takes the new-channel default.
- To **delete** channels, add a column named `delete` and put `yes` in it on
  their rows. Removing a row from the file deletes nothing.
- If any row is wrong, nothing is written and every bad line is listed
  (`--skip-bad` leaves those rows out instead).
- Add `--psredit` to write `new.bin` as a PSREdit500-compatible file.
- Spreadsheet programs like to reformat cells. Check the CSV as text if a value
  is rejected.

The web app reads and writes the same file (**Export CSV** and **Import CSV** on
its Conventional tab).

| Column | Values |
|---|---|
| `object` | The number from the export |
| `tag` | Name, up to 16 plain ASCII characters |
| `frequency_mhz` | For example `155.250000`; must be a multiple of 625 Hz |
| `mode` | `AM`, `FM`, `NFM`, `AUTO` |
| `squelch` | `none`, `search`, `ctcss:146.2`, `ctcss:srch`, `dcs:023`, `dcs:srch`, `nac:293` (hex) |
| `delay_s` | `off`, or `0.5` to `25` seconds in steps of 0.5 |
| `scan_lists` | Numbers 1 to 20, `fav` and `sky`, separated by spaces; `-` for none |
| `alarm` | `None`, `Chirp`, `HiLo`, `Alert`, `Ring`, `2Chirp`, `HiLoF`, `DTMF` |
| `backlight` | `Off`, `On`, `Flash` |
| `led_color` | A color preset number, `0` to `7` (see below) |
| `super_track`, `priority`, `digital_agc`, `attenuator`, `lockout`, `audio_boost`, `led_latch`, `led_flash` | `yes` or `no` |

A value the tool has no name for exports as `#` and a number, and imports back
unchanged.

A file is read this way when its header has `object` and only the columns above
(and `delete`). Any other file is read as described in
[importing other CSV files](#importing-other-csv-files).

The scanner holds eight LED color presets, and a channel picks one by number. The
colors can be changed, so the CSV uses the number rather than a color name. In a
factory-default memory they are 0 off, 1 red, 2 yellow, 3 green, 4 aqua, 5 blue,
6 magenta and 7 white; `openpsr general mine.bin` shows what yours are.

## Adding, deleting and copying

Every command that writes a file with `-o` refuses a file that already exists, unless you pass
`--force`, and never writes over the image it reads.

Objects are named by their number, as `list`, `trunking` and `search` show them.
A trunking system, search or sweeper goes by its first object's number.

```powershell
openpsr add mine.bin channel --freq 155.25 --name "NEW CHANNEL" -o new.bin
```

```powershell
openpsr add new.bin system --type "EDACS Standard" --name "A SYSTEM" -o new2.bin
```

`add` also makes a `talkgroup` (with `--system` and `--id` or `--wildcard`), a
`limit-search` (`--low`, `--high`), a `service-search` or a `sweeper`. It prints
the new object's number. New objects take the same defaults as in the web app;
set the rest with CSV or [JSON](#editing-everything-else-as-json).

| Command | Notes |
|---|---|
| `openpsr delete IMAGE N... -o OUT` | Deleting a system deletes its talkgroups |
| `openpsr duplicate IMAGE N... -o OUT` | Copies are made in object order. Duplicating a system does not copy its talkgroups |
| `openpsr move IMAGE N up -o OUT` | Or `down`; `--by 3` moves three places. A channel or talkgroup trades places, and object numbers, with its neighbor |
| `openpsr scanlist IMAGE swap 1 2 -o OUT` | Or `copy` or `move`, on every channel, talkgroup, search and sweeper. `--names` copies or swaps the list names too |
| `openpsr welcome IMAGE center -o OUT` | Or `left` or `right`; re-pads all four lines |
| `openpsr tg-copy IMAGE N... --to SYSTEM -o OUT` | Also `tg-move` |
| `openpsr copy-from IMAGE OTHER --channels N... -o OUT` | [From a second file](#copying-from-another-file) |
| `openpsr tg-renumber IMAGE N... --first M -o OUT` | The new object numbers must be free |
| `openpsr duplicates IMAGE [--system S]` | Same ID and type within one system. `--delete -o OUT` keeps the first of each |
| `openpsr clear-hits IMAGE N... -o OUT` | Or `--all` |
| `openpsr preset IMAGE SYSTEM p25-offsets -o OUT` | Or `800-rebanded`; for systems that can use a custom table |
| `openpsr convert IMAGE -o OUT --psredit` | Without `--psredit`, writes a plain image |

### Copying from another file

```powershell
openpsr copy-from mine.bin other.bin --channels 4 5 --systems 1851 -o new.bin
```

This adds objects from `other.bin` to a copy of `mine.bin`. The numbers are those
of `other.bin` (see them with `list` and `trunking`). A system comes with its
talkgroups. To add only some talkgroups to a system `mine.bin` already has, give
`--talkgroups 12 13 --into 1851`, where `--into` is the system's number in
`mine.bin`. `--searches` (limit and service) and `--sweepers` work the same way,
and any of these options takes `all` instead of numbers. Records are copied as they
are, hit counts start at 0, and nothing is written unless everything fits.

The second file may also be an **ARC500 `.gr5`**:

```powershell
openpsr copy-from mine.bin other.gr5 --channels all --systems all -o new.bin
```

Only its channels, trunking systems, talkgroups, searches and sweepers are read,
never its settings. ARC500 does not save everything, so check what you copy
([what can be lost](web-app.md#arc500-gr5-files)); the command says so each time
and lists any line it had to leave out. To see what a `.gr5` holds before you copy,
run `list`, `trunking` or `search` on it: each reads the file into an empty image,
says it is an ARC500 file and shows the same listing as for an image. Other commands
(`check`, `export` and the rest) still need an image.

## Talkgroups in a spreadsheet

```powershell
openpsr tg-export mine.bin 1851 -o talkgroups.csv
```

```powershell
openpsr tg-import mine.bin 1851 talkgroups.csv -o new.bin
```

`1851` is the system's number from `openpsr trunking`. The columns are those of
the web app ([table](web-app.md#the-openpsr-talkgroup-columns)). The export starts
with each talkgroup's object number, so importing it into the same system
**changes** those talkgroups; `yes` in an added `Delete` column deletes one. A row
with no object number **adds** a talkgroup. To add an export's talkgroups to
another system, ignore its object numbers with `--map Object=ignore`.

`tg-import` also reads RadioReference talkgroup files and other tables, with the
options described next; there, IDs the system already has are skipped unless you
pass `--keep-repeats`, encrypted talkgroups unless you pass `--keep-encrypted`, and
TDMA (P25 Phase 2) talkgroups, which the scanners cannot decode, unless you pass
`--keep-tdma`. A bad row stops the import unless you pass `--skip-bad`.

## Importing other CSV files

`import` (channels) and `tg-import` (talkgroups) read any CSV file. The format is
worked out from the header, as in the web app
([how each is read](web-app.md#importing-a-csv-file)): an OpenPSR export, a
RadioReference file, a CHIRP export, or another table whose columns are guessed
from their names and values.

```powershell
openpsr import mine.bin chirp.csv -o new.bin --inputs --scan-list 4
```

The command first prints how it read the file, for example
`read as CHIRP (detected); columns 2=tag 3=frequency_mhz ...`, then each row it
left out with the reason, each warning, and a count of what it did.

| Option | Meaning |
|---|---|
| `--format F` | `openpsr`, `radioreference`, `chirp` or `custom`, instead of working it out |
| `--map COLUMN=FIELD` | Read a column (its header text, or its number from 1) as a field, or as `ignore`. Repeat for more columns. `openpsr import --help` and `tg-import --help` list the fields |
| `--no-header` | The first row is data |
| `--skip-repeats` / `--keep-repeats` | Leave out, or add, rows the scanner already has (same frequency and tone, or the same talkgroup ID). Other files skip them by default, OpenPSR exports keep them |
| `--scan-list N` | Scan list for added rows that have none in the file, `1` to `20` or `none` |
| `--inputs` | Channels: also add each repeater input (RadioReference's Input or Frequency Input, or CHIRP's Duplex and Offset) as a channel, named with an `i` at the end |
| `--tx-tone` | CHIRP: listen for a transmit-only tone (Tone) |
| `--skip-bad` | Leave out rows with problems instead of stopping |

For example, a table with the columns `Where,What,Notes`:

```powershell
openpsr import mine.bin mine.csv -o new.bin --map Where=frequency_mhz --map What=tag --map Notes=ignore
```

## A system from RadioReference

Programming an area takes one command for the frequency list and one for each trunked
system, each writing a new file that the next reads:

```powershell
openpsr import mine.bin county-frequencies.csv -o step1.bin
openpsr system-import step1.bin trs_sites_736.csv --talkgroups trs_tg_736.csv -o step2.bin
openpsr check step2.bin
```

`system-import` is the command used above for one system:

```powershell
openpsr system-import mine.bin sites.csv --talkgroups talkgroups.csv -o new.bin
```

This adds a trunking system made from a RadioReference **sites file** and,
optionally, a talkgroups file (RadioReference's, an OpenPSR export, or another
table with a talkgroup ID column). It lists the sites first. `--site 1 3` uses only
those sites, by Site Dec (or `2.7` for site 7 of region or RFSS 2, when the same
number appears in several regions). The type is P25 Auto when a site has a NAC and
Motorola 800/900 otherwise; `--type` sets it (the files do not say whether a system
is EDACS or LTR). `--name` names the system (default: their county when all the
sites share one, else the first site's description), `--scan-list` sets the
talkgroups' scan list, and `--keep-encrypted` and `--keep-tdma` work as for
`tg-import`. The command says so when every talkgroup in the file is TDMA (P25
Phase 2, which the scanner cannot decode) and when the sites file marks no
frequency as a control channel.

By default the sites go into **one** system: control channels first, each frequency
once, up to 32, and the command says when some did not fit. A system missing its
voice frequencies cannot follow calls, so for a big multi-site system use
`--per-site`: one system for each site, named after it, every frequency kept.
`--talkgroups-to first` gives the talkgroups to the first system only (default
`all`; the scanner holds 1852 objects in all, so a long list fits in only a few
systems, and the command says where it ran out, writing nothing).

EDACS and LTR number their channels by position, so the file's order is kept as
the LCN order and blanks are kept. They take one `--site`, or `--per-site` for
several. RadioReference's LTR talkgroup numbers run area, home repeater and user
together (`1050` is home repeater 1, user 50) and are read that way.

## Editing everything else as JSON

```powershell
openpsr dump mine.bin -o settings.json
```

Edit the values you want, then:

```powershell
openpsr apply mine.bin settings.json -o new.bin
```

The file holds `general` (including scan list names and Quick Text), `advanced`
(including the weather and SAME entries), `lockouts_hz`, and `channels`,
`systems`, `talkgroups`, `searches` and `sweepers` keyed by object number.

- You can cut the file down to just what you are changing; keep the `format` and
  `version` lines. Anything left out stays as it is.
- `apply` changes objects that exist. Use `add` and `delete` to make or remove
  them.
- Types are checked: a checkbox takes `true` or `false`, not `"yes"`.
- Changing a system's `system_type` also picks a trunking table the new type
  allows, unless you set one.
- Custom fleet map blocks are written exactly as given. Sizes S12 to S14 cover
  2, 4 or 8 blocks, so give the whole group the same code.
- Delay times, squelch types and codes, backlight, control channel dwell and ROAM
  thresholds take only values the web app offers: `delay_tenths` is 5 to 250 in
  steps of 5, for example. An odd value the image already holds stays as it is
  until you change it.
- If anything is refused, nothing is written.

An unedited dump applied back changes nothing. It holds your programming, so
treat it as private.

## Writing to the scanner

Writing replaces **everything** programmed in the scanner.

```powershell
openpsr upload COM3 new.bin
```

What happens:

1. The file is checked. An unrecognized size or header is refused, and so is an
   image holding something broken: a wrong settings checksum, a talkgroup whose system
   does not exist, or a system, search or sweeper that cannot be decoded. (A talkgroup that belongs to no
   system is only a warning in `check`; `tg-move` assigns it and `delete` removes it.) The scanner is not contacted.
2. The scanner's current memory is saved to `backups/` (change the folder with
   `--backup-dir`). If that fails, nothing is written.
3. It [lists what will change](#what-will-change), shows how many bytes differ,
   reminds you which models have been validated, and asks before writing. If no
   bytes would change, it stops after the backup.
4. It writes (about 25 seconds; do not touch the scanner or cable).
5. It reads the scanner back and compares. Look for `verify OK`.

| Option | Meaning |
|---|---|
| `--backup-dir DIR` | Where the backup goes (default `./backups`, under the folder you are in) |
| `-y`, `--yes` | Do not ask before writing |
| `--no-verify` | Skip the read-back. The scanner does not acknowledge a write, so you then have no proof it kept the data |
| `--gap SECONDS` | Time per block, if you need to change the default |

The command exits with status 0 on success (or when there was nothing to do),
and non-zero if it was canceled or anything failed.

### What will change

Before the question, `upload` compares the file with the memory it just read from
the scanner: a summary line, then the settings that differ and the objects that
would be added, removed, moved or changed, with old and new values for what
changed. It is the
same comparison as the web app's Write dialog. At most 40 lines of each kind are
shown. An object that is the same but has another object number is listed as
moved; one that was both moved and edited shows as removed and added. Bytes the tool does not interpret are
written too, so the byte count can be larger than the list suggests. With `-y` the
list is still printed.

## Restoring a backup

Upload the backup file the same way. Its name has the time:

```powershell
openpsr upload COM3 backups\openpsr_backup_20260101-120000.bin
```

## Reporting results

`openpsr report` prints a link to GitHub's compatibility report form with this
tool's version and your operating system and Python version filled in. Save what
`openpsr status COM3` printed to a file and add `--status that-file.txt` to
include it too. Open the link, add your scanner's model and firmware and, if you
got that far, what `download` and `upload` printed, then post it. Nothing is sent
until you do.
Do not attach your memory image unless you are happy for its contents to be
public.

## Using the codecs from Python

The same package can be used as a library. For example, to rename a channel in a
file:

```python
import dataclasses
from openpsr.radios.psr500.image import Image

image = Image.load("mine.bin")
number, channel = next(image.conventional_objects())
image.set_conventional(number, dataclasses.replace(channel, tag="NEW NAME"))
image.save("new.bin")
```

To write to a scanner from a script, use `openpsr.upload.safe_upload`, which
checks the image, hands you a backup to keep, writes and reads back, as
`openpsr upload` does. The transport's `write_image` on its own does none of that.

The library is not yet feature complete, and its interface may change as
features are added.
