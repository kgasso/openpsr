# Serial protocol (GRE PSR-500 family; proven on a PRO-652)

Source: GRE's published RCIP spec (PSR-500 manual, Appendix A/B) plus captures
of the serial wire traffic. Clean-room only; see CONTRIBUTING.md.

## Link

- **115200 baud, 8N1, no flow control, DTR and RTS asserted.**
  (PSREdit500 briefly sets 57600, then 115200. 115200 is what matters.)
- PC/IF jack: 3.5 mm stereo, 3.3 V TTL. Scanner **tip = scanner TX**, **ring =
  scanner RX**, sleeve = GND. With an FTDI dongle (tip = TX, ring = RX) a
  **crossover** is needed: dongle TX to scanner ring, dongle RX to scanner tip,
  GND to GND. No local echo on this cable.
- Download and upload happen with the scanner in its **normal** scan/hold
  state. Do **not** use the scanner's Clone menu (radio-to-radio mode with
  swapped pins; it never talks to a PC).

## RCIP frames

`STX(0x02) <code> <data...> ETX(0x03) <sum>`, where
`sum = (code + data + ETX) & 0xFF` (STX excluded).

| Command | Frame | Reply |
|---|---|---|
| Get Status | `02 41 03 44` | `02 41 <16 bytes> 03 sum` |
| Get LCD | `02 4C 03 4F` | `02 4C <64 LCD + 2 icon bytes> 03 sum` |
| Send Key | `02 4B <key> 03 sum` | none |
| Tune | `02 54 <freq, 4 bytes> <rx mode> 03 sum` | none |

The scanner answers these at any time; there is no mode to switch on first.

## Remote control

The commands, the status and icon bit meanings and the key codes are from GRE's
published spec (Appendix A). "Seen" below means observed on a PRO-652 by
recording replies while its keys were used, or by sending key presses to it
(2026-12-04). Code: `remote.ts` and `remote.py`.

### Status reply (16 bytes)

| Bytes | Meaning |
|---|---|
| mode | Seen: 0 Tune, 1 Scan (also while stopped on a signal, and in Skywarn), 2 Manual, 3 Program and its menus, 4 Search, 5 Weather |
| sq | bit 0 RF squelch, bit 1 unmuted, bit 2 digital voice (IMBE) detected, bit 3 HD2 (P25 control channel, or a CTCSS/DCS turn-off code), bit 4 CTCSS/DCS/NAC detected, bit 5 desktop model, bit 6 backlight dim (desktop). All but bit 3 seen |
| battL, battH | battery reading, little-endian; battH bit 7 set on external power. Units unknown |
| rssiL, rssiH | signal strength, units unknown. Seen about 145-195 with nothing received, typically 370 on a signal |
| zmL, zmH | ZeroMatic reading, units unknown |
| ledR, ledG, ledB | the color the LED is showing, all zero while it is dark; blue is on a shorter scale (see "LED") |
| freq | 4 bytes little-endian, in Hz (validated) |
| rxMode | meaning unknown (seen 1, and 0 throughout one recording in Program mode) |

### LED

The reply carries the color itself, so a program need not know which channel is
active or read the memory. Red and green arrive as the channel's LED color preset
stores them (0-255). Blue arrives as the stored value divided by 16 with the
remainder dropped (0-15); `ledColor` / `led_color` multiplies it by 17, which keeps
dark and full exact and is at most 15 off in between.

Seen on a PRO-652 while channels were received (2026-12-04), the last two with
presets changed for the purpose:

| Preset (R, G, B) | Reply |
|---|---|
| 0, 0, 255 | 0, 0, 15 |
| 255, 0, 255 | 255, 0, 15 |
| 255, 255, 255 | 255, 255, 15 |
| 40, 220, 200 | 40, 220, 12 |
| 200, 100, 60 | 200, 100, 3 |

The owner found that the changed colors looked fairly accurate on the LED itself.
A channel set to flash shows in the replies: with LED blink times 5 and 50 it was
lit for about 40-90 ms (one or two polls at about 25 a second) and dark for about
470-520 ms. A single slow reply (about 190 ms seen once) could hide a flash. The
color sometimes stayed on a little after a reception.

**Not seen:** the other presets (red, yellow, green, aqua), a blue below 16 (it
should arrive as 0), LED latch, alarm or weather alert colors, and any handheld.

### Screen reply (66 bytes)

The first 64 bytes are the screen's 4 rows of 16 characters (validated). Most are
ASCII. Seen besides:

| Byte | On the screen |
|---|---|
| `F6` | arrow pointing right (around "Scanning", and before titles such as "Paused") |
| `F7` | arrow pointing left |
| `CD` | small square: in the scanning screen's two rows of scan lists 1-20, a list that is not enabled |

The bottom row holds the labels of F1, F2 and F3.

