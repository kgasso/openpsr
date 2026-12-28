# SPDX-License-Identifier: GPL-3.0-or-later
"""Channel CSV, talkgroup CSV and editing rule vectors, and the command line's
editing commands, on made-up images."""
import dataclasses
import io
import json

import pytest

from conftest import ROOT
from openpsr import cli
from openpsr.csvtext import CsvTextError, parse_csv
from openpsr.radios.psr500 import config, rules, tgcsv
from openpsr.radios.psr500.csvio import CsvError, export_csv, import_csv
from openpsr.radios.psr500.image import Image
from openpsr.radios.psr500.trunking import Talkgroup
from synthetic import build_image, general_header, scene_image

VEC = ROOT / "spec" / "vectors" / "psr500"


def load(name):
    return json.loads((VEC / f"{name}.json").read_text(encoding="utf-8"))


def snake(name):
    return "".join("_" + c.lower() if c.isupper() else c for c in name)


# ------------------------------------------------------------------ vectors

CSVIO = load("csvio")


def csv_base():
    image = bytearray(scene_image({int(i): 0x0FFF for i in CSVIO["baseHex"]},
                                  {int(i): bytes.fromhex(h) for i, h in CSVIO["baseHex"].items()}))
    header = bytes.fromhex(CSVIO["header"])
    image[:len(header)] = header
    return bytes(image)


def test_channel_csv_export_matches():
    out = io.StringIO()
    export_csv(Image(csv_base()), out)
    assert out.getvalue() == CSVIO["export"]


@pytest.mark.parametrize("case", CSVIO["good"], ids=lambda c: c["name"])
def test_channel_csv_good(case):
    image = Image(csv_base())
    done = import_csv(image, io.StringIO(case["csv"]))
    assert (done.updated, done.added, done.deleted) == (case["updated"], case["added"], case["deleted"])
    before, after = csv_base(), image.tobytes()
    assert {str(i): f"{after[i]:02x}" for i in range(len(after)) if after[i] != before[i]} == case["changes"]


@pytest.mark.parametrize("case", CSVIO["bad"], ids=lambda c: c["name"])
def test_channel_csv_bad(case):
    image = Image(csv_base())
    with pytest.raises(CsvError) as e:
        import_csv(image, io.StringIO(case["csv"]))
    problems = str(e.value).split("\n")
    assert len(problems) == len(case["problems"]) and all(w in p for w, p in zip(case["problems"], problems))
    assert image.tobytes() == csv_base()


def test_rule_vectors():
    v = load("rules")
    for t, kept in enumerate(v["tableKept"]):
        assert [rules.table_for_type(t, c) for c in range(3)] == kept
    for c in v["fleet"]:
        assert rules.set_fleet_block(c["before"], c["block"], c["code"]) == c["after"]
    assert {name: make() for name, make in rules.TABLE_PRESETS.items()} == v["presets"]
    pairs = [(t["index"], Talkgroup(talkgroup_id=t["talkgroupId"], object_type=t["objectType"], wildcard=t["wildcard"]))
             for t in v["talkgroups"]]
    assert rules.find_duplicates(pairs) == v["duplicateGroups"]


def test_talkgroup_csv_vectors():
    v = load("tgcsv")
    for c in v["export"]:
        assert tgcsv.talkgroup_row(Talkgroup(**{snake(k): x for k, x in c["talkgroup"].items()})) == c["row"]
    for c in v["imports"]:
        assert tgcsv.initial_mapping(c["rows"]) == (c["header"], c["mapping"])
        built = tgcsv.build_rows(c["rows"][1:] if c["header"] else c["rows"], c["mapping"], c["systemType"],
                                 2 if c["header"] else 1)
        got = [len(r.errors) if r.errors else r.patch for r in built]
        assert got == [e if isinstance(e, int) else {snake(k): x for k, x in e.items()} for e in c["expected"]], c["name"]
    for c in v["plans"]:
        built = tgcsv.build_rows([[i] for i in c["ids"]], ["id"], 0)
        have = [Talkgroup(talkgroup_id=t["talkgroupId"], wildcard=t["wildcard"]) for t in c["existing"]]
        assert tgcsv.plan_import(built, have, c["skipRepeats"]) == c["plan"]


