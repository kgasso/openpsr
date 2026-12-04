# research/

Local-only working data. Everything in this folder except this file is
gitignored because it contains real scanner programming (local frequencies,
talkgroups).

- `captures/` - USBPcap captures of PSREdit500 talking to the scanner
  (wire traffic only; parse with `tools/stream.py`)
- `images/baseline_original.bin` - first full download, pre-session programming
- `images/edit_ch0005_147750_TESTCHANGE.bin` - image after editing object 0005
- `images/diffs/00..25_*.bin` - cumulative single-change series on object 0006;
  `python/tests/test_real_images.py` checks what each file changed

The test suite uses these if present (extra checks) and skips those checks if
not, so a fresh clone still passes with the synthetic fixtures alone.
