# Memory map (65,408-byte image, GRE PSR-500 family; mapped with a PRO-652)

Derived from diffing images after single known changes in the scanner interface
and other programming tools.
Unmapped bytes must be preserved exactly (see CONTRIBUTING.md).

**About the file names below.** Paths starting `research/` name the saved images
and captures a finding came from. Those working files, like the "radio downloads"
and "real image" mentioned in places, contain the author's own programming and are
not published; what was learned from them is written out here, and the shared test
vectors in `spec/vectors/` check it with made-up data. Paths starting `core/`
or `web/` point to the code that applies a rule.

## Models

The vendor editor lists five model choices, each a handheld and a desktop
scanner. A factory-default file was saved for each (2026-12-02,
`research/images/models/1` to `5`) and the five were compared byte by byte.

| Editor's choice | Handheld / desktop | Welcome line 4 | Signal bars 1-5 | Canadian band plan (`0x0007` bit `0x40`) |
|---|---|---|---|---|
| GRE PSR-500 / PSR-600 | PSR-500 / PSR-600 | `GRECOM` | 370, 450, 520, 610, 680 | off |
| RadioShack PRO-106 / PRO-197 | PRO-106 / PRO-197 | `RADIOSHACK` | 370, 450, 520, 610, 680 | off |
| GRE PSR-500C / PSR-600C | PSR-500C / PSR-600C | `GRECOM` | 370, 450, 520, 610, 680 | **on** |
| Whistler WS1040 / WS1065 | WS1040 / WS1065 | `Whistler Group` | 190, 230, 260, 290, 320 | off |
| RadioShack PRO-651 / PRO-652 | PRO-651 / PRO-652 | `RADIOSHACK` | 190, 230, 260, 290, 320 | off |

- All five files are the same size, with the same block format and the same
  first four bytes (`01 05 2F 00`). They differ only in welcome line 4, the
  signal bar values, the Canadian band plan bit and the checksum.
- **An image does not say which model it is for.** The signature cannot tell
  models apart, and every difference above is a user setting.
- The editor's screens are shared. Its signal bar section has one default button
  for "PSR-500/600 PRO-106/197" and one for "WS1040/1065 PRO-651/652". Compared
  on new files for the PSR-500/600, PSR-500C/600C and PRO-651/652 choices:
  channel modes and trunking system types (PSR-500/600 and PRO-651/652), and the
  service search types, their frequency groups and the all-band sweeper groups
  (PSR-500C/600C against the tables OpenPSR already has; of the long channel
  lists only the first screenful was looked at). No difference was seen.
- Handheld against desktop is not a model choice: both sets of settings are in
  every image (see "Model tabs").
- Downloads from the validated PRO-652 hold the 190 to 320 signal bar set.

This is evidence about the editor and its files. Only the PRO-652 has been
tried on hardware, so whether the other scanners use the same transfer protocol
and behave the same with these bytes is not verified.

## Header / general area (General Configuration)

Confidence: **confirmed** = proven by a single-change diff (one setting changed
in PSREdit500, file saved, diffed); **structural** = layout read from an image
and matched against the screen's values; **unknown** = not identified.

All offsets below are into the 65,408-byte image. Bit masks are for the byte at
that offset; a set bit means the checkbox is checked unless noted.

### Checksum (confirmed, applies to every edit in this area)

Bytes `0x06FB..0x06FC` are a **16-bit little-endian checksum**:
`checksum = (5 - sum(image[0x0000..0x06FA])) mod 65536`, i.e. the byte sum of
`0x0000..0x06FA` plus the checksum is always `5` (mod 65536). Holds on all 82
images checked (every research image and every experiment file). This is what
used to look like "`++F `/`++G `"; it is not a tag and not a counter. Any tool
that changes a byte in `0x0000..0x06FA` **must recompute it**, or the scanner
(or the vendor editor) may reject or reset the configuration (not tried; OpenPSR refuses
to write an image whose checksum is wrong). Object records
(0x1800 and up) are outside it.

### Settings

