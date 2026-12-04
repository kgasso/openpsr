# openpsr

The command line tool and Python reference implementation of
[OpenPSR](../README.md), an open-source programming tool for GRE PSR-500-family
scanners. Only the RadioShack PRO-652 has been tried on hardware.

It reads and writes the scanner (with a backup and a read-back check), shows what
is in an image file, and edits it: object by object, channels and talkgroups
through CSV, and every setting as JSON.

```
pip install .
openpsr --help
```

The full guide is `docs/cli.md` in the repository ([here](../docs/cli.md)), and
cable wiring is in `docs/cable.md` ([here](../docs/cable.md)).

Licensed under the GNU General Public License v3.0 or later; see `LICENSE`.
Independent of, and not endorsed by, GRE, RadioShack or Whistler.