The two icon bytes (all seen except T):

| Byte | Bits |
|---|---|
| first | 0-2 signal bars (0-5), 3 S, 4 battery on, 5 battery blinking |
| second | 0 F, 1 G, 2 A, 3 T, 4 up arrow, 5 down arrow, 6 backlight on |

On the glass they read F, T, G, A, S, signal bars, battery, up, down.

### The cursor

**Neither reply marks it:** the character under it arrives as it is. The scanner
draws a line under that character, which also blinks solid. Where it is, from
photos of a PRO-652 and replies recorded from it (2026-12-04 and 2026-12-05):

| Screen | Where the cursor is |
|---|---|
| Tune, while a frequency is typed | second line, last column, on the last character typed |
| A list of settings in Program mode (`Save  Exit  Dflt` at the bottom) | second line, at the colon. The list moves under it |
| The same, on `Contrast:1234567` | on the digit of the level chosen (photographed at 4 and 6); the text does not change |
| The text editor (`Edit:` at the top, `Done  Undo  Qtxt` at the bottom) | third line. Photographed in the first column of each of the four lines of the welcome text |

That the settings lists move under a fixed cursor rests on the photos and on 1,709
recorded replies from them: all had a colon on the second line, a title such as
`<Radio Settings>` appeared on the first line only at the top of its list,
`-- menu end --` on the third only at the bottom, and each recorded scroll moved
by one line. The up and down arrows say whether it can move that way (down only at
the top, up only at the end), and in the welcome text editor which of its lines is
shown.

