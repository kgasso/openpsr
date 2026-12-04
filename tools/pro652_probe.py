#!/usr/bin/env python3
"""
pro652_probe.py - link test and clone-capture tool for GRE PSR-500 family
scanners (PSR-500/600, PRO-106/197, PRO-651/652, Whistler WS1040/1065).

Based on GRE's published Remote Control Interface Protocol (RCIP),
PSR-500 manual Appendix A/B:
  - PC/IF port: 115200 baud, 8N1
  - Frame: <STX 0x02><msgCode><msgData><ETX 0x03><sum>
  - sum = sum of all bytes before <sum>, excluding STX (assumed mod 256)
  - Commands: 'A' Get Status, 'L' Get LCD, 'K' Send Key, (Tune)
  - "Remote Control Mode is always active" - no special mode needed.

Memory download ('download'), decoded clean-room from a USB capture of a
memory download (wire traffic only, no disassembly):
  PC -> 02 43 00 03 46   ('C' frame, data 00)
  ~0.1 s
  PC -> 02 50 01 03 54   ('P' frame, data 01)
  ~0.1 s
  PC -> 45               (single raw 'E')
  Scanner -> 511 blocks, each 132 bytes:
     55 55 | 128 data bytes | check (2 bytes, big-endian)
     check = 0xFFFF - (sum of the 128 data bytes), 16-bit
  Data blocks concatenated = 65408-byte memory image. No acks from the PC.

Memory upload ('upload'), decoded the same way from a capture of an upload:
  PC -> 02 43 00 03 46   ('C' frame, data 00)
  ~0.1 s
  PC -> 02 50 03 03 56   ('P' frame, data 03 = receive)
  Scanner -> 45          ('E' = ready)
  PC -> 511 blocks in the same 132-byte format, one every ~47 ms.
  No per-block acks. Nothing after the last block.

Usage:
  pip install pyserial
  python pro652_probe.py COM2 status      # link test: Get Status
  python pro652_probe.py COM2 lcd         # read and print the display
  python pro652_probe.py COM2 listen      # capture raw bytes to a file
  python pro652_probe.py COM2 sweep       # listen at several bauds during clone
  python pro652_probe.py COM2 download    # pull the memory image (normal mode,
                                          # crossover cable, no clone menu)
  python pro652_probe.py COM2 upload --in edited.bin
                                          # back up, write image, read back, compare
"""
import argparse
import sys
import time

import serial

STX, ETX = 0x02, 0x03


def frame(code: bytes, data: bytes = b"") -> bytes:
    body = code + data + bytes([ETX])
    return bytes([STX]) + body + bytes([sum(body) & 0xFF])


def open_port(port, baud):
    s = serial.Serial(port, baud, bytesize=8, parity="N", stopbits=1,
                      timeout=0.05, xonxoff=False, rtscts=False, dsrdtr=False)
    s.dtr = True
    s.rts = True
    time.sleep(0.2)
    s.reset_input_buffer()
    return s


def transact(s, pkt, expect_len, wait=1.0):
    """Send pkt, collect bytes, strip local echo if the cable echoes."""
    s.reset_input_buffer()
    s.write(pkt)
    s.flush()
    buf = bytearray()
    end = time.time() + wait
    while time.time() < end and len(buf) < expect_len + len(pkt):
        buf += s.read(512)
    echoed = buf.startswith(pkt)
    if echoed:
        buf = buf[len(pkt):]
    return bytes(buf), echoed


def find_frame(buf, code, data_len):
    """Locate STX code <data_len bytes> ETX sum; return (data, checksum_ok)."""
    total = 1 + 1 + data_len + 1 + 1
    i = buf.find(bytes([STX]) + code)
    while i != -1:
        f = buf[i:i + total]
        if len(f) == total and f[-2] == ETX:
            ok = (sum(f[1:-1]) & 0xFF) == f[-1]
            return f[2:2 + data_len], ok
        i = buf.find(bytes([STX]) + code, i + 1)
    return None, False