| Offset | Setting | Encoding | Confidence |
|---|---|---|---|
| 0x0000-0x0001 | `01 05`, format signature | never changed; the only header bytes safe to use for recognizing an image (byte 2 and others are settings) | structural |
| 0x0002 | Global flags | `0x02` Digital AGC, `0x04` Key Repeat, `0x20` SuperTrack. The other bits have no control; see "Bytes with no control" below (editor default `0x2F`; local radio downloads `0x3F` except one, see "Bytes with no control") | confirmed (named bits) |
| 0x0006 | Backlight mode | 0 Normal, 1 Key Press, 2 Ignore, 3 Always On, 4 Stealth | confirmed |
| 0x0007 | Backlight area / level / Dim LED / three options | bits 0-1 area (0 Both, 1 LCD Only, 2 Keypad Only); bits 2-3 level (0 Bright, 1 Dim, 2 Off); `0x10` Dim LED = Dim (clear = Bright); `0x20` Enable Radio ID Display; `0x40` Use Canadian Band Plan (also checked from the radio's own menu, PRO-652, 2026-12-03); `0x80` Use RadioID Alert Values | confirmed |
| 0x0008 | Backlight timeout | seconds (default 5) | confirmed |
| 0x0009 | Display contrast | 1-31 (default 16) | confirmed |
| 0x000A | Welcome text | 4 lines x 16 chars, space padded. Left/Center/Right justification is **not stored**: the editor re-pads the text, so the bytes are the padded text (centering puts the odd spare space on the right: "Object Oriented", 15 characters, has no leading space). The web app pads on write and guesses the alignment back from the padding (`web/src/radios/psr500/lib/welcome.ts`) | confirmed |
| 0x004B | Sound alerts | 0 Both, 1 Audio, 2 Visual, 3 Off | confirmed |
| 0x004C | Sound mode / key beeps | `0x01` Stealth (clear = On); `0x04` Key Beeps | confirmed |
| 0x004D-0x0056 | Signal bar strength values 1-5 (Weather/Advanced tab) | 5 x LE16 at 0x4D, 0x4F, 0x51, 0x53, 0x55; defaults depend on the model (see "Models"); the editor says valid range 0-750 | confirmed (all five moved in a diff) |
| 0x0057 | Battery type | 0 NiMH, 1 Alkaline (default), 2 NiCad | confirmed |
| 0x0058-0x006F | Battery voltage thresholds | 12 x LE16 counts, three groups of four in the order NiMH, Alkaline, NiCad; within a group: Icon Off, Icon On, Blink Off, Blink On. Voltage = counts x ~0.008904 V (511 = 4.55 V). Defaults: NiMH 511/502/497/484, Alkaline 471/462/444/430, NiCad 502/493/480/466. The screen shows them read-only | structural (values match the on-screen table) |
| 0x0070 | Quick Text 1..0 | 10 x (16 chars + `00`), stride 17 | structural |
| 0x011A | LED color presets 0-7 | 8 x (R, G, B), stride 3; default black, red, yellow, green, aqua, blue, magenta, white at 00/FF | confirmed (two changed presets showed on the scanner's LED) |
| 0x0132 | Scan lists 1-20 | 20 x (16-char name, `00`, enable byte), stride 18; enable byte `01` = checked in EN | confirmed (enable byte of list 2 at 0x0155 from an editor save; lists 2, 5 and 7 by switching them on a PRO-652's keys, 2026-12-21: only their enable bytes and the checksum changed, and the change survived a power cycle) |
| 0x029A | Default scan list | 0 = none, 1-20, 21 Favorites, 22 Skywarn | confirmed |
| 0x029B-0x0588 | Search/Sweeper lockout frequencies | a packed, ascending list of 3-byte LE entries in 625 Hz units (150.000 MHz = `80 A9 03`); unused space is zero and a zero entry ends the list. The editor sorts on add and compacts on delete. 750 bytes = 250 entries (capacity validated on a PRO-652). **Inside the checksummed area, so the checksum must be refreshed** | confirmed (add 4, delete 1) |
| 0x0589-0x0598 | ZeroMatic ranges | 8 x LE16. 5K ranges: In Low 0x589, In High 0x58B, Out Low 0x58D, Out High 0x58F. Other ranges: In Low 0x591, In High 0x593, Out Low 0x595, Out High 0x597. Each box takes 0-1023 (1023 stored `FF 03`; 1024 is refused and the box falls back to its default; `research/loose/34_zm`). PSREdit500's default file and its Reload Defaults button give 252, 552, 210, 594 and 210, 594, 174, 633; downloads from the validated PRO-652 hold the values 252, 527, 210, 594 and 210, 558, 174, 633 | confirmed |
| 0x0599 | ZeroMatic check delay, ms | default 5; **one byte**: the editor accepts 255 and refuses 256 (the box falls back to 5), the one byte-sized box it range-checks | confirmed |
| 0x059A-0x059D | not controlled by any screen item | `00 20 00 30` in every image; kept by the editor on save and restored by Reset All Global Settings, so a real setting (if two LE16 words, 0x2000 and 0x3000); meaning unknown | unknown |
| 0x059E | WX channel attenuation | bit mask, bit0 = channel 1 (162.400) ... bit6 = channel 7 (162.550). Set 1, 3, 7 gave `0x45` | confirmed |
| 0x059F | Weather priority channel | 0 = Disabled, 1-7 = WX channel 1-7 (3 gave `03`) | confirmed |
| 0x05A0 | Weather priority check interval | 0.1 s units (the screen shows seconds: `3C` = 6, `5A` = 9) | confirmed |
| 0x05A1-0x05A2 | Alarm length, seconds | LE16 (256 stored `00 01`); default 0 | confirmed |
| 0x05A3 | 1050 Hz tone detect timeout, 0.01 s | default 5 | confirmed |
| 0x05A4 | 1050 Hz tone detect threshold, 0.01 s | default 20 | confirmed |
| 0x05A5 | SAME entries 1-10 | stride 29: +0x00 name, 16 bytes; +0x10 `00`; +0x11 location code, 6 chars (`******` = all); +0x17 `00`; +0x18 event code, 3 chars (`***` = All Messages, otherwise the NWS code such as `FFW`); +0x1B `00`; +0x1C flag byte: `0x01` Locked Out, bits 1-3 (`0x0E`) Alert Type (0 None, 1 Default, 2 Siren 1, 3 Siren 2, 4 Siren 3, 5 Siren 4; the dropdown has no more), `0x10` Event Enabled (defaults `0x12` for entry 1, `0x02` for entries 2-10). The editor writes a shorter name, a `00`, then leaves the old padding bytes in place, so decode a name up to the first `00` | confirmed (entry 1 edited; entry 2 set to Siren 4 gave flag `0x0A` and event `RWT`, entry 3 set to Siren 3 gave `0x08` and `BZW`, `research/images/ranges/04_same.bin`). The event dropdown has 54 entries, in this order: `***` All Messages; BZW CFA CFW DSW FFA FFW FFS FLA FLW FLS HWA HWW HUA HUW HLS SVA SVR SVS SMW SPS TOA TOR TRA TRW TSA TSW WSA WSW; EAN EAT NIC; AVA AVW CAE CDW CEM EQW EVI FRW HMW LEW LAE TOE NUW RHW SPW VOW; ADR NPT NMN DMO RMT RWT (labels are the NWS names, `web/src/radios/psr500/lib/sameCodes.ts`). Only RWT and BZW were saved and read back; the other codes are the labels' own |
| 0x06C7 | Squelch timeout, same band | default 10 | confirmed |
| 0x06C8 | Squelch timeout, different band | default 15 | confirmed |
| 0x06C9-0x06CA | Max search tunes per scan cycle | LE16; default 20 | confirmed |
| 0x06CB | RF fade time | default 10 | confirmed |
| 0x06CC | Squelch delay in scan mode | default 5 | confirmed |
| 0x06CD | Squelch delay #2 in search mode | default 5 | confirmed |
| 0x06CE | Squelch delay #1 in search mode | default 10 | confirmed |
| 0x06CF | Unmute delay, AM | default 150 | confirmed |
| 0x06D0 | Unmute delay, FM | default 50 | confirmed |
| 0x06D1 | Max lockouts per range in SPCL | default 5 | confirmed |
| 0x06D4 | Resume delay time | default 20 | confirmed |
| 0x06D5 | Other options (flags) | `0x02` Enable Hit Counts, **inverted** (bit clear = enabled); `0x04` Enable CC Dump; `0x20` Show Trunking Channel; `0x40` Enable DSP Dump; `0x80` Enable FlexStep. Bit `0x01` has no control: set in the editor's default and every download, kept on save, set by Reset All Global Settings (meaning unknown) | confirmed (named bits) |
| 0x06D6 | Tune mode text, "Alternate Line 3 text" | dropdown Off `00`, RSSI `01`, ZeroMatic `02`, DSP `03` (`research/loose/31`, `32`); Reload Defaults leaves it alone | confirmed |
| 0x06D7 | LCD blink On | 1-250 (default 50) | confirmed |
| 0x06D8 | LCD blink Off | 1-250 (default 150) | confirmed |
| 0x06D9 | LED blink On | 1-250 (default 5), in hundredths of a second | confirmed |
| 0x06DA | LED blink Off | 1-250 (default 50), in hundredths of a second | confirmed |
| 0x06DB | HD5 fade delay | LE16, default 2000 | confirmed |
| 0x06DD | HD2 mute time | LE16, default 500 | confirmed |
| 0x06DF-0x06E0 | HD2 qualify time, analog | LE16; default 75 | confirmed |
| 0x06E1 | HD5 search delay | LE16, default 500 | confirmed |
| 0x06E3-0x06E4 | HD5 query interval | LE16; default 100 | confirmed |
| 0x06E5 | Digital detect time | default 60 | confirmed |
| 0x06E6-0x06E7 | Motorola sub-audible delay time | LE16; default 150 | confirmed |
| 0x06E8 | Motorola end tone threshold | default 80 | confirmed |
| 0x06E9 | EDACS end tone threshold | default 10 | confirmed |
| 0x06EA | EDACS GCG unmute delay | default 18 | confirmed |
| 0x06EB | EDACS end tone holdoff | default 35 | confirmed |
| 0x06EC | P25 CC HD2 timeout | default 30 | confirmed |
| 0x06ED | P25 VC SQ timeout | default 50 | confirmed |
| 0x06EE | P25 VC VF timeout | default 100 | confirmed |
| 0x06EF | Battery charge time | hours; 0 = no charge, 99 = default | confirmed |
| 0x06F0 | Priority and other options (flags) | `0x01` Priority on when Scanning; `0x02` Priority Interrupts Talkgroup; `0x04` Ignore Tone Settings; `0x10` Temp L/O Requires Func; `0x20` Dupe Check Checks Tone; `0x40` Show CC Information; `0x80` Wildcard Ignores stored Talkgroups; `0x08` LED Shows RSSI (Weather/Advanced tab) | confirmed |
| 0x06F1 | Priority channels per check | 0 = all | confirmed |
| 0x06F2 | Priority check interval | 0.1 s units (default 20) | confirmed |
| 0x06F3-0x06F4 | HD2 qualify time, digital | LE16; default 100 | confirmed |
| 0x06F5 | Noise threshold | default 20 | confirmed |
| 0x06F6 | Low battery alert | seconds (default 30; 0 = off) | confirmed |
| 0x06F7-0x06F8 | Alarm listen, seconds | LE16; default 90 | confirmed |
| 0x06F9 | Motorola end tone pattern | LE16, **entered as hex** (default `2B2B`; typing `1234` gave `34 12`) | confirmed |
| 0x06FB-0x06FC | **Checksum** | see above | confirmed |
| 0x06FD-0x097F | Unused fill | editor-made files fill it with `00`, scanner downloads with `FF`; not part of the checksum | structural |
| 0x0980 | **Object table** | one LE16 entry per object index: kind, head bit and next-object link, see "Object table and chains" (`FF 0F` = conventional object, `FF 1F` = talkgroup, `FF FF` = free) | confirmed |
| 0x1800 | **Object records** | 32 bytes each: object N at `0x1800 + 32*N` | confirmed |

Not found in the diffs: hit counts themselves are per object (see +0x18 below).
**Bytes with no control.** Probed by writing odd values into copies of the editor's default file (checksum
recomputed), then re-saving them unchanged and pressing "Reset All Global Settings" (`research/loose/05` to `09`),
and compared with 42 local radio downloads:

| Byte(s) | Opening and re-saving in PSREdit500 | Reset All Global Settings | Radio downloads |
|---|---|---|---|
| `0x0002` bit `0x01` | kept | set | set |
| `0x0002` bit `0x08` | **forced on** | set | set |
| `0x0002` bit `0x10` | kept | cleared | **set** except once (below); the editor's default file has it clear |
| `0x0002` bits `0x40`, `0x80` | **forced off** | clear | clear |
| `0x0003-0x0005`, `0x004A` | **written as zero** | zero | zero |
| `0x059A-0x059D` | kept | `00 20 00 30` | `00 20 00 30` |
| `0x06D5` bit `0x01` | kept | set | set |

The radio does change `0x0002` bit `0x10` (PRO-652, 2026-12-03): one download had it clear, after some settings
had changed since the download before (how was not recorded), and the next, after the owner switched the Canadian
band plan in the radio's menu, had it set again. Which action moves it is not known. Switching the band plan back,
as the only change, moved nothing but `0x0007` bit `0x40` and the checksum; bit `0x10` stayed set.

So `0x0002` bits `0x01` and `0x10`, `0x06D5` bit `0x01` and `0x059A-0x059D` are settings the editor carries but
cannot change; what they do could only be found on the scanner. The rest the editor treats as fixed. OpenPSR
preserves all of them as found. "Reset All Global Settings" (Weather/Advanced tab, no confirmation) also set the
signal bars to 370/450/520/610/680, not the 190/230/260/290/320 of the PRO-651/652 default file; that is the
set of the editor's configured default model, which is currently PSR-500/600 (see "Models").

Everything on the Weather/Advanced tab is mapped except what the tab doesn't
expose (`0x059A-0x059D`).

**Widths and ranges** were settled by typing into every numeric box of an empty default file and reading the
saves (`research/loose/00` to `04`): 255, then 256, then values past 65535. **The editor does not range-check
most boxes: it truncates silently to the stored width** (256 in a one-byte box stores `00`; 65537 in a two-byte box
stores `01 00`).
- 16-bit: alarm length, alarm listen, max search tunes, Motorola delay time, HD2 qualify times (analog,
  digital), HD2 mute time, HD5 fade delay, search delay and query interval (HD5 fade and search delay were not
  pushed past 65535).
- One byte: weather tone detect timeout (`0x05A3`) and threshold (`0x05A4`), both squelch timeouts, RF fade time,
  the three sweeper/search squelch delays, unmute delays AM and FM, max lockouts per range, resume delay, digital
  detect time, noise threshold, Motorola end tone threshold, the three EDACS and three P25 timers.
- Range-checked: signal bars 0-750 ("Signal Strength must be between 0 and 750"; the box reverts), ZeroMatic check
  delay 0-255 (reverts), and the ZeroMatic ranges 0-1023 (reverts to the default).
The WX channel frequencies shown on the tab are fixed, not stored.

Value ranges seen in the editor: contrast 1-31; sound mode On/Stealth; alerts
Both/Audio/Visual/Off; LED and LCD on/off times 1-250; backlight mode
Normal/Key Press/Ignore/Always On/Stealth; level Bright/Dim/Off; Dim LED
Dim/Bright; backlight area Both/LCD Only/Keypad Only; battery type
NiMH/Alkaline/NiCad.

Not tested: the exact editable ranges of check interval, channels per check,
low battery alert, charge time and timeout (only a few steps were tried); scan
list names; quick text edits.

The LED color presets and LED blink times were checked on a PRO-652 on
2026-12-04 by reading the status replies while channels were received: changed
presets set the color shown, and a flashing LED with blink times 5 and 50 was lit
about 50 ms in every 550 ms (see protocol.md, "LED").

### How this was mapped (reproducible)

1. Read the scanner's memory (`openpsr download`) and keep it as the baseline.
2. Change **exactly one setting**, read the memory again and compare it with the
   previous dump. Leaving earlier changes in place keeps each difference to a few
   bytes. The scanner also changes some bytes by itself (hit counts, for one), so
   repeat a change whose difference looks wrong.
3. Confirm the reading in PSREdit500: check that it shows the new value for those
   bytes.

The conventional channel record was mapped this way, with each change made in
PSREdit500, sent with Upload to Radio and read back from the scanner. Reading
again after a write with no change gave no differing bytes.

Much of the rest was compared between files saved from PSREdit500, with no radio
involved. For General Configuration, `File, New` (model PRO-651/PRO-652) gives a
factory-default configuration. Each setting was changed once and saved with File,
Save As, in cumulative order, and consecutive files were diffed: Digital AGC, Key
Repeat, SuperTrack, Key Beeps, the three priority checkboxes, the 12 Other
Options, contrast, channels per check, check interval, the four blink times,
default scan list, sound mode, alerts, backlight mode (4 steps), area (2),
timeout, battery type, low battery alert, charge time, level (2), Dim LED,
welcome justification (2), scan list 2 enable. Every single-setting save changed
only the bytes listed above plus the two checksum bytes.

**Model tabs.** PSREdit500's General Configuration has two settings tabs. All of
these bytes exist in every image, so it only decides what is shown. LED/LCD blink
times and the backlight mode are on both. "WS1040 / PSR-500 / PRO-651 / PRO-106"
(handheld) adds backlight Area and Timeout and the whole Battery group (type, low
battery alert, charge time, voltage thresholds). "WS1065 / PSR-600 / PRO-652 /
PRO-197" (desktop) adds backlight Level and Dim LED, and has no Battery group.
The web app shows both sets and labels which scanners use them.

The Weather/Advanced tab was mapped faster: starting from a saved baseline, every
numeric box was set to a distinct value (101-135, 518, 522, 2121, 301-608...),
saved once, and the diff matched each changed byte to a box by its value. The
checkboxes, dropdowns, spinner and a SAME entry were then done in two more
saves (`research/images/weather/00_base.bin` to `03_same1.bin`). The Save As files are
PSREdit500's own raw stream (see protocol.md), so no radio was involved.


## Conventional object record (32 bytes)

Fully mapped; +0x18 is the scanner-maintained hit count.

| Off | Size | Field |
|---|---|---|
| +0x00 | 1 | Object kind: `00` conventional, `01` trunking talkgroup, `02` trunking system head. Not a scan list byte (this was misread as the high byte of a list mask until the trunking work) |
| +0x01 | 1 | Scan lists 01-08, bit0 = list 01 |
| +0x02 | 1 | Scan lists 09-16, bit0 = list 09 (confirmed by diff: lists 09 and 16 gave `81`) |
| +0x03 | 1 | bit0-3 = lists 17-20, **bit4 = Favorites, bit5 = Skywarn**; bits 6-7 unknown |
| +0x04 | 16 | Alpha tag, ASCII, space-padded |
| +0x14 | 1 | `00` terminator |
| +0x15 | 1 | **Flags A**: 0x01 Priority, 0x02 Digital AGC, 0x04 Attenuator, bits3-4 Backlight (0 Off, 1 On, 2 Flash), 0x20 Lockout, 0x40 Delay enabled, 0x80 Audio Boost |
| +0x16 | 1 | **Alert**: bits0-2 Alarm type, 0x08 LED Latch, bits4-6 LED color 0-7, 0x80 LED Flash |
| +0x17 | 1 | Delay in 0.1 s units (0x0A = 1.0 s, 0xFA = 25.0 s). UI allows 0.5-25 s in 0.5 s steps |
| +0x18 | 2 | **Hit count**, little-endian, incremented by the scanner each time the object becomes active (when Enable Hit Counts is on). Zero in all older images; a later download showed 224, 400, 64 and 32 on objects 0-3 (`E0 00`, `90 01`, `40 00`, `20 00`). Strong evidence from one download; not yet checked against a known number of hits. PSREdit500 shows the count in its channel and talkgroup editors with a Clear button; an edit keeps it, **Duplicate starts the copy at 0**, and Copy to another system keeps it (known counts in `research/loose/30`, saved back as `33`). Clear zeroes these two bytes and nothing else (`35`); the limit search editor has the same button. OpenPSR has it in every object editor and for the checked rows of the Scanlist mapping tab |
| +0x1A | 3 | Frequency, little-endian, **units of 625 Hz** |
| +0x1D | 1 | **Mode/squelch**: bits0-1 Mode (0 AM, 1 FM, 2 NFM, 3 AUTO), bits4-6 Squelch type (0 None, 1 CTCSS, 2 DCS, 3 P25 NAC, 4 Search), 0x80 Super Track |
| +0x1E | 2 | Squelch value, little-endian: CTCSS = tone-list index (0 = Srch, 13 = 100.0, 24 = 146.2); DCS = code-list index (0 = Srch, 6 = 023); NAC = 12-bit NAC (0x293) |

Enumerations (UI dropdown order):

- Mode: AM, FM, NFM, AUTO (P25 channels are AUTO + NAC).
- Alarm: None(0), Chirp(1), HiLo(2), Alert(3), Ring(4), 2Chirp(5), HiLoF(6), DTMF(7). **All
  eight confirmed by diff** (saved objects with each type; `+0x16` = 0..7).
- LED color: 0 off, 1 red, 2 yellow, 3 green, 4 aqua, 5 blue, 6 magenta, 7 white
  (actual RGB comes from the global LED presets).
- CTCSS: Srch + 51 tones, 52 entries ending 254.1, read from the editor's dropdown. The owner
  has validated the whole list.
- DCS: Srch + 112 codes, 113 entries, read from the editor's dropdown in its own order. It is
  the usual 104 codes plus 006, 007, 015, 017, 021, 050, 141 and 214: 006 007 015 017 021 023 025
  026 031 032 036 043 047 050 051 053 054 065 071 072 073 074 114 115 116 122 125 131 132 134
  141 143 145 152 155 156 162 165 172 174 205 212 214 223 225 226 243 244 245 246 251 252 255
  261 263 265 266 271 274 306 311 315 325 331 332 343 346 351 356 364 365 371 411 412 413 423
  431 432 445 446 452 454 455 462 464 465 466 503 506 516 523 526 532 546 565 606 612 624 627
  631 632 654 662 664 703 712 723 731 732 734 743 754. The owner has validated the whole list.
  These scanners do not support inverted DCS codes.

## Object table and chains

The table at 0x980 has one little-endian 16-bit entry per object index N (at
`0x980 + 2N`, N up to at least 1851; the object itself is at `0x1800 + 32N`, so the
last object, 1851, ends exactly at the end of the image at 0xFF80).

| Bits | Meaning |
|---|---|
| 12-15 | kind: `0` conventional, `1` trunking talkgroup, `2` trunking system, `3` search (limit or service), `4` sweeper, `F` free |
| 11 (`0x0800`) | set on the first (head) object of a thing |
| 0-10 | index of the next object in the chain; `0x7FF` = end |

So a free slot is `FFFF`, a conventional object `0FFF`, a talkgroup `1FFF` (the
older note "`FF 0F` = in use" is this). A trunking system is a **chain** of
objects: the head entry (kind 2, head bit set) names the next object, which
names the next, and so on to `0x27FF` (kind 2, no head bit, end). The system
head can sit at the top of the pool while the rest is allocated elsewhere.

Allocation seen so far: a new Motorola/P25 system takes **10 objects from the top
of the pool** (first system: head = object 1851 at 0xFF60, chain down to 1842;
second: head 1841, chain down to 1832, each continuation entry pointing at
index-1). When the system type was changed to EDACS or LTR the editor freed the
spare objects and kept a **4-object** chain (head 1841, then objects 2, 3, 4 from
the bottom of the pool); changing back to Motorola gave a 10-object chain at
objects 1841, 2, 3, ..., 10. So the chain order and addresses are not
predictable: always follow the table. (The allocation rules are below.)

### Trunking talkgroup (one 32-byte object)

Same shape as a conventional record, with these differences (all confirmed by
diff):

| Off | Field |
|---|---|
| +0x00 | `01` (kind) |
| +0x01..+0x03 | scan lists, as above |
| +0x04 | Alpha tag, 16 chars; +0x14 `00` |
| +0x15 | Flags A as conventional: `0x01` Priority, bits 3-4 backlight (1 On = `0x08`, 2 Flash = `0x10`; Flash seen), `0x20` Lockout, `0x40` Delay enabled, `0x80` Audio Boost. **Bit `0x02` is the object type** here instead of Digital AGC: `0` Talkgroup, `1` (`0x02`) **Private**. The editor's Object Type dropdown has only those two on every system type (Motorola, P25, EDACS, LTR), and a Private made with it, or an existing talkgroup switched to Private, wrote `0x42` / `0x40 -> 0x42` (`research/images/ranges/09_private.bin`, `10_edit_private.bin`); 138 objects in a real image use type 1 and none use 3. **Bit `0x04` is not part of the type.** PSREdit500 sets it whenever the LED color spinner in its talkgroup dialog is moved, on Talkgroup and Private alike, even if the spinner ends where it started (`40 00` -> `44 30` for color 3, `44 50` for color 5, `44 00` after up 3 and down 3; `research/loose/22` to `26`), and the next Apply that leaves the spinner alone clears it again (`research/loose/23`). That explains an early save with `0xF7` (`trunking/04_tgrp_edit`, reproduced byte for byte in `research/loose/10_replay`), which is why the codecs once used 3 for Private. Both codecs now read the type from bit `0x02` only and preserve bit `0x04` |
| +0x16 | Alert, as conventional (alarm 0-7, `0x08` latch, bits 4-6 LED color, `0x80` flash) |
| +0x17 | Delay, 0.1 s units |
| +0x18 | Hit count, LE16 (assumed as conventional) |
| +0x1A | **Index of the system object (its head), LE16** (1841 = `31 07`). `FF FF` means no system: the scanner wrote it (2026-12-21) for a talkgroup ID added from the front panel, a wildcard named `ID: Wildcard` placed in a scan list. OpenPSR calls it `NO_SYSTEM` and keeps it until the talkgroup is assigned or deleted |
| +0x1C | **Talkgroup / radio ID, LE16** (1234 = `D2 04`, 4321 = `E1 10`; EDACS and LTR display formats are described under Talkgroup IDs). `+0x1E` is `00` for every real ID; a **wildcard** talkgroup stores `FF FF FF 00` here (see Wildcards) |

### Trunking system (one logical record over the chain)

Treat the chained objects as one byte stream R: R[0..31] is the head object,
R[32..63] the next object in the chain, and so on. Everything below is an offset
into R. A Motorola/P25 system is 10 objects (R is 320 bytes); an EDACS or LTR
system is 4 (128 bytes). Fields that cross an object boundary (a frequency
straddling two objects) are contiguous in R, not in the image.

| R | Field |
|---|---|
| 0x00 | `02` (kind: system head) |
| 0x01 | bits 0-2 **System Type**: 0 Motorola 800/900, 1 Motorola VHF/UHF, 2 P25 Manual, 3 P25 Auto, 4 EDACS Standard, 5 EDACS Narrow, 6 LTR. `0x08` Audio Boost. `0x10` LTR Auto-HR. Bits 5-6 **Multi Site Mode**: 0 Off, 1 (`0x20`) ROAM, 2 (`0x40`) STAT. `0x80` **EDACS Narrow Invert**: checking the box on a new EDACS Narrow system changed this byte `05` -> `85` and nothing else (the editor enables the box for type 5 only; the codec keeps the bit for any type). An earlier note called the box a grayed mirror of type 5, which was wrong |
| 0x02 | Alpha tag, 16 chars, space padded |
| 0x13 + 3(n-1) | **LCN n frequency, n = 1..32**, 3 bytes LE, units of 625 Hz (0x13..0x72) |
| 0x73 | CC Dwell Time (x 100 ms), set 3 -> `03`. The editor's box is an editable combo and stored 9, 99, 100 and 200; 255 and 256 snapped to 200 (`research/images/ranges`), so its range is 0-200. The codec accepts any byte |
| 0x74 | Flags: `0x80` Super Track, `0x40` Digital AGC, `0x20` Lockout, `0x10` NFM, `0x08` Trunking Tables = Custom, `0x04` Trunking Tables = Splinter (neither = Normal/Default), `0x02` **STAT "Scan all control channels"**, `0x01` Attenuator. Every bit is now known. New systems start as `0xC0` |
| 0x77 + 12k, k = 0..15 | **Custom frequency table row k** (Motorola, "Edit Tables"), 12 bytes: +0 ChLo LE16, +2 ChHi LE16, +4 **step, LE16** in 625 Hz units (12.5 kHz = `14 00`, 25 kHz = `28 00`, 6.25 kHz = `0A 00`, 160 kHz = `00 01`, 200 kHz = `40 01`; the editor accepts 0-200 kHz, refuses 200.625 and above, and truncates other values to a 625 Hz unit: 100.10 stored 100.00), +6 unseen (always 0), +7 Offset LE16 (0..65535 accepted, negative refused), +9 Base LE24 in 625 Hz units (851.0125 MHz = `D4 C6 14`). Covers R[0x77..0x136] (`research/loose/28`, `29`) |
| 0x75 | ROAM threshold High (default 95). Range 0-99 in the editor (its spin box saturated at 99 and 0, stored as `63` and `00`); typed text is not committed, only spinning, and there is no Low < High rule (99/99 and 0/0 were stored) |
| 0x76 | ROAM threshold Low (default 75), same range |
| 0x137 (Motorola, last object +0x17) | Fleet map preset: 0 Type II, 1-16 = E1P1..E1P16, 17 Custom (E1P2 gave `02`, Custom `11`) |
| 0x138..0x13F (Motorola) | Custom fleet map blocks B0..B7, one byte each: S00 = 0 ... S14 = 14 (the dropdown ends at S14). **The editor sets blocks in aligned groups:** size codes S12, S13 and S14 cover 2, 4 and all 8 blocks, so choosing one sets the whole group (S12: B0-B1, B2-B3, B4-B5 or B6-B7; S13: B0-B3 or B4-B7; S14: all eight); S11 and below change only their own block. Seen from a clean dialog (all S00): B0 or B1 = S12 gave B0,B1; B2 or B3 = S12 gave B2,B3; B2 = S13 gave B0-B3; B6 = S13 gave B4-B7; B4 = S14 gave all eight; B3 = S11 and B5 = S10 changed one block. A later edit that cuts across an earlier group leaves the rest of it as it was (B0=S13, B6=S12, B1=S12, B3=S5 gave `12 12 13 5 0 0 12 12`). That explains the earlier `0D 0D 0D 0D 0E 0E 0E 0E` (B0 = S13 over an all-S14 map). Re-checked from a clean dialog at every position: S12 on B0..B7, S13 on B0..B7 and S14 on B0..B7 each set exactly the aligned group above, and lowering a block inside a bigger group (from all-S14: B7, B3 or B4 = S00, B0 = S12) changes only that block or its S12 pair. Setting B6 = S12 over `13x4 14x4` gave `13x4 14 14 12 12` both when built in the dialog and when the values were loaded from a saved system. The earlier "extra changes" were an artifact of the probing keystrokes: the combo box applies every highlighted value as the keys move (End then Up is S14, then S13: the whole map is set to S14 and then a group to S13; End on a block that already holds S14 changes nothing). B6 = S12 reached by End, Up, Up over `13x4 14x4` gives `13x4 13 13 12 12`, which is the old observation. There are no unexplained block changes. Changing the preset resets the table to all S00. The web app applies the group rule (`setFleetBlock` in `core/src/radios/psr500/rules.ts`, `set_fleet_block` in `rules.py`); the codec, and the command line's JSON `apply`, store whatever bytes they are given |

When the type changed to P25 Auto the Custom-table bit (`0x08` at R[0x74]) was
cleared, and when it changed to EDACS/LTR the ROAM thresholds were zeroed, so
the editor rewrites those fields on a type change. The reverse also holds: an
EDACS system (thresholds 0) changed to P25 Auto got 95/75 (`5F 4B`), and the codec
does the same when the caller leaves the thresholds alone (`research/images/narrow`
01 -> 02 -> 03; inside one editor session the editor instead brought back the values
the system had before, 93/78 in the old series). The Narrow Invert bit (`0x80` of R[1])
survived both an EDACS Narrow -> EDACS Standard and an EDACS -> P25 Auto change, so
the codec leaves it alone on a type change. The frequencies of LCNs 1-5,
8-12, 16, 17, 24, 25, 31 and 32 were checked and all fit the 3-byte stride and
the object straddling rule (a blank LCN is 0).

**Which controls apply to which system type** (read from the TSYS Object Editor, which
grays out the rest; OpenPSR follows it, `core/src/radios/psr500/rules.ts` and `rules.py`). Multi Site
Mode: Motorola and P25 only. Trunking Tables: Motorola 800/900 any of Normal, Splinter,
Custom; Motorola VHF/UHF Custom only (the others grayed); P25 Manual Normal or Custom
(no Splinter); P25 Auto none (shows Normal, grayed); EDACS and LTR none. "Edit Tables"
is enabled only when Custom is selected. Fleet map presets: Motorola 800/900 and VHF/UHF
only; the eight custom blocks B0-B7 only when the preset is Custom. "EDACS Narrow Invert":
EDACS Narrow only (R[1] bit `0x80`). "Auto-HR": LTR only. Frequencies (32 LCNs), the options
checkboxes and CC Dwell Time apply to every type.

**Talkgroup IDs** are the raw LE16 value, shown in a system-specific way. The
editor's "Display Format" radio (Native / Decimal / Hex) selects what you type and
see; the ID field only accepts the Native form when it fits the format, so use
Decimal to enter numbers. EDACS Native is AFS: Agency (4 bits), Fleet (4 bits),
Subfleet (3 bits), `(A << 7) | (F << 3) | S`, shown `AA-FFS` (1234 = `09-102`). LTR
Native is shown `A-HH-UUU`: Area = bits 13-15 (3 bits), Home repeater = bits 8-12, user ID =
low 8 bits, so raw = `(A << 13) | (HH << 8) | UUU` (1234 = `0-04-210`; read from the editor for raw
0x2000 = `1-00-000`, 0x4000 = `2-00-000`, 0x8000 = `4-00-000`, 0x1000 = `0-16-000`, 0x00FF = `0-00-255`,
0x3FFF = `1-31-255`, 0xFFFF = `7-31-255`). The editor accepted every 16-bit raw value, even 65535.

**Wildcards.** The talkgroup list's right-click menu has "Add Wildcard". It creates a talkgroup whose
ID and Alpha Tag are fixed (grayed) as `WILDCARD`: the record is `01 01 00 00`, the tag `WILDCARD` padded
with spaces, `+0x15 = 0x40`, `+0x17 = 0x14`, the system link, and `+0x1C..+0x1F = FF FF FF 00`. A real
image holds 49 such objects, 34 of type Talkgroup and 15 of type Private (`+0x15` bit `0x02`), with other
tags. Only the `FF FF FF` ID marks a wildcard; the tag is not fixed in stored data. Both codecs
decode this as `wildcard` (ID bytes `FF FF FF`; a plain ID of 65535 has `00` at `+0x1E` and is not one), setting it
writes `FF FF FF`, clearing it writes the given ID and `00` at `+0x1E`, and changing the ID of a wildcard is refused.
`addTalkgroup` with tag `WILDCARD` and `wildcard` set gives the editor's bytes (vector "add a wildcard talkgroup");
the web editor's "Add wildcard" button does the same.

**A system with no talkgroups did not show with no signal in range** (PRO-652, 2026-12-17, read-only watching of the screen
after a verified write; the original memory was written back and read identical). Two made-up Motorola
800/900 systems, same control channels, one holding one talkgroup in an enabled scan list and one holding
none, were added to a memory with no trunking systems. Over 150 s of scanning, 18 of 438 screen
samples showed the system with the talkgroup (its name on the fourth line while the scanner looked for a
control channel) and none showed the empty one; an earlier 90 s watch agreed.

**A system holding only a wildcard did not show either** (same scanner, same day, a fresh read as the backup,
the same routine). Three made-up Motorola 800/900 systems with the same control channels: one holding an
ordinary talkgroup, one holding none, one holding only a wildcard talkgroup (`FF FF FF`, in the enabled
scan list, "Wildcard Ignores stored Talkgroups" as it was in the memory, on). Over two 150 s watches
(878 screen samples) the system with the ordinary talkgroup was on the screen 330 times; the empty one and the
wildcard-only one never. As before, no trunked system was in range, so this says what the scanner
does before it has a signal. The owner then reported (2026-12-21) that a wildcard talkgroup in a system
that could be heard worked, so the wildcard-only watch is not a guide to what is scanned.

**A system with no talkgroup at all does nothing with its signal in range** (owner's report, 2026-12-21, model
not stated). The scanner follows the talkgroups on the scan lists, so a system holding none is never tried;
the owner's reading, which fits the earlier no-signal watches. A wildcard-only system worked, so a wildcard
counts as a talkgroup here.

**Talkgroup list commands** (right-click menu), diffed from saves in `research/images/ranges/`:
- **Renumber Selected Talkgroup Objects**: asks for a first Object ID ("Range 0 to 1851") and moves the
  selected objects, in list order, to consecutive object indexes from it. The record bytes are copied
  unchanged to the new slot, the old slot is zeroed (all 32 bytes), the old table entries become `FFFF` and
  the new ones take the same values (`1FFF`). Typing `1000` into the box landed the first object at 1018
  (the box seems to keep its old text), so check the result.
- **Copy Talkgroup Object(s) to another system**: a dropdown of the other systems, then "All objects
  copied successfully!". Each selected object is duplicated into the lowest free index with every byte
  the same except the system link at `+0x1A` (LE16, the target system's object ID: 0x072C -> 0x073B).
- **Move Talkgroup Object(s) to a different system**: same dropdown, but the only change is each object's
  `+0x1A` link; the object stays in its slot and keeps its index.
  The codecs implement these three as `copyTalkgroups`, `moveTalkgroups` and `renumberTalkgroups` (Python
  `copy_talkgroups` etc.), replayed byte for byte against the saves; renumbering requires every target slot to be
  free, since what the editor does with an occupied one was not tried. The web editor has Copy to, Move to and
  Renumber for the checked talkgroups.
- **Delete Talkgroup** ("Delete 1 Talkgroup! Are you sure?"): the table entry becomes `FFFF` and the
  whole 32-byte slot is zeroed. A zeroed slot is also what a free slot looks like.
- **Edit TSYS > Rebanding**: a one-time tool that moves the LCN frequencies in 866.0125-868.9875 MHz down
  exactly 15 MHz, with a Skip checkbox per row. It changes the frequency list only; nothing about it is stored.
- **Edit Tables > P25 Offsets / 800 Rebanded** presets: each replaces all sixteen rows. P25 Offsets: row k
  covers channels 4096k..4096k+4095 with Offset = 4096k, base 0, step 0. 800 Rebanded (25 kHz steps):
  0: 440-559 offset 440 base 851.025; 1: 0-719 offset 0 base 851.0125; 2: 720-759 offset 0 base 848.000;
  3: 815-831 offset 0 base 846.625; 4: 958-958 offset 958 base 868.975; 5: 961-1022 offset 0 base 843.400;
  rows 6-15 zero (`core/src/radios/psr500/rules.ts`, `rules.py`).

**Talkgroup CSV** (right-click menu "Export Talkgroup Data to CSV File" / "Import Talkgroup Data from CSV File"),
read from files exported by the editor (`research/csv/`, local only):
- **Export** is per system, with a choice of fields (default: Object ID, Talkgroup/Radio ID, Object Type, Alpha Tag,
  Delay Time, Priority, Lock-Out, Scan Lists, Hit Count; also Alert Settings, Audio Boost, Backlight Settings, Delay,
  LED Settings), "Export all records" or "selected only", and "Include field names". Lines end with CRLF, text cells are
  quoted, the Object ID is a bare 4-digit number. The ID follows the display format (Native: LTR `0-16-000`, EDACS
  `AA-FFS`; Decimal; Hex with six digits for a Private), and a Private shows decimal in Native. Alpha Tags are padded to
  16 characters. Object Type is `Group` or `Private`. Scan Lists is 22 characters: the last digit of each list number
  1-20 or `-`, then `F` and `S` for Favorites and Skywarn (`12--------1--------0FS` is lists 1, 2, 11, 20, Favorites,
  Skywarn). **The Priority and Lock-Out columns repeat the delay time (`2.0`) whatever the talkgroup's settings**, so
  they are not usable, and with the extra fields selected the later columns shift.
- **Import** reads any file, shows its rows and has you assign each column to a field ("Talkgroup Text Import"); it
  does not read a header, so a header row is added as a talkgroup, and every row becomes a new talkgroup (existing
  ones are never updated, repeated IDs are not checked). Fields: Alarm Type, Alpha Tag, Audio Boost, Delay, Hit Count,
  LED Color, LED Flash, LED Latch, Lockout, Priority, Talkgroup, Type. IDs are read in the display format: a decimal
  `500` in Native on an LTR system became `0-00-000`.
- OpenPSR's talkgroup CSV (`core/src/radios/psr500/tgcsv.ts`, `tgcsv.py`) keeps PSREdit500's header names where its export
  is right, writes Priority, Lock-Out and the rest as Yes/No, reads the header, guesses the mapping (the web app lets it be
  changed) and skips IDs already in the system.

**Check for Duplicates** (talkgroup menu), observed on a synthetic image (`research/dupes/`, local only): it looks
at the current system only, and lists every talkgroup whose ID **and object type** match another's. Names and
settings do not matter; a Private and a Group with one ID are not duplicates; wildcards are duplicates of each
other; the same ID in another system is not counted. Each row has a Delete box; Apply deletes the checked ones with
the same bytes as an ordinary delete (the list behind did not refresh until the system was reselected). The web
editor's "Find duplicates" and `openpsr duplicates` do the same (`core/src/radios/psr500/rules.ts`, `rules.py`).

**Cut, Copy, Paste** (talkgroup menu). Copy puts the selected rows on the Windows clipboard as text: nine columns
without a header (object ID, talkgroup ID, `Grp`/`Pvt`, name, delay, priority and lockout blank when off, the
22-character lists, hits). Cut copies and deletes at once, with no confirmation, writing the same bytes as a
delete. **Paste opens the same column-mapping "Talkgroup Text Import" dialog as CSV import**, so PSREdit500's
paste adds new talkgroups from text and carries neither unmapped bytes nor (its import has no field for them) scan
lists. The web editor's Cut and Copy keep the 32-byte records and Paste writes them into the lowest free slots
with only the system link changed (`pasteTalkgroups` / `paste_talkgroups`; vector "paste a copied talkgroup
record"); they also put tab-separated text on the system clipboard, and the import dialog takes pasted rows,
recognizing PSREdit500's nine columns.

**Scanlist Listing and Object Search.** The "Scanlist Listing" tab shows every scannable object (not trunking
systems): ID, Type (CONV, TGRP, SRCH, SWPR), Frequency (talkgroup ID; `GRP: WildCard!`; N/A for searches), Alpha
Tag, Comments (squelch, system name or search type), DTime, Pri, L/O, Mode, ScanLists, Hits, with counts by type.
Views: All Scanable Objects, lists 01-20, FV Favorites, SW Skywarn, Unassigned Objects (a Skywarn-only channel was
not unassigned) and Filtered List. With a numbered list shown, "Enabled: Yes/No" edits that list's enable setting.
Row menu: "Edit Scan lists and Alerts" (alarm, backlight, LED color, latch and flash, memberships; for several
objects add, remove or set; an asterisk marks the sections that will be applied), "Remove from this scan list",
"Delete Selected Object(s)", "Copy Selected to Clipboard". Information > Search Objects: lockout status (locked
only, active only, all); a frequency range, conventional only, with High 0 for a single frequency; a talkgroup ID
range, trunked only, across all systems (ID 200 with High 0 returned just the two talkgroups numbered 200); Alpha
Tag Contains / Does not contain / Matches / Does not match / Begins With / Ends With, case sensitive or not; and
the object types to include. The results appear as Filtered List. Both ranges at once were not tried; the web
editor keeps an object that satisfies either (`web/src/radios/psr500/lib/listing.ts`, our "Scanlist mapping" tab).

**Deleting a system** frees its table entries (`FFFF`), zeroes the head and the
continuation objects, and deletes its talkgroups the same way (confirmed by a
"Delete TSYS" prompt: "delete the trunking system and all associated talkgroup
objects"). Continuation objects are allocated from the lowest free indexes
(a system converted to LTR got objects 11, 12, 13).

### Adding, duplicating and deleting objects (all byte-for-byte confirmed)

Replayed from the editor's own saves, the rules are:

- **A new or duplicated conventional channel or talkgroup takes the lowest free
  index** (a table entry of `FFFF`), including a slot freed by an earlier delete.
  The table entry becomes `0FFF` or `1FFF` and nothing else changes except the
  32-byte record.
- **New channel record:** `00 01 00 00`, the tag space-padded, `+0x15 = 0x42`,
  `+0x17 = 0x14`, `+0x1D = 0x83` (AUTO with SuperTrack), everything else zero.
  **New talkgroup record:** `01 01 00 00`, tag, `+0x15 = 0x40`, `+0x17 = 0x14`,
  system index at `+0x1A`, zero elsewhere. A duplicate is a copy of the
  record with the hit count at `+0x18` zeroed (the tag is not renamed).
- **A new or duplicated system takes the highest free indices**, head the highest, each
  entry linking to the next lower, the last ending `7FF`: **ten for Motorola/P25, four for
  EDACS/LTR** (the editor allocates for the type chosen when Apply is pressed; confirmed by a
  new EDACS Standard system at 1851..1848 and its duplicate at 1847..1844, both byte for byte).
  A new Motorola system is 320 bytes: `02 00`, the tag space-padded at R[2], and R[0x74..0x76]
  = `C0 5F 4B` (SuperTrack and AGC on, ROAM 95/75). A new EDACS/LTR system is the first 128
  bytes of that with the type in R[1] and the ROAM thresholds zero (`C0 00 00`). A duplicate
  copies the chain's bytes exactly and does **not** copy the talkgroups. (This differs from a
  *type change* on an existing system, which keeps the head and takes new continuation objects
  from the lowest free slots, as described below.) The Search and Sweeper tabs have no
  Duplicate command in the editor, so duplicating those (copied to the two lowest free slots,
  hit count zeroed) is our own behavior.
- **Deleting** an object sets its table entry to `FFFF` and zeroes its 32 bytes;
  deleting a system does that for every chain object and every talkgroup whose
  system index is the head.
- **A type change across Motorola/P25 <-> EDACS/LTR** keeps the head, frees the
  other chain objects, and allocates the new continuation objects from the lowest
  free indices (3 for a 4-object chain, 9 for a 10-object one); the logical stream
  is cut at 128 bytes when shrinking and zero-filled when growing. The editor's own
  Motorola -> EDACS output was reproduced exactly.

### Search and sweeper objects (kinds 3 and 4)

Each is a **two-object chain** (R is 64 bytes). The table entries are `0x3800 | next`
(head) and `0x37FF` (end) for a search, `0x4800 | next` and `0x47FF` for a sweeper
(for example `01 38`, `FF 37`). **Allocation: the head takes the lowest free index and
the continuation the next lowest free index** (confirmed on a fragmented image: with
2 and 3 free, 2 went to a new channel and the next sweeper got head 3, continuation 6).
**Deleting** frees both table entries (`FFFF`) and zeroes both objects.

Common to all of them (same bits as a conventional channel unless stated):

| R | Field |
|---|---|
| 0x00 | kind: `03` search, `04` sweeper |
| 0x01..0x03 | scan lists, as conventional |
| 0x04 | Alpha tag, 16 chars, space padded; R[0x14] = `00` |
| 0x15 | Flags: `0x01` Priority, **`0x02` Zeromatic (on by default)**, `0x04` Attenuator, bits 3-4 Backlight, `0x20` Lockout, `0x40` Delay enabled, **`0x80` Scan Down**. A new object starts as `0x42` |
| 0x16 | Alert, as conventional |
| 0x17 | Delay, 0.1 s units (`0x14` = 2.0 s; `0x23` = 3.5 s). New: `0x14` |
| 0x18 | Hit count LE16 (written by the radio) |
| 0x1A | **Search type**: `0` limit search / sweeper "All Bands", `1` service search / sweeper "Public Safety" (the kind byte tells them apart) |

**Limit search** (kind 3, R[0x1A] = 0): R[0x1B] low LE24 and R[0x1E] high LE24, both in
625 Hz units (the high frequency straddles into the second object); R[0x21] is a second
copy of the low frequency (it follows the low field, not the high); constants `0x20` at
R[0x24], R[0x26] and R[0x28]; R[0x2D] mode: `0` AM, `1` FM, `2` AUTO (the dialog offers
only these three). The editor's defaults are 25.0 to 1300.0 MHz, tag "Limit Search",
mode AUTO.

**Service search** (kind 3, R[0x1A] = 1): R[0x24] **service type** in the dropdown's order:
`0` Public Safety, `1` Aircraft, `2` Amateur Radio, `3` Citizen's Band, `4` Marine Radio,
`5` FRS/GMRS/MURS, `6` Railroad (the editor says Railroad has no options). R[0x25..0x2C]
is a 64-bit little-endian **enable mask**; bit n is the n-th row of the editor's list for
that type, and a new object has all ones. Lists: Public Safety 5 groups (33.4-46.5, 151-170,
453-467, 764-806, 851-869 MHz), Aircraft 4 groups (108-118, 118-137, 138-150, 225-400),
Amateur 7 groups (28-29.7, 50-54, 144-148, 222-225, 420-450, 902-928, 1240-1300), CB 40
channels in channel order (bit 0 = channel 1; channels 1, 3 and 9 off gave `FA FE`),
Marine 60 channels in the editor's order (1, 5-20, 20a, 21-24, 24a, 25, 25a, 26, 26a, 27,
27a, 28, 28a, 63, 64, 64a, 65-74, 77-84, 84a, 85, 85a, 86, 86a, 87, 87a, 88; bit 16 is
channel 20), FRS/GMRS/MURS 34 channels in channel order. R[0x2D] mode as the limit search
(default AUTO). Changing the type resets the mask to all ones (`EA` became `FF` going from Public
Safety to Aircraft).

**Sweeper** (kind 4; "Spectrum Sweeper"): R[0x1A] type (`0` All Bands, `1` Public Safety);
R[0x1B] LE16 **All Bands group mask** (10 groups: 25-54, 108-137, 137-174, 216-300,
300-406, 406-470, 470-512, 764-806, 806-869, 896-1300 MHz; default `03FF`; groups 1 and 9
off gave `FD 01`); R[0x1D] **Public Safety group mask** (5 groups as above, default `1F`,
group 0 off gave `1E`); the two masks are independent and the type only chooses which is
used. R[0x1E] is `02` in every sweeper (unknown); R[0x1F] `01` = **Special** checkbox;
constants `6F` at R[0x20], `64` at R[0x22], `65` at R[0x24] (meaning unknown, written on
creation). A sweeper has no mode field. New tag: "Spectrum Sweeper".

## Not yet mapped

- Trunking: the following were not changed by any diff:
  R[0x12], R[0x1F] spare and R[0x77+12k+6] (never changed)
  the "Splinter"
  table's contents (selecting it showed no table editor); what bit `0x04` of a talkgroup's `+0x15` does on the radio, if anything (see the talkgroup record); the editor's valid ranges
  for table channel numbers above 65535 (offset 0..65535, step 0-200 kHz, CC dwell 0-200 and ROAM 0-99 are done).
- Search and sweeper objects are mapped (above). Not probed: the limit search's
  three `0x20` constants and the sweeper's `6F 64 65` constants (both preserved and
  written on creation, meaning unknown), the sweeper byte at R[0x1E] (always `02`)
  and whether search objects are only ever two objects long.
  Settled: the service search Mode dropdown offers only AM, FM and AUTO (no NFM), and the CB, marine and
  FRS/GMRS/MURS frequencies are not stored: the editor shows its own standard band plans beside the bits
  (CB is the FCC plan in channel order, 26.965 MHz for channel 1 to 27.405 MHz for channel 40; the lists
  and their order are above).
- Weather/Advanced: the tab is mapped (see Settings); field widths and what the editor range-checks are done.
  `0x059A-0x059D` (on no screen) remains.
- General Configuration bytes with no control (see "Bytes with no control"): their meaning needs the scanner.
- Deleting an object: done (see the talkgroup list commands: table entry `FFFF`, slot zeroed).
- Hit counts are written by the scanner, not the editor, so they change between
  downloads with no editing at all (see +0x18 above). The editor keeps a count
  through an edit; still to confirm on the radio: what saturation does. The
  "Enable Hit Counts" checkbox itself is `0x06D5` bit `0x02` (inverted).
- The earlier unexplained changes at 0x06FB and 0x06D5 are explained: 0x06FB is
  the checksum, and 0x06D5 bit `0x02` is the hit-count switch.