# ------------------------------------------------------------------ commands

@pytest.fixture
def start(tmp_path):
    """A made-up image with general settings and a few conventional channels."""
    data = bytearray(build_image())
    header = general_header()
    data[:len(header)] = header
    path = tmp_path / "start.bin"
    path.write_bytes(bytes(data))
    return path


class Chain:
    """Runs editing commands one after another, each on the previous result."""

    def __init__(self, path, capsys):
        self.path, self.capsys, self.step = path, capsys, 0

    def run(self, command, *args, code=0):
        self.step += 1
        out = self.path.with_name(f"step{self.step}.bin")
        assert cli.main([command, str(self.path), *map(str, args), "-o", str(out)]) == code, self.capsys.readouterr().out
        said = self.capsys.readouterr().out
        if code == 0:
            self.path = out
        else:
            assert not out.exists() and "nothing written" in said
        return said

    def show(self, command, *args):
        assert cli.main([command, str(self.path), *map(str, args)]) == 0
        return self.capsys.readouterr().out

    @property
    def image(self):
        return Image.load(self.path)


def last_number(said):
    return int(said.split("\n")[0].split()[-1])


@pytest.fixture
def built(start, capsys):
    """Two EDACS systems and two talkgroups in the first."""
    c = Chain(start, capsys)
    one = last_number(c.run("add", "system", "--type", "EDACS Standard", "--name", "SYS ONE"))
    two = last_number(c.run("add", "system", "--type", "4", "--name", "SYS TWO"))
    a = last_number(c.run("add", "talkgroup", "--system", one, "--id", "09-102", "--name", "ALPHA"))
    b = last_number(c.run("add", "talkgroup", "--system", one, "--id", "2000", "--name", "BRAVO"))
    return c, one, two, a, b


def test_add_list_duplicate_and_delete(built, start):
    c, one, two, a, b = built
    original = start.read_bytes()
    channel = last_number(c.run("add", "channel", "--freq", "155.25", "--name", "NEW CHAN"))
    c.run("add", "limit-search", "--low", "108", "--high", "137", "--name", "AIR")
    c.run("add", "sweeper", "--name", "SWEEP")
    c.run("add", "service-search", "--name", "SERVICE")
    assert "NEW CHAN" in c.show("list")
    shown = c.show("search")
    assert "limit search 108.0000-137.0000 MHz" in shown and "'SWEEP' sweeper" in shown and "service search" in shown
    assert "'SYS ONE', EDACS Standard" in c.show("trunking") and "1234 'ALPHA' talkgroup, delay 2s" in c.show("trunking")
    copy = last_number(c.run("duplicate", channel))
    c.run("delete", channel, copy)
    assert channel not in c.image.used_indices()
    said = c.run("delete", one, a)
    assert "deleted 2 talkgroup(s)" in said and c.image.talkgroups() == [] and c.image.trunk_systems() == [two]
    assert start.read_bytes() == original                     # inputs are never changed


@pytest.mark.parametrize("args,why", [
    (("add", "channel"), "needs --freq"),
    (("add", "channel", "--freq", "155.00001"), "multiple of"),
    (("add", "sweeper", "--freq", "155"), "does not apply"),
    (("add", "talkgroup", "--id", "5"), "needs --system"),
    (("delete", 1500), "no object 1500"),
    (("clear-hits",), "or --all"),
])
def test_commands_that_cannot_be_done_write_nothing(start, capsys, args, why):
    assert why in Chain(start, capsys).run(*args, code=1)