def report_raw(buf, echoed):
    print(f"  local echo: {'yes' if echoed else 'no'}")
    print(f"  received {len(buf)} bytes: {buf.hex(' ') if buf else '(nothing)'}")


def cmd_status(s):
    pkt = frame(b"A")
    print(f"sending Get Status: {pkt.hex(' ')}")
    buf, echoed = transact(s, pkt, 20)
    report_raw(buf, echoed)
    d, ok = find_frame(buf, b"A", 16)
    if d is None:
        print("No valid status frame. Check tip/ring orientation and baud.")
        return False
    print(f"  checksum {'OK' if ok else 'MISMATCH (sum rule may differ)'}")
    names = ["mode", "sq", "battL", "battH", "rssiL", "rssiH", "zmL", "zmH",
             "ledR", "ledG", "ledB", "freqL", "freq2", "freq3", "freqH", "rxMode"]
    for n, v in zip(names, d):
        print(f"    {n:7s} 0x{v:02x}")
    freq = int.from_bytes(d[11:15], "little")
    print(f"    freq (Hz): {freq}")
    print("Scanner is talking. Link confirmed.")
    return True


def cmd_lcd(s):
    pkt = frame(b"L")
    print(f"sending Get LCD: {pkt.hex(' ')}")
    buf, echoed = transact(s, pkt, 70)
    report_raw(buf, echoed)
    d, ok = find_frame(buf, b"L", 66)
    if d is None:
        print("No valid LCD frame.")
        return False
    print(f"  checksum {'OK' if ok else 'MISMATCH'}")
    lcd = d[:64]
    text = "".join(chr(b) if 32 <= b < 127 else "." for b in lcd)
    print("  display:")
    for r in range(4):
        print(f"    |{text[r*16:(r+1)*16]}|")
    print(f"  icons: 0x{d[64]:02x} 0x{d[65]:02x}")
    return True


def cmd_listen(s, outfile):
    print(f"Listening at {s.baudrate} baud. Start the clone/send on the scanner.")
    print(f"Writing raw bytes to {outfile}. Press Ctrl+C to stop.")
    total = 0
    last = time.time()
    with open(outfile, "wb") as f:
        try:
            while True:
                chunk = s.read(4096)
                if chunk:
                    f.write(chunk)
                    f.flush()
                    total += len(chunk)
                    last = time.time()
                    print(f"\r  {total} bytes  (last: {chunk[-8:].hex(' ')})   ",
                          end="", flush=True)
                elif total and time.time() - last > 5:
                    print("\n  5 s of silence after data; stopping.")
                    break
        except KeyboardInterrupt:
            print()
    print(f"Captured {total} bytes -> {outfile}")


BLOCK_SYNC = b"\x55\x55"
BLOCK_DATA = 128
BLOCK_LEN = 2 + BLOCK_DATA + 2
EXPECTED_BLOCKS = 511


def block_check(data: bytes) -> int:
    return (0xFFFF - sum(data)) & 0xFFFF


def parse_blocks(raw: bytes):
    """Split the download stream into blocks. Returns (image, good, bad).
    Resyncs on 55 55 if a block is damaged; bad blocks are zero-filled
    so offsets in the image stay correct."""
    i = raw.find(BLOCK_SYNC)
    image = bytearray()
    good = bad = 0
    while i != -1 and i + BLOCK_LEN <= len(raw):
        blk = raw[i:i + BLOCK_LEN]
        data = blk[2:2 + BLOCK_DATA]
        if blk[:2] == BLOCK_SYNC and int.from_bytes(blk[-2:], "big") == block_check(data):
            image += data
            good += 1
            i += BLOCK_LEN
        else:
            image += bytes(BLOCK_DATA)
            bad += 1
            i = raw.find(BLOCK_SYNC, i + BLOCK_LEN)
    return bytes(image), good, bad


