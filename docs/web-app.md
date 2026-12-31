# Using the web app

The web app reads your scanner's whole memory, lets you edit a copy in the
browser, and writes it back. It can also show the scanner's screen and press its
keys ([remote control](#remote-control)). Nothing is uploaded anywhere: your
programming stays on your computer.

> **Beta.** Only the GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 have been validated
> on hardware; the other models are supported but not yet validated. Save your own
> copy of what was on the scanner before you write to it.

## What you need

- **Chrome, Edge, Opera or Firefox on a computer.** Talking to the scanner uses Web
  Serial, which Safari and phone browsers do not have. You can still open and edit
  image files without it.
- A suitable cable: see [Cable, connection and troubleshooting](cable.md).

## Your first session

1. Connect the cable and leave the scanner on its normal scan or hold screen.
2. Open the app, choose **Read from radio**, then **Choose port and read**, and
   pick your adapter. Reading takes about 8 seconds and never changes the
   scanner.
3. Use **Save ▾** to save a file right away, and keep it somewhere safe. This
   is your way back.
4. Edit.
5. Choose **Write to radio** (see [Writing](#writing-to-the-scanner)).

![The General tab with made-up data](images/general.png)

## Files

**Open ▾**, then **Open file…** (or drag a file onto the page) accepts:

- a plain memory image, 65,408 bytes (`.bin` or `.img`);
- a PSREdit500 `.bin`, 67,452 bytes.

Anything else is refused. **Save ▾** writes either format, so you can move files
between OpenPSR and PSREdit500.

An ARC500 `.gr5` file is not opened this way. Open or read your scanner's memory,
then bring its channels, systems and searches in with
[Copy from file](#copying-from-another-file)
([what such a file carries](#arc500-gr5-files)).

An image holds the scanner's whole memory. Treat your saved files as private if
your programming is.

### Comparing two files

**Open ▾**, then **Compare with another file…** lists what differs between the image you
are editing and another file. Choose a file, or one of the copies kept from a read
(the same ones **Recent downloads…** lists). The list is the one the Write dialog shows before a write:
settings that changed, channels, trunking systems, talkgroups, searches and sweepers
that were added, removed, moved or changed, lockouts, and how many hit counts differ,
with the number of differing bytes first. Nothing is changed or written.

A comparison reads from one image to the other. By default it goes from the other
file to your image, so a channel you added since a backup shows as *added*. **From
this image to the other file** reads it the other way, which is what writing the other
file over this image would do. Bytes the app does not interpret are compared too, so
the byte count can be larger than what is listed. An ARC500 `.gr5` holds no settings
and is refused (use [Copy from file](#copying-from-another-file) to see what it holds).
The command line version is `openpsr diff`.

## Editing

Edits change only the copy in your browser until you write it to the scanner.

- **Undo** and **Redo** are in the toolbar (also Ctrl+Z and Ctrl+Y when you are
  not typing in a box). Undo history is lost when the page is reloaded.
- A value that will not fit is marked in red with a message, and stays in the box
  until you correct it. Meanwhile a dialog will not save, and on a tab you cannot
  save to a file, write to the scanner or switch tabs. On a tab, where changes
  apply as you type, the setting may hold the last part of your entry that did
  fit: correct it, or use **Undo**.
- The status line says **Unsaved changes** until you save to a file.
- The app keeps a working copy in the browser. After a reload or a crash it
  offers to **Restore** it. If you close or reload the page while a transfer is
  running, or before the last change is kept, the browser asks first. Each tab
  keeps its own copy, so you can have two images open side by side. Copies left
  by closed tabs are offered when you open the app; the 10 newest with unsaved
  changes are kept, and the newest without.
- Bytes the app does not understand are written back exactly as they were read.

| Tab | What you can do there |
|---|---|
| General | Welcome text (with a preview and left, center or right alignment), global and priority options, sound, blink times, backlight, battery, Quick Text, LED color presets. Settings used only by desktop or only by handheld scanners are grouped and labeled. |
| Scan lists | Name and enable the 20 scan lists, and choose the default list. |
| Weather | Weather channel options and the SAME alert entries. |
| Advanced | Signal bar levels, timers and thresholds, ZeroMatic ranges. These change how the radio behaves internally; leave them alone unless you know why you are changing them. |
| Conventional | Add, edit, duplicate and delete channels, one or several at a time, add [common channels](#quick-add-common-channels) from a list, or add, change and delete them from a [CSV file](#importing-a-csv-file) (an OpenPSR export, a RadioReference or CHIRP file, or any table), or copy them from [another file](#copying-from-another-file). |
| Trunking | Systems (frequencies, options, fleet maps, custom tables) and their talkgroups; talkgroups can come from a [CSV file](#importing-a-csv-file), and a system can be made from RadioReference files or copied from another file. |
| Search | Limit and service searches, which can also be copied from another file, and the lockout list shared by searches and sweepers. |
| Sweepers | Add, edit, duplicate and delete sweepers, or copy them from another file. |
| Scanlist mapping | Everything scannable in one table, by list, with search and changes to several objects at once, and a printable sheet of the lists; or, as **Scan order**, what the scanner goes through on each list and why it skips the rest ([scan order](#scan-order-what-the-scanner-goes-through)). |
| Problems | Checks on the current image, including talkgroups that belong to no system, with a one-click fix beside many of them ([fixing a problem](#fixing-a-problem)). Errors stop a write; warnings and notes do not. |
| V-Scanner | The scanner's saved copies of memory ([V-Scanner folders](#v-scanner-folders)). Needs an image only to write one. |
| Remote | The scanner's screen and keys over the cable ([remote control](#remote-control)). Needs no image. |

In the tables, type in the filter box to narrow the rows, click a column heading
to sort, double-click a row (or press its pencil) to edit it, and click a row to
select it for **Duplicate** or **Delete**. On the Conventional, Search and Sweepers
tabs, and for the systems and their talkgroups on the Trunking tab, you can also
[type into the cells](#typing-into-the-channels-table); the Search, Sweepers and
systems tables are described under [searches, sweepers and
systems](#searches-sweepers-and-systems-in-a-table).

On the Conventional and Trunking tabs you can also check several channels or
talkgroups. **Duplicate** and **Delete** then act on all the checked rows,
including any the filter is hiding; with none checked they act on the selected
row. **Delete** asks first and names what it will remove. Several copies go into
free slots with their hit counts at zero and are left checked, while a single
copy opens for editing. One **Undo** takes back the whole step.

### Go to

With an image open, press **Ctrl+K** (Command+K on a Mac), or click **Go to…** at
the top of the page. Type any of these:

- part of a name;
- a frequency in MHz, such as `460` or `155.475`. It finds channels and trunking
  systems that use it, and limit searches whose range holds it;
- a talkgroup ID, as a number or as the system shows it (`01-020` for EDACS).

Arrow keys choose a match and **Enter** opens its tab with that row selected.
**Esc** closes the box.

### Typing into the channels table

![The channels table in Spreadsheet mode, with the scan lists editor open under a cell](images/spreadsheet.png)

The Conventional tab has an **Edit in** switch at the top right, with two choices
(the talkgroup table has the same switch; see [Talkgroups](#talkgroups)):

- **Dialog** (the default): double-click a row, or press its pencil, to open the
  channel in a window with every setting.
- **Spreadsheet**: click a cell and type to change it right in the table. The
  window is still there, behind the pencil, for what the table does not show: the
  hit count, and every setting together. Double-clicking a cell edits that cell. The
  choice is remembered in this browser.

In Spreadsheet mode these columns can be edited in place: **Name**, **MHz**,
**Mode**, **Squelch**, **Delay**, **Lists**, **Flags** and **Alert**. **#** is
read-only. The **Alert** column (alarm, LED and backlight) appears only in
Spreadsheet mode. Press **Shortcuts** (next to the switch), or **?** in the table,
for a list of the keys.

On a Mac, **Ctrl** below is **Command** (Ctrl works too), **Enter** is **Return**,
**Delete** is the **delete** key, and redo is also **Shift+Command+Z**. The shortcuts
list in the app (the **Shortcuts** button, or **?** in the table) shows the names for
your computer.

| Keys | What they do |
|---|---|
| Arrow keys | Move between cells. The row you are on is the selected row, for **Duplicate**, **Delete** and the other commands. **Shift** with up or down selects a block down the column. |
| Enter, F2, or any character | Start editing the selected cell. A character starts it with that character. In a Lists, Flags or Alert cell, Enter, F2 and **Space** open its editor (see below), and a digit also starts the scan lists with that digit. |
| Enter | Save and keep editing the cell below. **Shift**+Enter goes up. On the bottom row it starts a new one (see below). |
| Tab | Save and keep editing the next cell to the right; after the last column it continues in the first column of the next row. **Shift**+Tab goes back. When you are only selecting (not editing), Tab moves the selection the same way. |
| Esc | While editing, cancel the edit and keep what the cell held. The cell stays selected, so the arrow keys carry on from there. Pressed again, it leaves the cells: **Tab** then goes to the column headings, checkboxes and pencils, and **Shift**+Tab back to the toolbar. An arrow key returns to the cell. |
| Delete | Empty the selected cells: a name becomes blank, a squelch becomes none, a delay becomes off, scan lists become none, flags and alert settings go back to their defaults. A frequency or mode cannot be empty. |
| Ctrl+D | Fill down: copy the cell above into the selected cell, or the top cell of a block into the rest of it. What is there is replaced, as in a spreadsheet. |
| Ctrl+C, Ctrl+V | Copy cells and paste them. Pasted text from a spreadsheet fills a block, starting at the selected cell and running right through the editable columns and down the rows. |
| ? | Show this list of keys. |

**Enter on the bottom row starts a new, blank row.** It works for channels,
talkgroups, searches (a limit or a service search, like the row above it) and
sweepers. The new row opens in the column you began typing in, so you can enter a
column of frequencies, or fill one row with **Tab** and press **Enter** for the next.

- Nothing is added to the image until you type a value. **Esc**, or **Enter** with
  nothing typed, leaves the new row out.
- Once you do, the other settings start as they do with **Add channel**. A channel
  with no frequency yet shows an empty MHz cell, and the Problems tab lists it.
- The object goes into the first free slot, as it does with **Add channel**. If
  there are gaps in the numbers, the row moves up to its place when it is added.
- In an empty table, click it and press **Enter** for the first row.

New trunking systems are still made with **Add system**, because the type has
to be chosen first. The Unassigned talkgroups table takes no new rows.

Mode, Squelch and Delay offer a list of choices that narrows as you type; **Enter**
takes the marked choice. You can also type what the list does not hold, such as
`NAC 293`. Squelch reads the same spellings as the CSV import: `100.0`, `D023`,
`023`, `293 NAC`, `none`.

A P25 NAC can be any of 4096 values, so the list does not hold them. Type one to
have it offered: `293`, `FFF` or `NAC 29` each show a **NAC 293 (P25)**, **NAC FFF
(P25)** or **NAC 029 (P25)** entry, padded to three hex digits, and **Enter** takes
it. Digits that are also a tone or a code (`023`, `107`) list those first and the NAC
after them; text that names a NAC (`NAC 293`, `293 NAC`, `$293`, `0x293`) offers only
the NAC. A NAC is not tied to the mode, as in the dialog; P25 channels are normally
AUTO. Pasted text works the same way: `$293`, `0x293`, `NAC 293` and `293 NAC` all
give NAC 293.

`$F7E` is P25's "any NAC". Typed or pasted as a NAC (`F7E`, `$F7E`, `0xF7E`,
`NAC F7E`), it becomes the **Search** squelch instead, which the scanner uses to take
any tone, code or NAC. The owner reported on 2026-12-21 that a channel entered this way,
written to a scanner, searched on that memory slot, as a P25 channel (Auto mode) should.
A NAC F7E already stored in a channel is left alone, and copies as `nac:F7E`
so that it pastes back as a NAC.

**Lists, Flags and Alert** hold several settings, so they open a small editor under
the cell instead of a text box: select the cell and press **Space** (or Enter, F2 or
double-click). **Enter** or **Apply** saves it, **Esc** or **Cancel** drops it, and
a click elsewhere saves it. The whole editor is one step for **Undo**. Tabbing across
a row passes these cells by, so it does not open them.

- **Lists** shows the scan lists as ranges, such as `01-20 Fav`, and a long set as its
  first three groups and a count (`01 03 05 +3`); the full text is the tooltip. The
  editor has a text box and a checkbox for each of the 20 lists, with the names from
  the General tab, plus **Fav**, **Sky**, **All** and **None**; the two stay in step.
  Type `1-5 8 fav` to set exactly those lists, or put a sign in front to change what
  the channel has: `+7` adds list 7, `-3` takes list 3 out, `-1-4` takes out lists 1
  to 4. The same text copies, pastes and fills like any other cell.
- **Flags** shows the flags that are set (`Pri`, `L/O`, `Att`, `Boost`), the first two
  and a count. Digital AGC and Super Track are on in a new channel, so they show only
  when off, as `noAGC` and `noSuper`. The editor has a checkbox for each: Priority,
  Lockout, Attenuator, Audio boost, Digital AGC and Super Track. Pasted text reads
  the same words (`Pri Att noAGC`; `+pri` and `-att` change what is there).
- **Alert** shows the alarm, the LED color with a dot in the color the General tab
  gives that preset, and how many other settings are on (`Alert ● Red +2`). The
  editor has Alarm type, LED color and Backlight, and the LED latch and LED flash
  checkboxes. As text it reads `Alert, LED Red, latch, flash, BL On`; whatever the
  text does not name goes back to its default.

Every cell is checked the way the dialog checks it, as you type. A cell the scanner
cannot take turns red and says why. It stays open until you fix it or press Esc, and
**Save**, **Write to radio** and the tabs wait meanwhile, as they do for a field in
a window. A paste or a fill leaves out the cells that cannot be used, applies the
rest and names the first reason. Each edit, paste or fill is one step for **Undo**,
and everything goes through the same checks as the dialog, so what the table accepts
is what a write would carry.

When the table is sorted or filtered, a row stays where the sort puts it, so a row
can move after you change the cell it is sorted by.

### Talkgroups

![The Trunking tab with made-up data](images/trunking.png)

Pick a system, then work on its talkgroups:

- **Add**, **Add wildcard**, **Duplicate** and **Delete**.
- Check talkgroups to **Duplicate** or **Delete** them together, **Copy to** or
  **Move to** another system, **Renumber** their object IDs, or **Cut**,
  **Copy** and **Paste** them.
- **Find duplicates** lists talkgroups with the same ID and type and lets you
  delete the extra copies.

Duplicating a system does not copy its talkgroups. **CSV ▾**, above the talkgroup
table, holds **Export CSV** and **Import CSV…**.

The talkgroup table has the same **Edit in** switch as the channels table, with
Dialog or Spreadsheet, and the one choice is remembered for both. In Spreadsheet mode
click a cell and type, as [described above](#typing-into-the-channels-table): the
keys, suggestions, paste, fill down and **Undo** work the same way. These columns can
be edited in place:

- **ID**: a decimal ID, a hex ID (`0x10F`), or `Wildcard`. On an EDACS system an ID
  can be typed as agency and fleet-subfleet (`12-034`), and on an LTR system as
  area-home repeater-user (`1-02-003`), as the dialog's hint and the CSV import do.
  Typing a number into a wildcard talkgroup makes it an ordinary one.
- **Name**, up to 16 characters.
- **Type**: **Talkgroup** or **Private**, from a list that narrows as you type.
- **Delay**: `off` or 0.5 to 25 seconds in half-second steps, from a list.
- **Flags**: `Pri`, `L/O` and `Boost`, in the same small editor as for channels (a
  talkgroup has no attenuator, digital AGC or Super Track). **Lists** and **Alert**
  work as they do for channels, and **Alert** appears only in Spreadsheet mode.

The hit count, and everything together, are still in the dialog behind the pencil.
The **Shortcuts** button and the **?** key list the keys here too. Not tried on a
scanner.

### Searches, sweepers and systems in a table

The Search, Sweepers and Trunking tabs have the same **Edit in** switch, Dialog or
Spreadsheet, and the one choice is remembered for all of them. In Spreadsheet mode
click a cell and type, as [described above](#typing-into-the-channels-table): the
keys, suggestions, paste, fill down and **Undo** work the same way. **Lists**,
**Flags** and **Alert** work as they do for channels (searches and sweepers have
Priority, L/O, Att, Down and noZM, and the Alert and Lists columns appear only in
Spreadsheet mode). Not tried on a scanner.

**Search.** **Name**, **Mode** (AM, FM or AUTO) and **Delay** are typed. The
**Searches** cell holds a limit search's range as one entry, low frequency first, in
MHz: `160.215-161.565`. For a service search it holds the service and the groups
that are on, `Marine Radio: 1-12 16` (the service alone keeps the groups; another
service turns every group on, as in the dialog), and its small editor has a service
list and a checkbox for each group. Whether a row is a limit or a service search is
changed in the dialog, not in the table.

**Sweepers.** **Name**, **Type** (All Bands or Public Safety), **Special** (yes or no)
and **Delay** are typed. **Groups** holds the groups of the sweeper's current type
as `all`, `none` or numbers (`1-5 8`, or `+7` and `-3` to change them), with a
checkbox for each in its small editor; each type keeps its own choices.

**Trunking systems.** In Spreadsheet mode the list of systems becomes a table above
the talkgroups; click a row to choose the system whose talkgroups are shown. These
columns can be edited: **Name**, **Dwell** (0 to 200, in units of 100 ms),
**Multi site** (Off, ROAM or STAT), **ROAM low** and **ROAM high** (0 to 99, only for
a Motorola or P25 system in ROAM mode), **Tables** (Normal/Default, Splinter or
Custom, only where the system type has a choice), **LCNs** and **Locked out**. A
setting the system's type does not have shows as n/a, and typing into it says why
it does not apply, as the dialog greys it out. The **LCNs** editor holds the
frequencies in MHz in LCN order, a space between them, with a dash for a position
left empty (an EDACS or LTR system keeps those positions); pasting a column works.
The **Type** is read-only in the table, because changing it between Motorola/P25 and
EDACS/LTR reorganizes the stored data; change it in the dialog, which says so first.
The options, fleet map and custom tables are in the dialog too.

### Fixing a problem

Many rows on the **Problems** tab have a button beside them that settles the problem in one step.
Each fix is one step for **Undo**, and the row goes away once the check passes. A line under the tab's
heading says what the last fix did and has its own **Undo** button. **Show** still opens the tab the
problem is about.

| Problem | Fix |
|---|---|
| A system with no talkgroup | **Add wildcard talkgroup** puts one wildcard talkgroup in the system, on the default scan list (the first list that is switched on when the default is off). **Lock out system** is the quieter alternative. When several systems are in the same state, one **Add a wildcard to each** reaches all of them, also the ones the line does not name. |
| A talkgroup that belongs to no system | **Assign to system…** lists your systems; **Delete** removes it. With more than three, one button acts on all of them. |
| A talkgroup in no scan list | **Add to list…** lists the lists that are switched on, then Favorites and Skywarn. |
| The default scan list is not switched on | **Switch on list N**. |
| A channel with no frequency | **Delete channel**. |
| A channel with no name | **Name it…** asks for the name (up to 16 characters); an empty or too long name is refused with the reason and nothing changes. |
| A sweeper or service search with every group off | **Turn all groups on**. |
| A delay, squelch or backlight value that is not a known setting | No button: **Show** opens the tab, where you choose a listed value. Such a value came from another program or a damaged file. It does not stop a write, but a CSV import may refuse it. |
| The settings checksum is wrong | **Repair checksum** makes it match the settings as they are. Look over the settings first ([why](#a-wrong-settings-checksum)). |

A fix is offered only where one action clearly settles the problem. The ones that give something up
(a delete, a lockout) are drawn quietly. Nothing here is new to the scanner's memory beyond what the
same edit does on the tab itself; the fixes use the same codecs. They were checked with made-up data in
the in-app browser and the tests, not on a scanner. The command line has no fixes: `openpsr check` lists
the same problems, and the editing commands make the same changes.

### A wrong settings checksum

The scanner's memory holds a checksum over its settings: the General, Scan lists, Weather
and Advanced tabs and the search lockouts. When it does not match, one of those bytes was
changed by something other than an editor, such as a damaged file, or a scanner read after
a write that was cut short. The Problems tab lists it as an error, and the app will not write the image.

The checksum cannot say which setting is wrong. If you have an undamaged backup, use that.
Otherwise look over those tabs, correct what is wrong, and use **Repair checksum**. (Changing any
of those settings also makes the checksum match.) Channels, systems, talkgroups, searches
and sweepers are not covered by it. What a scanner does with a wrong checksum has not been tried.

**Save ▾** still saves an image that has errors, and **Export CSV** still exports channels or
talkgroups that hold an odd value, so you can always get your data out. Both say so when it happens.

### Programming an area from RadioReference

Programming an area takes two imports, one on each tab, however many files RadioReference
gave you:

1. **The frequency list** (a county's conventional frequencies, such as the file
   Broadcastify's county page offers): on the **Conventional** tab choose **CSV ▾**, then
   **Import CSV…**, and pick the file. It is read by its header; the dialog shows what
   each row will do before anything changes, and **Import** adds them as one step.
2. **Each trunked system** (RadioReference's system page offers a **sites** file, named like
   `trs_sites_736.csv`, and a **talkgroups** file, `trs_tg_736.csv`): on the **Trunking** tab
   choose **Import CSV…** in the top toolbar and pick the **sites** file. The **New system from
   RadioReference files** dialog opens with it; add the same system's **talkgroups** file in
   that dialog, check the sites, type and name, and press **Add system**. One import makes the
   system and its talkgroups. Repeat for the next system.
3. Look at the **Problems** tab, then **Write to radio**.

A file chosen on the wrong tab is not read: the dialog says which tab it belongs on. How
the sites become systems, and how TDMA and encrypted talkgroups are handled, is
[below](#a-system-from-radioreference).

### Quick add: common channels

**Quick add…** on the Conventional tab adds channels from a built-in list, for
putting them on a scan list of your choice:

| Set | Channels | Mode |
|---|---|---|
| FRS/GMRS | 1 to 22, and the inputs of the repeater channels (not checked at first) | FM; 08 to 14 NFM |
| MURS | 1 to 5 | NFM; 4 and 5 FM |
| CB | 1 to 40 | AM |
| Amateur calling | FM calling frequencies from 10 m to 23 cm, and the space station's voice downlink | FM |
| Business | The "color dot" and "star" channels, and other itinerant frequencies (not checked at first) | NFM |

Choose a set, check the channels you want and the scan lists they go on, and press
**Add**. A channel whose frequency the image already has is marked **already have**
and starts unchecked. The new channels are otherwise the same as those from **Add
channel**, they are left checked in the table, and one **Undo** takes them all back.

**Squelch** is what the scanner does about tones. You hear everything either way:

- **Search** (the default) shows the CTCSS tone or DCS code the scanner finds, if
  there is one. It can show a P25 channel's NAC too, if you set that channel's
  mode to AUTO afterward.
- **None** does not look for a tone or code.

CB has no such choice, because AM does not use them. The choice is remembered in
the browser.

The sets are US channels, and a set is not a promise that your model can receive
all of it. To hear a whole service without using a channel for each frequency, add
a service search on the Search tab instead.

### Importing a CSV file

The Conventional tab has **Import CSV…** in its **CSV ▾** menu, next to **Export CSV**.
The Trunking tab has one in its top toolbar and one above each system's talkgroups; both open the same dialog. It
reads a file, or rows pasted from a spreadsheet, in any of these layouts:

| Read as | Recognized by its header | What it does |
|---|---|---|
| OpenPSR export | The columns **Export CSV** writes | A row with an object number changes that channel or talkgroup, and `yes` in a `delete` column deletes it. A row with a blank object number adds one. Values are read strictly: a value the scanner cannot take is a problem in that row. |
| RadioReference | A conventional frequency file (`Frequency`, `Input`, `Tone`, `Mode`, `Description`, `Tag`, or the longer layout below) or a talkgroups file (`Decimal`, `Hex`, `Alpha Tag`, `Mode`, `Description`, `Tag`, `Category`) | Adds channels or talkgroups. |
| CHIRP | CHIRP's own CSV export (`Location`, `Name`, `Frequency`, `Duplex`, `Offset`, `Tone`, `rToneFreq`, `cToneFreq`, ...) | Adds channels. |
| Other | Anything else | You say which column is which; the app guesses from the header names, and from the values when the names say nothing. |

The format the app recognized is shown under **Read as**, and you can change it.
**Columns** lists every column of the file with a few of its values and what it is
read as; change any of them, or set a column to **(ignore)**. Columns you map by
hand in an "Other" file are remembered in this browser, so the next file with the
same header maps itself.

![Import CSV reading a CHIRP export with made-up data](images/import.png)

Before anything changes, the dialog lists every row with what it will do: **Add**,
**Change**, **Same** (already as written), **Delete**, **Left out** with the reason
(a mode the scanner cannot receive, a repeat, an encrypted talkgroup), or
**Problem**. Rows with problems are left out; the rest are applied when you press
**Import**, and one **Undo** takes the whole import back.

Choices, shown when they apply:

- **Leave out channels the scanner already has** (same frequency and tone), or for
  talkgroups **Leave out talkgroups whose ID the system already has**. On by
  default, except for OpenPSR exports, whose rows are taken as written.
- **Also add each repeater input as a channel**, from RadioReference's Input column
  or CHIRP's Duplex and Offset; the extra channel's name ends in `i`. Off by default.
- **Scan list for new channels** (or talkgroups), used when the file has no scan
  list column.
- RadioReference talkgroups: **Leave out encrypted talkgroups** (Mode contains E) and
  **Leave out TDMA talkgroups** (Mode starts with T). Both are on by default: TDMA
  is P25 Phase 2, and the scanners decode Phase 1 (FDMA) only.
- CHIRP: **Listen for transmit-only tones** (see below).

How the files are read, apart from OpenPSR exports:

- **Names** are cut to 16 characters and kept to plain text. For channels,
  RadioReference's Alpha Tag is used when the file has one, then its Description;
  without an Alpha Tag column, the Description, then the Tag. A channel with no name
  at all is named after its frequency. Talkgroups take their name from Alpha Tag
  only.
- **Frequencies** may be in MHz, kHz or Hz: a number with a decimal point, or below
  25000, is MHz. They must be on the scanner's 625 Hz step.
- **Modes**: FM, NFM (also FMN or NBFM), AM and AUTO. P25 becomes AUTO, as the
  scanner stores its P25 conventional channels. A row in any other mode (DMR, NXDN,
  D-STAR, WFM and so on) is left out. County lists also hold the frequencies of
  trunked systems (modes such as `Project 25`, `Motorola`, `LTR` and `EDACS`);
  those belong to a system, not a channel, so they are left out with a pointer to
  making the system from its sites file. RadioReference writes "no repeater input"
  as `0.00000`, which is read as none.
- **Tones**: a CTCSS tone (`146.2`, `146.2 PL`), a DCS code (`023`, `D023N`), a P25
  NAC in hex (`293 NAC`, `NAC 293`, `$293`, `0x293`; `$F7E`, "any NAC", becomes Search), or none (`CSQ`, blank). A tone the scanner does not have, or an inverted DCS code,
  which the scanners do not support, leaves the channel without a tone, with a note.
- **CHIRP's tones**: TSQL listens for cToneFreq; DTCS for DtcsCode; Cross for the part
  after the arrow in CrossMode (Tone from cToneFreq, DTCS from RxDtcsCode). The
  second letter of DtcsPolarity is the receive polarity, and R (inverted) gives no
  tone. CHIRP's plain Tone is only sent to a repeater, so by default it gives no
  tone; **Listen for transmit-only tones** uses it anyway. Skip `S` locks the
  channel out. Location, Power, TStep, Comment and the D-STAR columns are not used.

RadioReference's conventional frequency files are read in either of two layouts,
so older downloads keep working. The older one,
`Frequency,Input,Tone,Mode,Description,Tag`, comes from sample rows the owner
supplied (2026-12-06). The newer one, `Frequency Output,Frequency Input,FCC
Callsign,Agency/Category,Description,Alpha Tag,PL Output Tone,PL Input Tone,Mode,
Class Station Code,Tag`, was first written from the owner's memory of a download;
the owner then imported a real RadioReference file in this layout, including a P25
conventional channel with a NAC, and tried the result on a scanner (2026-12-10).
A P25 row is read as mode AUTO with its NAC (a PL Output Tone such as `107 NAC`).
In the newer layout the frequency is Frequency Output, the repeater input is
Frequency Input, and the tone is PL Output Tone, the one the repeater sends;
PL Input Tone, FCC Callsign, Agency/Category, Class Station Code and Tag are not
used.

The CHIRP layout comes from CHIRP exports the owner supplied (2026-12-09). The
RadioReference sites and talkgroups layouts come from sample rows the owner
supplied (2026-12-06) and match the sample files of another open-source scanner
project. The owner reported on 2026-12-06 that channels and a
system imported from real RadioReference downloads work on a scanner (with the
import dialogs this one replaced).

#### The OpenPSR channel columns

Easiest way to get them right: export first and edit that file. A file may keep
only the columns it changes, as long as it has `object`. The columns are listed in
the [command line guide](cli.md#editing-channels-in-a-spreadsheet).

#### The OpenPSR talkgroup columns

**Export CSV**, in the **CSV ▾** menu on the Trunking tab, saves the current system's talkgroups (only the
checked ones, if any are checked). Importing that file into the same system changes
those talkgroups; into another system, set the Object column to **(ignore)** to add
them there as new talkgroups.

| Column | Values |
|---|---|
| Object | The talkgroup's object number. Left blank, or ignored, the row adds a talkgroup. |
| Talkgroup/Radio ID | A decimal ID; `AA-FFS` on EDACS or `A-HH-UUU` on LTR; or `Wildcard`. A new talkgroup needs one. |
| Object Type | `Group` or `Private` |
| Alpha Tag | Up to 16 characters |
| Delay | `Yes` or `No` |
| Delay Time | Seconds, for example `2.0` |
| Priority, Lock-Out, Audio Boost | `Yes` or `No` |
| Scan Lists | 22 characters: one for each list 1 to 20 (the last digit of its number, or `-`), then `F` for Favorites and `S` for Skywarn (or `-`) |
| Alarm Type, Backlight Mode | The names shown in the talkgroup editor |
| LED Color | A color preset number, `0` to `7`, as the presets' colors can be changed. An import also reads the factory color names (`Off`, `Red`, `Yellow`, `Green`, `Aqua`, `Blue`, `Magenta`, `White`) as 0 to 7, whatever color that preset is now. |
| LED Latch, LED Flash | `Yes` or `No` |
| Delete | Added by hand: `yes` deletes the talkgroup the row names. |

The command line tool reads and writes the same files
([talkgroups in a spreadsheet](cli.md#talkgroups-in-a-spreadsheet)).

### A system from RadioReference

Choose a RadioReference **sites file** in the Trunking tab's **Import CSV…** and the
app opens **New system from RadioReference files** with it:

1. The sites file (columns such as `RFSS` or `Region`, `Site Dec`, `Site Hex`,
   `Site NAC`, `Description`, `County Name`, `Lat`, `Lon`, `Range`, `Frequencies`; a
   site's frequencies run on past the last heading). Tick the sites to use, choose
   the system's type, and say how to **Make** them (below). The app suggests P25
   Auto when the sites have a NAC and Motorola 800/900 when they do not; EDACS
   and LTR files do not say which they are, so choose **EDACS Standard**, **EDACS
   Narrow** or **LTR** yourself.
2. Optionally a **talkgroups file** (RadioReference's, an OpenPSR export, or any
   file with a column the app recognizes as the talkgroup ID), with the scan list
   the talkgroups go on and the mode filters above. When every talkgroup in the
   file is TDMA, the dialog says so: the system is probably P25 Phase 2, which the
   scanner cannot decode, so none of its talkgroups would be heard.

**One system from all the ticked sites.** It is named after their county when they
share one, else after the first site. Their frequencies go into one system,
control channels (the ones the file marks with a `c`) first and each frequency
once, up to the scanner's 32; the dialog says if some did not fit. A system
missing its voice frequencies cannot follow calls, so when the sites list more than
32 the dialog warns and suggests the next choice. If the file marks no frequency as a
control channel, the dialog says so and the frequencies go in in the file's order.

**One system for each ticked site.** Each site becomes its own system, named after
it (a name clash gets the region and site number). This is the way to import a
large multi-site system, such as a statewide one: it keeps every frequency, and it
is the only way to bring in several EDACS or LTR sites. It is chosen for you when
the ticked sites list more than 32 frequencies, or for EDACS and LTR with more than one
site. The scanner holds 1852 objects in all, so a long talkgroup list fits in
only a few systems: **Talkgroups go in** every system when that fits, and
otherwise in the first system only (you can choose). If the talkgroups do not fit
at all, the dialog says where it ran out and nothing is added.

**Systems with few or no talkgroups.** The scanner follows the talkgroups on the scan
lists, so a system that holds no talkgroup at all is never tried. The owner reported
(2026-12-21) that such a system did nothing on a scanner even with its signal in range,
and that a system holding only a wildcard talkgroup (Add wildcard on the Trunking tab)
worked when its signal could be heard. The Problems tab warns about each system with no
talkgroup at all (one line for several), not about one holding only a wildcard. A
long talkgroup list that is put in the first system only, as the one-system-per-site
import may do, leaves the other systems empty; give each a talkgroup, or delete them.
An earlier watch with nothing in range (PRO-652, 2026-12-17) could not tell any of this.

#### Unassigned talkgroups

An image can hold talkgroups that belong to no system, as a read of a scanner may bring
(one made at its front panel did). Such talkgroups appear in their own **Unassigned
talkgroups** table below the systems, with the same columns, the same Dialog or Spreadsheet
editing and the same pencil. Check one or more and use **Assign to system…** to make them
part of a system, or **Delete**; each is one step for **Undo**. The Problems tab lists them
as a warning, which does not stop a write: the image is as the scanner made it. The owner
reported (2026-12-21) that an image holding one was written to a scanner and worked. A talkgroup
whose system does not exist at all is different; the Problems tab lists it as an error and
the Write dialog refuses the image.

**EDACS and LTR number their channels by position** (LCN), so the file's order is
kept as the LCN order, a blank (`0.000000`) leaves that LCN empty, and a frequency
the scanner cannot use leaves a blank too. Without a position they could not
be told apart, so one combined system takes one site.

RadioReference writes an **LTR** talkgroup as one decimal number with the area,
home repeater (two digits) and user (three digits) run together: `1050` is home
repeater 1, user 50. The import reads it that way, as `A-HH-UUU`, which is how
the scanner shows LTR talkgroups. EDACS and Motorola IDs are plain decimal numbers
and are read as they are.

The site NAC and location columns are not stored. One **Undo** takes the whole
import back.

### Copying from another file

**Copy from file…** (Conventional, Trunking, Search and Sweepers tabs) copies things
from a second file into the image that is open: pick the file (a saved image, a
PSREdit500 `.bin` or an [ARC500 `.gr5`](#arc500-gr5-files)), choose **Channels**,
**Systems**, **Talkgroups** or **Searches** (which includes sweepers), tick what you
want and press **Copy**. The file you pick is only read.

- A **system** comes with all its talkgroups and its custom frequency tables, and
  is allocated as a new one is.
- **Talkgroups** go into a system that is already in the open image: choose the
  system they come from and the one they go into.
- Records are copied as they are, including bytes the app does not interpret, and
  hit counts start at 0. Scan list numbers are copied as they are, so they mean the
  list with that number in the open image, whatever it is named there.
- New objects take free slots, and nothing is copied unless everything fits (the
  dialog shows how many slots it needs and how many are free).
- Settings and the lockout list are not copied.

One **Undo** takes the whole copy back. The owner reported on 2026-12-06 that
copying from another file was tried on a scanner and works. Searches and sweepers
were added later; ones copied the same way with the command line tool were written
to a scanner and read back identical, and the owner reported they looked right
(2026-12-07).

#### ARC500 `.gr5` files

A `.gr5` file is copied from, not opened ([see Files](#files)). Only the file's channels, trunking systems, talkgroups,
searches and sweepers are read, never its settings.

ARC500 does not save everything a scanner holds, and the app says so when you pick
one of its files. Check what you copy:

- some frequencies are rounded down (851.00625 MHz can become 851.00000);
- delay off on a talkgroup or search can be saved as on;
- some search and sweeper band choices are lost, and searches have no priority or
  Skywarn setting in the file.

A line the app cannot read is left out, and the dialog lists it. The details are in
[the format notes](radios/psr500/gr5.md). This was made from files saved by
ARC500 2.07 (Basic); other versions have not been seen. Objects copied from a
made-up `.gr5` with the command line tool were written to a scanner and read back
identical, and the owner reported that the scanner showed what was expected
(2026-12-07).

### Order, and scan lists as a whole

- **Move up** and **Move down** (Conventional tab, and the talkgroups on the Trunking
  tab) swap the selected channel or talkgroup with the one before or after it in
  object order, which is the order shown when the Conventional table is sorted by
  `#`, and the order talkgroups are listed in before you sort by any column. For a
  talkgroup, the neighbor is the previous or next talkgroup of the same system. Each keeps its own settings, scan lists and hit count. The buttons
  are off while any row is checked. The owner reported on 2026-12-06 that
  reordering works on a scanner.
- On the **Scanlist mapping** tab, **Copy, move or swap lists…** puts everything on
  one scan list onto another: *copy* adds the second list to everything on the
  first, *move* takes everything off the first and puts it on the second, *swap*
  trades the two lists' contents. It covers channels, talkgroups, searches and
  sweepers, and can copy or swap the two names too. Favorites, Skywarn and whether
  a list is enabled are not changed.
- With a numbered list shown, **Move to list…** takes the checked objects off that
  list and puts them on another. (**Edit lists and alerts…** still adds to, removes
  from or sets the lists of the checked objects.)

One **Undo** takes back each of these.

### Scan order: what the scanner goes through

The **Scanlist mapping** tab has a **View** switch, **Table** or **Scan order**, and remembers the
choice. Scan order shows one scan list at a time (choose it in **List**; the choices carry how many
objects the scanner scans and skips on each): the channels, talkgroups, searches and sweepers on it,
in the order of their object numbers, which is also the order of the printed sheet. The ones the
scanner scans are numbered 1, 2, 3 and so on. The ones it skips have no number and say why:

| Reason | Meaning |
|---|---|
| Locked out | the object's own lockout is on; **Unlock** takes it off |
| System locked out | a talkgroup's system is locked out; **Unlock system** takes it off |
| System has no channels | a talkgroup's system has no control or voice channels (an empty LCN list) |
| List switched off | the list is not enabled; a banner above the table has **Switch on** |
| On no scan list | shown on the **On no list** choice: objects on no list at all |

**Show skipped only** narrows the table to the objects that are skipped, and the usual filter box
still works. Under the table, **Systems the scanner never tries** lists each system with no
control or voice channels, each one that is locked out, and each with no talkgroup at all (a
wildcard counts as one), with **Add wildcard talkgroup** or **Unlock system** where that settles it.
The Problems tab has a **Scan order** button on the rows it fits, which opens this view on the
right list.

Every fix is one step for **Undo**. A list that is switched off wins over the other reasons on it:
once it is on, the objects' own lockouts show. Only reasons that follow from the settings are named.
The scanner's own behavior was checked for one: a system with no talkgroup is never tried (the owner's
report, 2026-12-21). That a locked-out system or one with no channels is skipped, and that the scan
order is the object order, follow from what the settings mean and from the reordering the owner
reported working on a scanner (2026-12-06). The view was checked in the in-app browser with
made-up data, not on a scanner.

### Hit counts

The scanner counts how often each object has been active, if the option is on.
**Clear** in an object's editor, or **Clear hit counts** in the Scanlist mapping,
sets them back to zero. Like every edit, it reaches the scanner when you write.

### Printing the scan lists

**Print sheet…** on the Scanlist mapping tab makes a page of what is on each scan
list, to keep with the scanner: a heading for each list (its number, name, and
"off" if the scanner has it switched off), then its channels, talkgroups,
searches and sweepers in scanning order, with frequency or ID, name and
a few details. Locked-out objects are struck through. Lists with nothing on them
are left out unless you ask for them, and Favorites, Skywarn and objects on no
list come after the numbered lists. Choose the kinds of object to include and
check the page in the preview, then press **Print…**: your browser's print
dialog opens, where you can also save a PDF. Hit counts are not on the sheet.
It reads the image as it is open now, including edits not yet written. This is
new in 0.4.0; the owner reported on 2026-12-09 that it works.

![The print sheet dialog with made-up data](images/print-sheet.png)

## Writing to the scanner

Writing replaces **everything** programmed in the scanner with the image in the
browser, which is why it is backed up first and shown to you before it is written.

1. Choose **Write to radio**. Only the PSR-500, PSR-600, PRO-106, PRO-197, PRO-651 and PRO-652
   have been validated, and the window says so.
2. Leave both safety options on unless you have a reason not to:
   - **Back up the scanner's current memory first** (about 8 seconds). The backup
     is kept in the browser and also downloaded as a file.
   - **Read the scanner back afterward to check it** (about 8 seconds). The
     scanner does not acknowledge a write, so this is the only proof that it kept
     the data.
3. Choose **Choose port and write**. (If you turned the backup off, the window also asks
   you to tick that you understand there is no backup of what is on the scanner.)
4. With a backup, the app shows how many bytes differ and what will change, then
   waits for you to confirm. The list says which settings change (old value to
   new), which channels, talkgroups, trunking systems, search objects and sweepers
   are added, removed, moved or changed, and what changes in the lockout list and
   in hit counts. An object that is the same but has another object number is
   listed as moved. It compares the scanner's memory, as read for the backup, with the
   image you are writing; bytes the app does not interpret are written too, so the
   byte count can be larger than what is listed. Without a backup there is nothing
   to compare against, so no list is shown.
5. Writing takes about 25 seconds. Do not touch the scanner or the cable.

The app remembers your two safety choices. It will not write an image whose size
or header it does not recognize, or one with errors on the Problems tab (the
command line refuses the same ones).

![The write dialog](images/write.png)

| Result | Meaning |
|---|---|
| Written and verified | The scanner's memory matches your image. |
| Scanner already matches | There was nothing to change, so nothing was written. |
| Written, but not verified | You turned the read-back off, or it could not be done. Read the scanner and compare before relying on it. |
| Read back differently | The scanner does not hold what was sent. Put your backup back. |
| The write did not finish | The cable came loose or the port was lost partway, so the scanner may hold only part of the image. Check the cable, then **Write again**, or put your backup back. |

### Getting your old programming back

- Choose **Open ▾**, then **Recent downloads…**, choose the entry called *scanner
  backup before write …*, **Open** it, then **Write to radio**.
- Or **Open ▾**, then **Open file…** on the backup file that was downloaded, then
  write it.

**Recent downloads** keeps the 20 newest reads, the 20 newest backups and the 63
newest copies from **Save all folders…** (three full runs). It lives in the
browser's storage, which can be cleared, so files you save yourself are the only
copy you can count on.

## V-Scanner folders

The scanner keeps 21 saved copies of its memory, folders 00 to 20. The
**V-Scanner** tab (or the **V-Scanner** button at the top) works with them over the
cable. Nothing on this tab changes the memory the scanner is using. To put a folder
into use, load it on the scanner: FUNC, then the VS key (PROG).

Opening a folder, editing it and writing it back, writing an opened
file to a folder, saving a folder to a file and erasing one have been tried on a
scanner, and a folder written from here loaded there and worked. The owner
reported on 2026-12-17 that V-Scanner works fully on a PRO-106, and on 2026-12-21 that it
worked on a PSR-500 and a PSR-600.

Press **Read folder list** and choose the port. The scanner should be on its normal
scan or hold screen. Just after one folder action the scanner takes about 6 seconds
to answer the next, and the app waits for it. Each folder then has:

| Button | What it does |
|---|---|
| Open | Reads the folder into the editor, like a file. A copy is kept in **Recent downloads**. |
| Save file | Reads the folder and downloads it as an image file. |
| Write here | Saves the open image in this folder, under a name of up to 16 characters. |
| Erase | Empties the folder. |

Before a folder is replaced or erased it is backed up (in **Recent downloads** and as
a downloaded file), and a written folder is read back and compared. Both can be
turned off in the dialog, and the choice is remembered. If a folder no longer holds
what the list showed (for example, you saved to it on the scanner since), nothing
is changed and the tab asks you to read the list again.

**Save all folders…** (beside **Read folder list**) saves every folder that holds
something as its own image file, in one go. Choose a directory (Chrome and
Edge let you, but not Downloads, Documents, Desktop or your user folder
themselves: choose or create a directory inside one, with the picker's New folder
button); a new directory named `openpsr-folders-` and the time is made inside
it, so nothing already there is replaced, and each folder is saved as
`vscanner_NN_name.bin`. A browser that cannot save into a directory keeps the copies
in **Recent downloads** instead. It reads only: the scanner and its folders are not
changed. Reading takes about 6 seconds per folder that holds something, and
**Stop after this folder** ends it early, keeping what was already saved. This is
new in 0.4.0; the owner reported on 2026-12-09 that it works on a scanner (model
not stated).

![The Save all folders dialog](images/save-folders.png)

A folder does not hold the unused space of a memory image, so an image read from
a folder has `FF` there.

## Remote control

The **Remote** tab shows the scanner's screen and LED and presses its keys over
the same cable. It neither reads nor writes the memory, and needs no image. Get
there with **Remote control** in the toolbar or on the start page.

![The Remote tab with made-up data](images/remote.png)

1. Connect the cable and turn the scanner on.
2. Choose **Remote control**, then **Connect**, and pick your adapter.
3. Press keys on the picture with the mouse, by touch, or with Tab and Enter. The
   computer's keyboard works too, as long as you are not typing in a box and no
   dialog is open:

   | Computer key | Scanner key |
   |---|---|
   | Arrow keys | Up, Down, Left, Right (held down, they repeat) |
   | 0-9 (also on the number pad) and the point | 0-9 and the decimal point |
   | Enter | ENT |
   | Space bar | SEL |
   | Esc | CLR |

   So `146.520` then Enter enters that frequency in Tune. Keys with Ctrl, Alt or
   Cmd are left alone.

**Tune to** (under the Connect row) does this for you: type a frequency in MHz
(from 25 to 1300, for example `146.520`; a trailing "MHz" is fine) and choose **Go**
or press Enter. The app presses TUNE (unless the scanner is in Tune already), then
the digits and point, then ENT. Each digit is sent only while the screen shows Tune,
because digits pressed anywhere else would change something else; if the scanner
does not get there within two seconds, or leaves Tune part-way, the rest is not
sent and the app says so. It will not start while a frequency is half typed on the
scanner: press CLR there first. The scanner turns away a frequency it does not
cover. It was checked against a stand-in scanner, and the owner then tried it on a
scanner and reported on 2026-12-17 that it works (model not stated).

**Front panel** chooses the desktop or the handheld layout. **Automatic** follows
what the scanner reports about itself.

> **Keys act like the scanner's own.** Some change its programming (for example
> L/OUT, PRI, ATT, or anything under PROG or PGM), with no backup and no undo.

- The words and symbols printed beside some keys can be pressed too. The app
  presses FUNC, waits for the **F** on the screen plus a fifth of a second, and only
  then presses the key.
  If F does not appear, nothing more is sent.
- Keys are sent one at a time, at least a fifth of a second apart. A key cannot be
  held down on the scanner; a held arrow on the keyboard presses again about five
  times a second instead.
- The scanner does not send its cursor, so the app places it from what the screen
  shows: on the last character while you type a frequency in Tune, and at the
  colon of the second line in a list of settings, where the list moves under it.
  Other screens may have a cursor that the app does not show. These places were
  worked out on a PRO-652.
- Along the **contrast** digits and in the **text editor** the screen does not
  show where the cursor is. A faint line marks the range, and a steady line under
  one character is the app's estimate from the keys pressed in it:
  - in the editor it starts in the first column when opened from a menu, follows
    **Left** and **Right**, and keeps its column from line to line;
  - on contrast it appears once **Left** or **Right** has been pressed six times,
    which reaches `1` or `7` from anywhere, and follows from there.

  At either end a further press leaves the cursor where it is, as on the scanner.
  The estimate is dropped after a key whose effect the app does not know, such as
  typing or anything with FUNC. In the editor, press **Left** or **Right** until
  it comes back. Keys pressed on the scanner itself are not seen, so after using
  them do not trust the steady line until you have pressed one of the two all the
  way to its end.
- Volume and squelch cannot be set remotely.
- The LED shows the color the scanner reports, including flashing; a very short
  flash can be missed.
- If the scanner stops answering, the picture dims and keys are not sent.
- Leaving the tab, or opening **Read from radio** or **Write to radio**,
  disconnects.

The owner reported (2026-12-04) that this tab works well on a PRO-652, and
(2026-12-06) that every key, every printed function (including the key lock on the
handheld layout) and the handheld layout work, the last on a PRO-651, and
(2026-12-17) that this tab and the V-Scanner tab work fully on a PRO-106, and (2026-12-21) that both worked on a PSR-500
and a PSR-600. Holding a
key down on the scanner is not possible.

## Installing and offline use

The **Install app** button (or the install button in the address bar) installs
the app. Firefox does not offer the button; use its own install option in the
address bar or menu. Once opened, it also works without a network connection. When a newer
version has downloaded, the app says so and keeps running the old one until you
choose **Update now**; it never reloads by itself. Closing every tab and
installed window of the app also lets the new version take over; reloading the
page alone does not.

A new version is accepted only if every file downloads exactly as it was built.
If the web server hands out an old copy of one, as can happen for a short while
after a new release, the old version keeps running and the browser tries again
later.

## Privacy

The app has no server side and sends nothing anywhere. Your working copy and
**Recent downloads** are stored by your browser for the domain the app is served
from. Other pages on the same domain could read them, which matters if you host
your own copy next to other sites.

## Reporting results and problems

Reports are very welcome, especially from models other than the PSR-500, PSR-600, PRO-106,
PRO-197, PRO-651 and PRO-652. After a read or a write, **Report compatibility…** in that window opens
GitHub's compatibility report form in a new tab with what the app knows already
filled in: the version, your operating system and browser, the read window's
message log, and whether a write verified. Add your scanner's model and firmware,
check the rest, and post it (a GitHub account is needed). Nothing is sent until
you post it, and you can change or remove anything first.

For anything else, **Problems or questions** at the foot of every page opens the
project's issues on GitHub. Please give your scanner model, the **version** shown
at the foot of the page, your browser and operating system, and what the
dialog's message log said. Do not attach your memory image unless you are happy
for its contents to be public.