def test_talkgroup_moves_duplicates_and_hits(built):
    c, one, two, a, b = built
    said = c.run("tg-copy", a, b, "--to", two)
    first, second = (int(n) for n in said.split("\n")[0].split(" as ")[1].split(", "))
    c.run("tg-move", first, "--to", one)
    groups = c.show("duplicates")
    assert f"system {one}: ID 1234 appears in objects" in groups
    assert "deleted 1 extra copy" in c.run("duplicates", "--delete")
    assert "No duplicate talkgroups." in c.show("duplicates")
    c.run("tg-renumber", a, "--first", 300)
    assert 300 in c.image.talkgroups() and a not in c.image.talkgroups()
    c.run("clear-hits", "--all")


def test_talkgroup_csv_export_and_import(built, tmp_path):
    c, one, two, a, b = built
    sheet = tmp_path / "tg.csv"
    assert cli.main(["tg-export", str(c.path), str(one), "-o", str(sheet)]) == 0
    c.capsys.readouterr()
    # the export names its objects, which are system one's: system two refuses them unless the column is ignored
    assert "not a talkgroup of this system" in c.run("tg-import", two, sheet, code=1)
    assert "2 talkgroup(s) added" in c.run("tg-import", two, sheet, "--map", "Object=ignore")
    assert "0 talkgroup(s) added, 0 changed, 0 deleted, 2 left out" in c.run("tg-import", two, sheet, "--map", "1=ignore",
                                                                         "--skip-repeats")
    assert "2 talkgroup(s) added" in c.run("tg-import", two, sheet, "--map", "Object=ignore")  # repeats kept for exports
    # into its own system the export changes nothing
    assert "0 talkgroup(s) added, 0 changed" in c.run("tg-import", one, sheet)
    sheet.write_text("id,name\n7,GOOD\nnope,BAD\n", encoding="utf-8")
    assert "line 3" in c.run("tg-import", two, sheet, code=1)
    assert "1 talkgroup(s) added, 0 changed, 0 deleted, 0 left out, 1 with problems" in c.run("tg-import", two, sheet, "--skip-bad")


def test_preset_needs_a_system_with_a_custom_table(built):
    c, one, *_ = built
    assert "no custom trunking table" in c.run("preset", one, "800-rebanded", code=1)
    moto = last_number(c.run("add", "system", "--type", "Motorola VHF/UHF"))
    assert c.image.get_trunk_system(moto).trunking_table == 2          # the only table this type has
    c.run("preset", moto, "800-rebanded")
    assert c.image.get_trunk_system(moto).custom_tables == rules.rebanded_800_preset()


def test_dump_applied_unchanged_changes_nothing(built, tmp_path):
    c, *_ = built
    c.run("add", "limit-search")
    c.run("add", "sweeper")
    dumped = tmp_path / "all.json"
    assert cli.main(["dump", str(c.path), "-o", str(dumped)]) == 0
    before = c.path.read_bytes()
    c.capsys.readouterr()
    assert "changed: nothing" in c.run("apply", dumped)
    assert c.path.read_bytes() == before


def test_apply_edits_settings_and_objects(built):
    c, one, two, a, b = built
    image = c.image
    doc = dict(format="openpsr-config", version=1,
               general=dict(quick_text=["HELLO"] + image.get_general().quick_text[1:], key_beeps=False),
               lockouts_hz=[162_550_000],
               channels={"0": dict(tag="FROM JSON", scan_lists=[3, 4])},
               systems={str(two): dict(system_type=1)},
               talkgroups={str(a): dict(priority=True)})
    changed = config.apply(image, doc)
    assert set(changed) == {"general", "lockouts_hz", "channels.0", f"systems.{two}", f"talkgroups.{a}"}
    assert image.get_general().quick_text[0] == "HELLO" and image.get_lockouts() == [162_550_000]
    assert image.get_conventional(0).scan_lists == frozenset({3, 4})
    system = image.get_trunk_system(two)
    assert (system.system_type, system.trunking_table) == (1, 2) and system.fleet_preset is not None
    assert image.get_talkgroup(a).priority