**Moving along a line changes nothing in the replies** (recorded 2026-12-05 while
the owner used the scanner's keys): about 50 s on `Contrast` with Left and Right
pressed, and the first two lines of the welcome text in the editor, again with
Left and Right, gave only the alternating `Owner:` line and the usual jitter in
the battery, signal and ZeroMatic readings. The owner saw that moving down from
the third column of the editor lands in the third column. The cursor does not go
round at either end, of the contrast digits or of a line in the editor: Left in
the first place and Right in the last leave it there, and in the editor the
scanner gives an error beep. The owner reported (2026-12-06) that the web app's
cursor holds at both ends of the range, as the scanner's does.

**Not tried:** typing in the editor, other kinds of screen, and any handheld.

The web app places the cursor from these rules, and estimates its column on the
contrast digits and in the editor by following the Left and Right it sends
(`screenCursor.ts`). It assumes that the editor opens in its first column, as in
the photos, and that Up keeps the column as Down does.

### Send Key

| Keys (desktop front panel) | Codes |
|---|---|
| 0 1 2 3 4 5 6 7 8 9 | 30 33 27 21 34 28 22 35 29 23 |
| Up, Down, Left, Right, SEL | 7, 9, 14, 2, 8 |
| F1, F2, F3 | 31, 25, 19 |
| SCAN, MAN, SRCH, PROG, TUNE, WX | 15, 3, 10, 12, 16, 17 |
| FUNC, PRI, FAV, ATT, L/OUT | 1, 11, 4, 26, 5 |
| ENT, decimal point, PAUSE, CLR, DIM | 18, 24, 6, 36, 32 |

The published table calls PROG, PAUSE, CLR and DIM "PGM", "PSE", "CL" and Light
(the handheld's key). The 34 codes match the 34 keys on a PRO-652's front panel.
The PSR-500 manual also gives `0xA0` (32 with bit 7) as holding the Light key.

Seen: FUNC, DIM, MAN, SCAN and WX do what the keys do, and nothing is sent back.
The effect showed in the replies within about 60 ms (FUNC, MAN, WX), 120 ms (DIM)
and 170 ms (SCAN). FUNC lights the F icon and a second FUNC clears it. FUNC then
WX (the function printed above WX) opened Skywarn and cleared F by itself, and
SCAN went back to scanning. DIM goes bright, dim, off; the dim flag and the
backlight icon bit followed each step. These keys were sent first by a test script
and again through `openpsr key` and the Python library, which also sent only WX
for FUNC+WX when F was already lit. The owner reported (2026-12-05) that in the
web app a first press of the Skywarn label lit F and did nothing more, and a
second press, with F already lit, started Skywarn, while the Signal Stalker label
worked at once. The libraries sent WX as soon as the screen showed F, so they now
wait 200 ms (the shortest gap between two keys) after F shows. The owner reported
(2026-12-06) that the Skywarn label then started Skywarn on the first press, in
the web app on the same scanner (the Python library has not been tried again).
The owner later reported that the web app's
Remote tab, which uses the TypeScript library, works well on the same model, and
(2026-12-06) that every other key, every printed function (FUNC then the key,
including the handheld layout's key lock) and the handheld layout work there (the
handheld layout on a PRO-651).
Holding a key is not sent by the app and does not work from it (the manual's
`0xA0` for holding Light was not tried). **Not tried:** a held key sent as in the
manual, and keys closer together than 200 ms.

Keys act as the scanner's own, so some change its programming.

### Tune

The Tune command is not implemented and not tried: the pages read do not list the
values of the rx mode byte. (The TUNE key, in Send Key above, works.)

### Timing and other traffic

Seen: a status reply typically in 14 ms (once 174 ms) and a screen reply in 23 ms,
about 26 pairs a second back to back, no bad frames in some 10,000 pairs. The
two are separate requests, so during fast changes they can be a step apart.

With CCDump switched on (Appendix B of the manual) the scanner also sends control
channel data unasked. Replies are found by their frame, which should skip it;
this has not been tried.

## Memory download (radio to PC)

```
PC  -> 02 43 00 03 46      'C' frame, data 00
       wait ~110 ms
PC  -> 02 50 01 03 54      'P' frame, data 01 (radio sends)
       wait ~110 ms
PC  -> 45                  raw 'E'
RAD -> 511 blocks back to back (~7.6 s). No acks.
```

The scanner sends nothing in reply to the C and P frames.

## Memory upload (PC to radio)

```
PC  -> 02 43 00 03 46      'C' frame, data 00
       wait ~110 ms
PC  -> 02 50 03 03 56      'P' frame, data 03 (radio receives)
RAD -> 45                  'E' = ready (abort if not seen within ~2 s)
PC  -> 511 blocks, one every ~47 ms (tools use 50 ms). No acks, no trailer.
```

The pacing is required (presumably flash write time). After the upload the
scanner answers Get Status again within a few seconds.

## Block format (both directions)

```
55 55 | 128 data bytes | check (2 bytes, big-endian)
check = (0xFFFF - sum(128 data bytes)) & 0xFFFF
```

511 blocks x 128 = **65,408-byte image** (0x0000-0xFF7F). 511 is the normal
count, not a truncated transfer.

## Verified

- Our download is byte-identical to PSREdit500's download.
- Our upload blocks are byte-identical to what PSREdit500 sends.
- Full hardware round trip: backup, upload original image, read-back verify OK; PSREdit500 independently confirmed the restored channel.
- Round trip with the Python CLI after the editor work (PRO-652, FTDI cable): two downloads were byte-identical; an image with one scan list renamed (13 bytes changed, checksum refreshed by the codec) wrote and read back identical; writing the original back and downloading again was byte-identical to the first download. Note: a download started within a second or two of the previous one found no data; waiting about 8 seconds fixed it (the scanner needs a moment after a transfer).
- Web Serial round trip (Chrome, same PRO-652): read from radio, rename scan list 20, Write to radio (backup kept, confirm, write, read-back verified), then write the original back; a CLI download afterward was byte-identical to the original image.
- Background tab (PRO-652, Chrome, Web Serial, 2026-12-02, reported by the owner): a read and a write both ran at the normal pace with the tab backgrounded and with the whole browser backgrounded, using the Web Worker timer and Web Lock in `web/src/shell/lib/transfer.ts`.
- Larger write (PRO-652, CLI): an image differing in 326 bytes from the original (conventional, trunking Motorola and EDACS with talkgroups, limit and service search, sweeper, lockout list, Quick Text) wrote and read back identical; writing the original back and downloading again was byte-identical to the first download.
- Objects created by OpenPSR (PRO-652, reported by the owner, 2026-12-04): the radio works correctly with them.
- Command line editing commands (PRO-652, 2026-12-04): an image differing in 467 bytes from the original, built with `add`, `preset`, `tg-import`, `tg-copy`, `tg-renumber`, `tg-move`, `duplicates`, `duplicate`, `delete`, channel CSV and `apply` (channels, an EDACS and a Motorola system, talkgroups, searches, a sweeper, a lockout, Quick Text), wrote and read back identical; the original was then restored byte-identically. The owner later reported that the radio behaves correctly with objects made by these commands, and that a channel CSV import written from the web app works.

## PSREdit500 `.bin` files

A file saved by PSREdit500 (File, Save) is the **raw block stream**: 511 x 132
bytes = **67,452 bytes**, each block `55 55 | 128 data | check`, exactly as it
came off the wire. Stripping the framing gives the 65,408-byte image, which is
byte-identical to what this project downloads (checked on a PRO-652). So
editor files and our images convert losslessly in both directions, and the
editor can be used to produce single-change files without the scanner.

## USB capture note

FTDI bulk-IN transfers carry 2 modem-status bytes (`01 60`) at the start of
**every 64-byte USB packet**. Strip them (see `tools/stream.py`) before
analyzing captures. OUT transfers have no such header. This only matters for
capture analysis; serial APIs (including Web Serial) never show those bytes.
