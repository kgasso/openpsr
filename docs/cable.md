# Cable, connection and troubleshooting

Everything here was worked out on a **RadioShack PRO-652**. The other models are
expected to be the same but have not been tried; if yours differs, please say so
in a compatibility report.

## What you need

A **3.3 V TTL** USB serial adapter wired to a **3.5 mm stereo** (TRS) plug, for
example an FTDI-based one.

The scanner's PC/IF jack uses 3.3 V logic. **Do not connect an RS-232 serial
port or cable** (RS-232 swings to much higher voltages), and check that a TTL
adapter is a 3.3 V one.

## Wiring

| Scanner PC/IF jack | Signal |
|---|---|
| Tip | Scanner TX (data out of the scanner) |
| Ring | Scanner RX (data into the scanner) |
| Sleeve | Ground |

Many ready-made adapters with a 3.5 mm plug use **tip = TX, ring = RX**, the same
as the scanner. Plugged straight in, both ends would then talk on the same wire,
so you need a **crossover** between the adapter and the scanner:

```
 USB adapter                                   Scanner PC/IF jack

 TX   (data out) ----------------------------> ring    (scanner RX)
 RX   (data in)  <---------------------------- tip     (scanner TX)
 GND             ----------------------------- sleeve  (GND)
```

Check your own adapter's pinout before wiring; the names above are from the
point of view of each device.

## Setting up a transfer

1. Plug the adapter into the computer and the plug into the scanner's PC/IF jack.
2. Turn the scanner on and leave it on its **normal scan or hold screen**.
3. **Do not use the scanner's Clone menu.** That is a radio-to-radio mode and
   will not talk to a computer.

No driver settings need changing: both the web app and the command line set the
speed (115200 baud, 8N1) themselves.

## Which port is it?

- **Windows:** a `COM` number. Look in Device Manager under "Ports (COM & LPT)",
  or unplug the adapter and see which entry disappears.
- **Linux:** usually `/dev/ttyUSB0`. Your user normally needs to be in
  the group that owns the port (often `dialout` or `uucp`).
- **macOS** (untried): usually `/dev/cu.usbserial-…`.

In the web app you pick the port from the browser's own list.

## Troubleshooting

| What you see | Things to check |
|---|---|
| "The scanner did not answer" or "No valid status reply" | The scanner is on and on its normal screen, not the Clone menu. The cable is a crossover. The adapter is 3.3 V TTL. You picked the right port. The plug is pushed fully home. |
| The port will not open ("Access is denied", "Failed to open serial port") | Something else has the port: other programming software, a terminal program, another browser tab, or the command line tool. Close it and try again. Unplugging and replugging the adapter may also free a stuck port. |
| The scanner answers the link check but no data arrives | Wait about 10 seconds and try again. The scanner needs a moment after a transfer before it will start another. |
| A write reports a mismatch | Do not carry on editing. Write your backup back (see the [web app guide](web-app.md#getting-your-old-programming-back) or the [command line guide](cli.md#restoring-a-backup)), then check the cable and try again. |
| The write finishes but the scanner is slow to answer | Wait a few seconds, then read the scanner and compare it with your file. |

Test the link without changing anything: choose **Read from radio** in the web
app (reading never writes), or run `openpsr status` with the command line tool.

The byte-level protocol is described in
[radios/psr500/protocol.md](radios/psr500/protocol.md).