@pytest.mark.parametrize("edit,why", [
    (dict(general=dict(key_beeps="no")), "expected true or false"),
    (dict(general=dict(display_contrast=True)), "expected a whole number"),
    (dict(general=dict(nonsense=1)), "unknown field"),
    (dict(general=dict(battery_thresholds=[0] * 12)), "cannot be changed"),
    (dict(nonsense={}), "unknown section"),
    (dict(channels={"1500": {}}), "there is no conventional channel 1500"),
    (dict(channels={"0": dict(tag="X" * 17)}), "channels.0"),
    (dict(channels={"0": dict(delay_tenths=13)}), "delay_tenths: 13 is not a delay time"),
    (dict(channels={"0": dict(delay_tenths=0)}), "not a delay time"),
    (dict(channels={"0": dict(squelch_type=5)}), "not a squelch type"),
    (dict(channels={"0": dict(squelch_type=3, squelch_value=0x1000)}), "4096 is not a NAC value"),
    (dict(channels={"0": dict(squelch_type=1, squelch_value=51)}), "not a CTCSS value"),
    (dict(channels={"0": dict(squelch_type=2, squelch_value=113)}), "not a DCS value"),
    (dict(channels={"0": dict(backlight=3)}), "not a backlight setting"),
    (dict(channels={"0": dict(tag="OK")}, systems={"5": {}}), "there is no trunking system 5"),
])
def test_apply_refuses_and_changes_nothing(start, edit, why):
    image = Image.load(start)
    before = image.tobytes()
    with pytest.raises(config.ConfigError, match=why):
        config.apply(image, dict(format="openpsr-config", version=1, **edit))
    assert image.tobytes() == before


def test_apply_refuses_odd_values_in_every_kind_of_object(built):
    c, one, two, a, b = built
    c.run("add", "limit-search")
    c.run("add", "sweeper")
    image = c.image
    before = image.tobytes()
    for section, n, edit in (("talkgroups", a, dict(delay_tenths=251)), ("searches", image.search_objects()[0], dict(delay_tenths=7)),
                             ("sweepers", image.sweepers()[0], dict(delay_tenths=255)), ("systems", one, dict(cc_dwell=201)),
                             ("systems", one, dict(roam_high=100))):
        with pytest.raises(config.ConfigError, match=f"{section}.{n}.{next(iter(edit))}"):
            config.apply(image, dict(format="openpsr-config", version=1, **{section: {str(n): edit}}))
    assert image.tobytes() == before


def test_apply_leaves_an_odd_value_alone_that_the_image_already_holds(start):
    image = Image.load(start)
    image.set_conventional(0, dataclasses.replace(image.get_conventional(0), delay_tenths=13, squelch_type=6))
    held = config.dump(image)["channels"]["0"]
    assert config.apply(image, dict(format="openpsr-config", version=1, channels={"0": {**held, "tag": "NEW"}})) == ["channels.0"]
    now = image.get_conventional(0)
    assert (now.tag, now.delay_tenths, now.squelch_type) == ("NEW", 13, 6)
    config.apply(image, dict(format="openpsr-config", version=1, channels={"0": dict(delay_tenths=250, squelch_type=0)}))
    assert image.get_conventional(0).delay_tenths == 250


def test_apply_will_not_orphan_a_talkgroup(built):
    c, one, two, a, b = built
    image = c.image
    with pytest.raises(config.ConfigError, match="would break the image"):
        config.apply(image, dict(format="openpsr-config", version=1, talkgroups={str(a): dict(system_index=1500)}))
    assert image.tobytes() == c.path.read_bytes()


def test_convert_between_the_two_file_formats(start, capsys):
    c = Chain(start, capsys)
    c.run("convert", "--psredit")
    assert c.path.stat().st_size == 67452
    c.run("convert")
    assert c.path.read_bytes() == start.read_bytes()


def test_general_shows_scan_list_names_and_quick_text(start, capsys):
    out = Chain(start, capsys).show("general")
    assert "Quick Text:" in out and "  01 on" in out