def cmd_download(s, outfile, idle=3.0):
    s.reset_input_buffer()
    seq = [frame(b"C", b"\x00"), frame(b"P", b"\x01"), b"E"]
    for i, pkt in enumerate(seq):
        print(f"sending {pkt.hex(' ')}")
        s.write(pkt)
        s.flush()
        if i < len(seq) - 1:
            time.sleep(0.11)
    raw = bytearray()
    want = EXPECTED_BLOCKS * BLOCK_LEN
    start = last = time.time()
    while len(raw) < want + 64:
        chunk = s.read(4096)
        now = time.time()
        if chunk:
            raw += chunk
            last = now
            print(f"\r  {len(raw)}/{want} bytes", end="", flush=True)
        elif (raw and now - last > idle) or (not raw and now - start > 5):
            break
    print()
    with open(outfile + ".raw", "wb") as f:
        f.write(raw)
    if not raw:
        print("No data. Check the crossover cable with 'status' first; the "
              "scanner should be on its normal scan/hold screen, not a clone menu.")
        return False
    image, good, bad = parse_blocks(bytes(raw))
    with open(outfile, "wb") as f:
        f.write(image)
    print(f"blocks: {good} good, {bad} bad (expected {EXPECTED_BLOCKS})")
    print(f"image: {len(image)} bytes -> {outfile}   raw stream -> {outfile}.raw")
    return bad == 0 and good == EXPECTED_BLOCKS


def build_blocks(image: bytes) -> list:
    if len(image) != EXPECTED_BLOCKS * BLOCK_DATA:
        raise ValueError(f"image must be {EXPECTED_BLOCKS * BLOCK_DATA} bytes, got {len(image)}")
    out = []
    for n in range(EXPECTED_BLOCKS):
        d = image[n * BLOCK_DATA:(n + 1) * BLOCK_DATA]
        out.append(BLOCK_SYNC + d + block_check(d).to_bytes(2, "big"))
    return out


def read_image(s, idle=3.0):
    """Download quietly; return image bytes or None."""
    s.reset_input_buffer()
    for i, pkt in enumerate([frame(b"C", b"\x00"), frame(b"P", b"\x01"), b"E"]):
        s.write(pkt); s.flush()
        if i < 2:
            time.sleep(0.11)
    raw = bytearray()
    want = EXPECTED_BLOCKS * BLOCK_LEN
    start = last = time.time()
    while len(raw) < want + 64:
        chunk = s.read(4096)
        now = time.time()
        if chunk:
            raw += chunk; last = now
        elif (raw and now - last > idle) or (not raw and now - start > 5):
            break
    image, good, bad = parse_blocks(bytes(raw))
    if good == EXPECTED_BLOCKS and bad == 0:
        return image
    print(f"  read failed: {good} good, {bad} bad blocks")
    return None


def wait_for_scanner(s, timeout=20.0):
    end = time.time() + timeout
    while time.time() < end:
        buf, _ = transact(s, frame(b"A"), 20, wait=0.5)
        d, ok = find_frame(buf, b"A", 16)
        if d is not None and ok:
            return True
        time.sleep(0.5)
    return False


