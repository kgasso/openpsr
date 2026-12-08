# ARC500 `.gr5` files

How a `.gr5` file saved by ARC500 holds a PSR-500-family scanner's programming.
OpenPSR reads the objects (`gr5.ts` and `gr5.py`, vectors `gr5.json`) so that they
can be copied into an image; it does not take the settings and does not write
these files.

## How this was learned

Observed on 2026-12-07 with ARC500 2.07 build 2 (Basic), for the PRO-106 /
PRO-197 / PRO-651 / PRO-652 model group, by looking only at files it saved and at
its own screens. A made-up image in which each object differed from a plain one in
a single setting was written to a scanner, read into ARC500 and saved; a few
settings were then changed in ARC500 and saved again. No program was disassembled
or decompiled.

Everything below comes from that one version. Values that did not occur are not
known.

## Layout

Text, one record per line, CR LF line ends. The first line is a title naming the
format's owner. Then:

| Line | Meaning |
|---|---|
| `[MDL],500,1` | Model group |
| `[CNV],0,` | Starts the conventional channels, one `[OBJ-C]` line each |
| `[TSYS],0,` | Starts the trunking systems: `[OBJ-TS]`, each followed by its own lines |
| `[TGRP],0,` | Starts the talkgroups, `[OBJ-TG]` |
| `[LIMIT],0,` | Starts the limit searches, `[OBJ-LIM]` |
| `[SRVC],0,` | Starts the service searches, `[OBJ-SV]` |
| `[SWP],0,` | Starts the sweepers, `[OBJ-SW]` |
| `[BIN1]` ... `[BIN14]` | [Settings bytes](#settings-bytes) |

Object lines are comma separated, with text fields in double quotes. An on/off
field is `On`, or empty or `Off`. Scan lists and group selections are numbers each
led by a dash (`-1-3-20`), empty for none. A comma in a name is saved as `;` and a
double quote as `_`.

## Columns

Column 0 is the line's tag and column 1 a running number within its kind.

### Channels, `[OBJ-C]`

| Column | Field | Values |
|---|---|---|
| 2 | Frequency, MHz, five decimals | A 625 Hz step is cut short (`151.00062`) |
| 3 | Name | |
| 4 | Scan lists | |
| 5 | Squelch mode | `None`, `CTCSS`, `DCS`, `P25`, `Search` |
| 6 | Squelch code | Tone (`127.3`), DCS code (`006`), NAC in hex (`293`), `Search`, or empty |
| 7 | Lockout | |
| 8 | Priority | |
| 9 | LED mode | `Solid`, `Flash` |
| 10 | LED color preset | `0` to `7` |
| 11 | LED latch | |
| 12 | Backlight | empty, `On`, `Flash` |
| 13 | Alarm | `None`, `Chirp`, `Hi-Lo`, `Alert`, `Ring`, `2-Chirp`, `Fast Hi-Lo`, `DTMF#` |
| 14 | Favorite | |
| 15 | Skywarn | |
| 16 | Mode | `AM`, `FM`, `NFM`, `AUTO` |
| 17 | Attenuator | |
| 18 | Delay | |
| 19 | Delay time, tenths of a second | |
| 20 | Digital AGC | |
| 21 | SuperTrack | |
| 22 | Audio boost | |
| 23 | Hit count | |
| 24 | Object number in the scanner | |

### Talkgroups, `[OBJ-TG]`

| Column | Field | Values |
|---|---|---|
| 2 | ID | Decimal; EDACS `AA-FFS`; LTR `A-HH-UUU`; `*` for a wildcard |
| 3, 4 | Name, scan lists | |
| 5 | System name | |
| 6 | Type | `Group`, `Private` |
| 7 to 15 | Lockout, priority, LED mode, LED color, LED latch, backlight, alarm, favorite, Skywarn | As for channels |
| 16, 17 | Delay, delay time | |
| 18 | Audio boost | |
| 19, 20 | Hit count, object number | |
| 23 | System number: column 1 of its `[OBJ-TS]` line | |

### Trunking systems, `[OBJ-TS]`

| Column | Field | Values |
|---|---|---|
| 2 | Type | `MOT 800/900`, `MOT VHF/UHF`, `P25 MANUAL`, `P25 AUTO`, `EDACS STANDARD`, `EDACS NARROW`, `LTR` |
| 3 | Name | |
| 4 | | The words `double click` (a button on screen) |
| 5 to 8 | Lockout, attenuator, narrow FM, audio boost | |
| 9 | Control channel dwell | |
| 10, 11 | Digital AGC, SuperTrack | |
| 12 | Multi-site | `Off`, `Roam`, `Stationary` |
| 13, 14 | Roam thresholds, high and low | EDACS and LTR systems show `1`, `1` where the scanner holds 0 |
| 15 | Trunking table | `Default`, `Splinter`, `Custom` |
| 16 | | `double click` or empty |
| 17 | Fleet map | `Type 2`, `E1P1` to `E1P16`, `Custom` |
| 18 | EDACS invert | |
| 19 | LTR auto move | |
| 20 | Object number of the system's first object | |
| 22 | Check all control channels | `Yes`, `No` |

The lines after each system, in this order:

- `[TFREQ],lcn,MHz` for each LCN that has a frequency;
- `[BPLAN],row,first channel,last channel,offset,base MHz,step kHz` for custom
  table rows, an empty field meaning zero (some systems get 16 rows of zeros);
- `[CPLAN]` with eight fields, the custom fleet map's block sizes (`0` to `14`),
  empty unless the fleet map is `Custom`.

### Searches and sweepers

`[OBJ-LIM]` has the start and stop frequencies in columns 2 and 3. `[OBJ-SV]` has
the service (`Public Safety`, `Aircraft`, `Amateur`, `CB`, `Marine`,
`FRS/GMRS/MURS`, `Railroad`) in column 2 and its groups, numbered from 0, in
column 3. `[OBJ-SW]` has the type (`All Bands`, `Public Safety`) in column 2 and
its sub bands, from 0, in column 3.

Then, for limit and service searches: name (4), scan lists (5), lockout (6), LED
mode (7), LED color (8), LED latch (9), backlight (10), alarm (11), favorite (12),
search mode `AM`, `FM`, `AUTO` (13), attenuator (14), delay (15), delay time (16),
ZeroMatic (17), direction `Up` or `Down` (18), hit count (19), object number (20).

Sweepers are the same up to favorite (12), then: attenuator (13), delay (14),
delay time (15), ZeroMatic (16), special (17), direction (18), hit count (19),
object number (20).

## Settings bytes

`[BIN1]` to `[BIN14]` hold memory `0x0000` to `0x06FF`, 128 bytes a line, written
as `[BIN1]-1-5-63-...` in decimal. That is the whole General and Weather/Advanced
area with the lockout list ([memory map](memory-map.md)); `0x06FD` to `0x06FF`
are `FF`. The checksum is right for the bytes in the file.

## What a file may not carry

**ARC500 Basic changes settings when it saves.** Straight after reading the
scanner, the saved bytes differed from the scanner's memory in:

- welcome text line 4, which became `DEMO ARC500BUTEL`;
- the signal bar thresholds (`0x004D` to `0x0056`);
- byte `0x0005`, and one bit of byte `0x06D5`;
- the checksum, to match.

**Reading the scanner and saving lost these**, so a file cannot be assumed to
match the scanner it came from:

- some frequencies were rounded down: 851.00625 MHz was saved as 851.00000, and
  30.005 MHz as 30.00000;
- a talkgroup or search with delay off was saved with delay on, and a talkgroup
  delay of 25.0 s as 20.0 s;
- a Public Safety sweeper's turned-off bands were not saved (a choice made in
  ARC500 itself is);
- searches and sweepers have no columns for priority or Skywarn;
- CB, Marine, FRS/GMRS/MURS and Railroad service searches have no group
  selection, in the file or on screen.

An object's unmapped bytes cannot be carried either, since objects are stored as
text.
