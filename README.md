# OpenPSR

An open-source programming tool for GRE PSR-500-family radio scanners. Plug in
your scanner, open a web page, download the memory, edit it and write
it back, with a backup and read-back verification on every write unless you turn either off. It runs
entirely in your browser using the Web Serial API; nothing is uploaded. It can also manage the
scanner's [V-Scanner folders](docs/web-app.md#v-scanner-folders): 21 saved copies of its memory
that you can open, write and erase from your computer, then load on the scanner itself. You can
also see the scanner's screen and press its keys over the cable
([remote control](docs/web-app.md#remote-control)).

**[Open the web app](https://kgasso.github.io/openpsr/)** in Chrome, Edge, Opera or Firefox on a computer.

> **Status: beta.** Only the GRE PSR-500 and PSR-600, and RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 have been validated on hardware;
> the other models are supported but not yet validated.
> The serial protocol and the General, Weather, Advanced, conventional channel,
> trunking, search and sweeper data are mapped, and the web app edits all of the
> mapped settings. **Testing is limited, and most of it is on PRO-651 and PRO-652 scanners:**
> the web app and the command line tool have been used to create, modify and
> delete objects and write them to the scanner. Writes read back identically and
> the scanners behaved correctly. A PRO-106 was tested in full with the web app and
> the command line tool, and on a PRO-197 a user reported a read and a verified
> write with the web app. Keep your own backup. What changed in each release is
> in the [changelog](CHANGELOG.md).

![The OpenPSR web app showing made-up trunking data](docs/images/trunking.png)

## Getting started

| You want to | Read |
|---|---|
| Program a scanner from your browser | [Using the web app](docs/web-app.md) |
| Use the command line, script edits or work in spreadsheets | [Using the command line tool](docs/cli.md) ([compared with the web app](docs/cli-parity.md)) |
| Wire a cable, or fix a connection that does not work | [Cable, connection and troubleshooting](docs/cable.md) |
| Understand the scanner's protocol and memory | [Protocol](docs/radios/psr500/protocol.md) and [memory map](docs/radios/psr500/memory-map.md) |

The web app is published from this repository with GitHub Pages; you can also run
it yourself (see [Development](#development)).

## Browser support

Web Serial works in **Chrome, Edge, Opera and Firefox on a computer**. Safari and phone
browsers do not support it. The
[command line tool](docs/cli.md) covers reading, writing and editing
without it. You can open and edit image files in any current browser.

The built web app can be installed and works offline once it has been opened; it
never reloads on its own to update ([details](docs/web-app.md#installing-and-offline-use)).

## Files

OpenPSR opens both a plain 65,408-byte memory image and a **PSREdit500 `.bin`**
(the raw wire stream, 67,452 bytes), and can save either, so files move between
the two programs without loss. It can also copy channels, systems and searches
from an **ARC500 `.gr5`** file into an open image
([what that carries](docs/web-app.md#arc500-gr5-files)).

## Compatibility

| Status | Models |
|---|---|
| **Validated on hardware** | GRE PSR-500 and PSR-600; RadioShack PRO-106, PRO-197, PRO-651 and PRO-652 |
| Supported, not yet validated | GRE PSR-500C and PSR-600C; Whistler WS1040 and WS1065 |

<details>
<summary>What was tried on each validated model</summary>

- **GRE PSR-500 and PSR-600:** a full test of both with the web app, Remote control and V-Scanner, every feature working (reported by the owner on 2026-12-21).
- **RadioShack PRO-106:** a full test with the web app and the command line tool, Remote control and V-Scanner included (reported by the owner on 2026-12-17).
- **RadioShack PRO-197:** read and write, [reported by a user](https://github.com/kgasso/openpsr/issues/11) on 2026-12-16.
- **RadioShack PRO-651:** a full test (reported by the owner on 2026-12-06).
- **RadioShack PRO-652:** all the protocol and memory-map work so far.

</details>

"Supported, not yet validated" means the vendor editor uses one memory layout for
all ten models, with different factory defaults
([details](docs/radios/psr500/memory-map.md#models)), but only the six models above
have been validated on hardware. You do not choose a model: both tools treat all ten the
same, and remind you of this before writing.

If you have one of these, please
[open a compatibility report](../../issues/new?template=compatibility-report.yml).
It asks for your model and firmware, which tool and version you used, and whether
reading and writing worked. **Report compatibility…** in the web app's read and
write windows, or `openpsr report`, opens it with those details already filled in. The [cable notes](docs/cable.md) were also worked out
on the PRO-652 only.

## Repository layout

| Path | What |
|---|---|
| `core/` | TypeScript library: what all radio types share (`src/shared/`: serial link, Web Serial adapter, safe-upload flow) and one folder per type (`src/radios/psr500/`: protocol, image, record codecs). No UI or DOM dependencies (the Web Serial adapter is one file). |
| `web/` | The browser app (Vite and Preact): `src/shell/` plus each type's editor in `src/radios/`. Uses `core/`. |
| `spec/vectors/` | Language-neutral test vectors (JSON), one folder per radio type. Every implementation must reproduce them. |
| `docs/` | User guides (`web-app.md`, `cli.md`, `cable.md`), how the two tools differ (`cli-parity.md`) and screenshots. |
| `docs/radios/` | What we know about each radio type (`psr500/protocol.md`, `psr500/memory-map.md`), and [how types are organized](docs/radios/README.md). |
| `python/` | Reference implementation and CLI (`openpsr` command), used as a test oracle and for offline work. |
| `tools/` | Research scripts for USB captures and the original probe prototype. |
| `research/` | Local-only real images and captures (gitignored; see its README). |

## Development

Requires Node 22.12 or newer (and Python 3.9+ for the command line tool and reference
implementation).

```powershell
npm install
npm test            # core: vitest, incl. the shared vectors and a fake scanner
npm run typecheck
npm run dev         # web app at http://localhost:5173
npm run build       # static site in web/dist (host anywhere over HTTPS)
```

```powershell
cd python
python -m venv .venv
.\.venv\Scripts\python -m pip install -e ".[dev]"
.\.venv\Scripts\python -m pytest
```

On Linux or macOS use `python3` and `.venv/bin/python`.

Web Serial and the service worker need a secure context: `localhost` for
development, HTTPS when deployed. The built site uses relative paths, so it can
sit under any sub-path (serve it with a trailing slash, as static hosts do). The
service worker checks every file against the build, so serve the files unchanged:
a host that rewrites them (by minifying or adding scripts, for example) stops the
offline copy from being made or updated. To try the offline behavior
locally, `npm run build` and then `npm run preview -w web`. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the clean-room rule and how vectors are
generated.

## GitHub Pages

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) typechecks and
tests every pull request and every push to `main` (TypeScript and Python), and
deploys `web/dist` to GitHub Pages from `main`. No secrets are needed. The
repository owner has to set up:

1. **Settings, Pages, Build and deployment, Source: GitHub Actions.** The deploy
   job fails until this is selected. Then push to `main`, or run the workflow by
   hand from the Actions tab.
2. A **default branch called `main`**, with GitHub Actions enabled. Pages for a
   private repository needs a paid GitHub plan; for a public one it is free.
3. A **label called `compatibility`**, so the compatibility report form can
   apply it.

The site appears at `https://<account>.github.io/<repository>/`, over HTTPS (for
a custom domain, also check **Enforce HTTPS**). All Pages sites of one account on
`github.io` share one browser origin, so they can read each other's browser
storage, where the app keeps its autosave and radio backups (your programming).
If the account hosts other sites you don't fully control, give OpenPSR its own
domain or account.

## Safety

- The web app writes through `safeUpload`: validate the image, read and keep a fresh backup (on by default; you can turn it off in the write dialog), write, then read the scanner back and compare (also on by default; you can turn it off for quick small edits, and the write is then reported as unverified). If the backup step fails, nothing is written. The read-back is the only proof the scanner kept the data, because it does not acknowledge an upload.
- `openpsr upload` always takes a backup first, and reads back unless you pass
  `--no-verify`.
- Both refuse an image they do not recognize, or one holding something broken,
  such as a talkgroup whose system does not exist.
- Unknown bytes are preserved exactly: records are edited in place over the
  original bytes, and decode then encode is byte-identical.
- Keep your own backups. You program your scanner at your own risk.

## Development and research disclosure

Both the underlying technical research and the codebase for this project were
developed through a collaborative workflow combining human engineering and
agentic AI assistance. All findings, protocol interpretations, generated code,
and architectural decisions have been reviewed, tested, and validated against
hardware (where available) by human maintainers.

## Legal

OpenPSR is licensed under the GNU General Public License v3.0 or later; see
[LICENSE](LICENSE). It is an independent project, not affiliated with or
endorsed by GRE, RadioShack or Whistler. "RadioShack" and "Whistler" are
trademarks of their respective owners and are used here only to describe
compatibility. The protocol and memory map were derived clean-room from GRE's
published RCIP specification and from observing serial traffic and memory
images; no vendor software was disassembled or decompiled.