def cmd_upload(s, infile, gap=0.05, verify=True):
    image = open(infile, "rb").read()
    blocks = build_blocks(image)          # raises if the size is wrong
    if not image.startswith(b"\x01\x05\x3f\x00"):
        print("Refusing: image header doesn't match a PRO-652 download.")
        return False

    stamp = time.strftime("%Y%m%d-%H%M%S")
    backup = f"pro652_backup_{stamp}.bin"
    print("1/3 backing up current scanner memory...")
    before = read_image(s)
    if before is None:
        print("Backup failed; not writing anything.")
        return False
    with open(backup, "wb") as f:
        f.write(before)
    changed = sum(x != y for x, y in zip(before, image))
    print(f"    saved {backup}; {changed} bytes will change")
    if changed == 0:
        print("Scanner already matches this image; nothing to do.")
        return True
    time.sleep(1.0)

    print("2/3 writing...")
    s.reset_input_buffer()
    s.write(frame(b"C", b"\x00")); s.flush()
    time.sleep(0.11)
    s.write(frame(b"P", b"\x03")); s.flush()
    ready = bytearray()
    end = time.time() + 2.0
    while time.time() < end and b"E" not in ready:
        ready += s.read(16)
    if b"E" not in ready:
        print(f"    scanner didn't say ready (got {bytes(ready).hex(' ') or 'nothing'}); "
              "nothing was written.")
        return False
    for n, blk in enumerate(blocks):
        t0 = time.time()
        s.write(blk); s.flush()
        rest = gap - (time.time() - t0)
        if rest > 0:
            time.sleep(rest)
        print(f"\r    block {n + 1}/{len(blocks)}", end="", flush=True)
    print()

    if not verify:
        return True
    print("3/3 verifying (waiting for scanner to come back)...")
    if not wait_for_scanner(s):
        print("    scanner not answering yet; run 'download' later and compare.")
        return False
    after = read_image(s)
    if after == image:
        print("    verify OK: scanner memory matches the file.")
        return True
    if after is None:
        print("    couldn't read back; run 'download' and compare by hand.")
    else:
        bad = sum(x != y for x, y in zip(after, image))
        print(f"    MISMATCH: {bad} bytes differ. Backup is {backup}.")
    return False


SWEEP_BAUDS = [921600, 460800, 230400, 115200, 57600, 38400, 19200, 9600]


def cmd_sweep(port, seconds):
    """Listen briefly at each baud; report byte counts and a sample.
    The right baud gives repeating, consistent bytes; wrong ones give
    random-looking garbage or nothing."""
    print("Start the clone on the scanner (so it shows 'Waiting start'), "
          "then let this run.")
    results = []
    for b in SWEEP_BAUDS:
        s = open_port(port, b)
        buf = bytearray()
        end = time.time() + seconds
        while time.time() < end:
            buf += s.read(4096)
        s.close()
        sample = bytes(buf[:32]).hex(" ")
        print(f"  {b:>7} baud: {len(buf):6d} bytes  {sample}")
        results.append((b, bytes(buf)))
        with open(f"sweep_{b}.bin", "wb") as f:
            f.write(buf)
    print("Saved each speed's bytes to sweep_<baud>.bin")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("port")
    ap.add_argument("action", choices=["status", "lcd", "listen", "sweep", "download", "upload"])
    ap.add_argument("--seconds", type=float, default=3.0,
                    help="listen time per baud for sweep")
    ap.add_argument("--baud", type=int, default=115200)
    ap.add_argument("--in", dest="infile", help="image file for upload")
    ap.add_argument("--gap", type=float, default=0.05,
                    help="seconds per block during upload (~0.047 seen on the wire)")
    ap.add_argument("--no-verify", action="store_true")
    ap.add_argument("--out", default=None,
                    help="output file (default pro652_capture.bin / pro652_memory.bin)")
    a = ap.parse_args()

    if a.action == "sweep":
        cmd_sweep(a.port, a.seconds)
        return
    s = open_port(a.port, a.baud)
    try:
        if a.action == "status":
            cmd_status(s)
        elif a.action == "lcd":
            cmd_lcd(s)
        elif a.action == "upload":
            if not a.infile:
                ap.error("upload needs --in FILE")
            cmd_upload(s, a.infile, a.gap, not a.no_verify)
        elif a.action == "download":
            cmd_download(s, a.out or "pro652_memory.bin")
        else:
            cmd_listen(s, a.out or "pro652_capture.bin")
    finally:
        s.close()


if __name__ == "__main__":
    sys.exit(main())
