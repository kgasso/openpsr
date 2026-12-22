# Radio types

A **radio type** is one memory layout and transfer protocol. One type can cover
several **models**. The software does not ask which model you have: an image file
does not say, and within a type nothing in a transfer or in the memory layout is
known to depend on it. Each type names the models it has been validated on,
and both tools show that before a write.

| Type | Image | Models | Validated on hardware | Documents |
|---|---|---|---|---|
| `psr500` (GRE PSR-500 family) | 65,408 bytes | GRE PSR-500, PSR-500C, PSR-600, PSR-600C; RadioShack PRO-106, PRO-197, PRO-651, PRO-652; Whistler WS1040, WS1065 | PSR-500, PSR-600, PRO-106, PRO-197, PRO-651 and PRO-652 | [protocol](psr500/protocol.md), [memory map](psr500/memory-map.md), [ARC500 files](psr500/gr5.md) |

That the ten models share one layout is what the vendor editor shows
([memory map, "Models"](psr500/memory-map.md#models)); it has not been checked
on nine of them.

## Where a type lives

Each type has a folder of its own, named by its id:

| What | Per type | Shared by all types |
|---|---|---|
| Notes | `docs/radios/<id>/` | this file |
| TypeScript codecs and protocol | `core/src/radios/<id>/`, imported as `@openpsr/core/<id>` | `core/src/shared/` (serial link, Web Serial, `safeUpload`, `RadioDefinition`), imported as `@openpsr/core` |
| Python codecs and protocol | `python/openpsr/radios/<id>/` | `python/openpsr/link.py`, `python/openpsr/upload.py`, `python/openpsr/radios/base.py` |
| Web editor | `web/src/radios/<id>/` | `web/src/shell/` (file and radio commands, dialogs, backups, field widgets) |
| Test vectors and their generators | `spec/vectors/<id>/`, `python/tools/<id>/` | |

Each type describes itself in `radio.ts` and `radio.py`: image size, serial
settings, how to check an image (and which faults block a write), read and write, and
the validated models. Reading,
writing and opening the port go through that definition.

## Adding a model to a type

Add it to the tables here and in the main README, and to the web app's start
screen and General tab (`web/src/radios/<id>/`). If a model turns out to need
different handling from the rest of its type, the software will need a way to
tell them apart again.

## Adding a radio type: what is not shared yet

There is no common editor interface. It is deliberately left until a second
type's images exist, so that it is shaped by two real examples. Until then these
import `psr500` directly and will need to choose by type:

- web: `shell/lib/radio.ts` (picks the one type), `App.tsx` (the tabs), `shell/lib/store.ts` and `useStore.ts` (the working
  image), `shell/lib/write.ts` (the problem checks), file open and save, and the
  625 Hz frequency step in `shell/lib/numbers.ts`;
- command line: `RADIO` in `cli.py`, every command that reads or edits an image file (`cli.py`,
  `commands.py`, `show.py`), and the image `upload` loads;
- stored data: backups record their type (the oldest do not and are `psr500`);
  the autosaved working copy does not;
- core tests, Python tests and `web/test/` are not yet split by type.

A new type also needs its own clean-room notes (see
[CONTRIBUTING.md](../../CONTRIBUTING.md)) and vectors built from synthetic data.