def test_csv_import_vectors():
    from openpsr.radios.psr500 import csvimport as ci
    v = load("csvimport")

    def base():
        image = bytearray(scene_image({int(i): 0x0FFF for i in v["baseHex"]},
                                      {int(i): bytes.fromhex(h) for i, h in v["baseHex"].items()}))
        header = bytes.fromhex(v["header"])
        image[:len(header)] = header
        return image

    for c in v["csvText"]:
        if c["rows"] is None:
            with pytest.raises(CsvTextError):
                parse_csv(c["text"])
        else:
            assert parse_csv(c["text"]) == c["rows"], c["text"]
    for c in v["frequencies"]:
        assert ci.loose_frequency(c["text"])[0] == c["hz"], c
    for c in v["squelch"]:
        w = []
        assert (ci.loose_squelch(c["text"], w), len(w)) == (c["result"], c["warnings"]), c
    for c in v["chirpSquelch"]:
        w = []
        assert (ci.chirp_squelch(c["cells"], c["txTone"], w), len(w)) == (c["result"], c["warnings"]), c
    for c in v["detect"]:
        assert ci.detect_format(c["kind"], c["rows"]) == c["format"]
        assert ci.format_mapping(c["kind"], c["format"], c["rows"]) == (c["header"], c["mapping"])

    def settings(s):
        return ci.ImportSettings(s["format"], s["header"], s["mapping"], s["skipRepeats"], s["inputs"], s["txTone"],
                                 s["scanList"], s["skipEncrypted"], s["skipTdma"])

    def check(c, start, plan):
        assert [dict(line=r.line, action=r.action, object=r.object, reason=r.reason, errors=len(r.errors),
                     warnings=len(r.warnings)) for r in plan.rows] == c["planned"], c["name"]
        assert (plan.changed, plan.unchanged, plan.deleted, plan.added) == (
            c["changed"], c["unchanged"], c["deleted"], c["added"]), c["name"]
        after = plan.image or bytes(start)
        assert {str(i): f"{after[i]:02x}" for i in range(len(after)) if after[i] != start[i]} == c["changes"], c["name"]

    for c in v["channels"]:
        start = bytes(base())
        check(c, start, ci.plan_channel_csv(start, c["rows"], settings(c["settings"])))
    trunk = base()
    for i, h in v["trunkChanges"].items():
        trunk[int(i)] = int(h, 16)
    for c in v["talkgroups"]:
        check(c, bytes(trunk), ci.plan_talkgroup_csv(bytes(trunk), c["system"], c["rows"], settings(c["settings"])))


def test_rr_system_vectors():
    from openpsr.radios.psr500 import rrimport as rr
    v = load("csvimport")
    image = bytearray(scene_image({int(i): 0x0FFF for i in v["baseHex"]},
                                  {int(i): bytes.fromhex(h) for i, h in v["baseHex"].items()}))
    header = bytes.fromhex(v["header"])
    image[:len(header)] = header
    for c in v["rrSystems"]:
        sites = rr.read_sites(c["sites"]).sites
        if c["choose"]:
            sites = [x for x in sites if f"{x.rfss}.{x.site_dec.lstrip('0')}" in c["choose"]]
        if c["perSite"]:
            made = rr.make_systems(bytes(image), c["type"], sites)
            got = [dict(name=n, frequenciesHz=f.frequencies_hz[:16], dropped=f.dropped)
                   for n, f in zip(made.names, made.frequencies)]
        else:
            made = rr.make_system(bytes(image), "COMBINED", c["type"], sites)
            got = [dict(name="COMBINED", frequenciesHz=made.frequencies.frequencies_hz[:16],
                        dropped=made.frequencies.dropped)]
        assert got == c["systems"], c["name"]


def test_rr_helper_vectors():
    from openpsr.radios.psr500 import csvimport as ci
    from openpsr.radios.psr500 import rrimport as rr
    v = load("csvimport")["rrHelpers"]
    for c in v["modes"]:
        assert ci.mode_counts(c["rows"], ci.start_settings("talkgroups", c["rows"])) == c["expected"], c["name"]
    for c in v["sites"]:
        sites = rr.read_sites(c["sites"]).sites
        assert (rr.has_control_marks(sites), rr.combined_system_name(sites)) == (c["controlMarks"], c["combinedName"]), c["name"]
