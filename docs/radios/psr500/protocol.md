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

Status bytes: mode, sq, battL, battH, rssiL, rssiH, zmL, zmH, ledR, ledG, ledB,
freq (4 bytes little-endian, in Hz), rxMode. The 64 LCD bytes are the screen's
4 rows of 16 characters. Both validated on a PRO-652.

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
- Web Serial round trip (Chrome, same PRO-652): read from radio, rename scan list 20, Write to radio (backup kept, confirm, write, read-back verified), then write the original back; a CLI download afterwards was byte-identical to the original image.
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
analysing captures. OUT transfers have no such header. This only matters for
capture analysis; serial APIs (including Web Serial) never show those bytes.
