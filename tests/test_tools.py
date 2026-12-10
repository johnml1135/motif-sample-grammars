import sys
import zipfile
from pathlib import Path

import pytest
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import check  # noqa: E402
import licence as L  # noqa: E402
import readme_gen  # noqa: E402
import release  # noqa: E402


def src(licence, use="copied", name="s"):
    return {"name": name, "url": "https://x.org", "licence": licence, "use": use, "copied": "x"}


def test_permissive_only_is_by4():
    assert L.outgoing_licence([src("CC-BY-4.0"), src("Apache-2.0"), src("LicenseRef-PublicDomain")]) == L.CC_BY_4


def test_no_copied_sources_is_by4():
    assert L.outgoing_licence([src("CC-BY-SA-4.0", "consulted")]) == L.CC_BY_4


def test_by_sa_wins_over_permissive():
    assert L.outgoing_licence([src("CC-BY-4.0"), src("CC-BY-SA-4.0")]) == L.CC_BY_SA_4


def test_gpl_wins_over_by_sa():
    assert L.outgoing_licence([src("CC-BY-SA-4.0"), src("GPL-3.0-only")]) == L.GPL_3


@pytest.mark.parametrize("lic", ["CC-BY-NC-4.0", "CC-BY-NC-SA-4.0", "LicenseRef-Restricted",
                                 "LicenseRef-Unknown", "Proprietary-thing"])
def test_nc_restricted_unknown_copied_fails(lic):
    with pytest.raises(L.LicenceError):
        L.outgoing_licence([src("CC-BY-4.0"), src(lic)])


@pytest.mark.parametrize("lic", ["CC-BY-NC-4.0", "LicenseRef-Restricted", "GPL-3.0-only"])
def test_consulted_never_matters(lic):
    assert L.outgoing_licence([src("CC-BY-4.0"), src(lic, "consulted")]) == L.CC_BY_4


def test_readme_has_exact_notice_and_sections():
    data = yaml.safe_load((check.ROOT / "grammars/_example/SOURCES.yaml").read_text())
    out = readme_gen.render(data)
    assert ("Material copied from the sources listed in SOURCES keeps its original licence, and those "
            "terms govern that material. The rest of this grammar is under CC BY-SA 4.0. It was "
            "AI-generated with Motif from these sources. If you find a provenance or licensing "
            "mistake, open an issue and we will correct it.") in out
    assert "Example restricted corpus" in out.split("## Sources consulted")[1]
    assert "Example restricted corpus" not in out.split("## Sources consulted")[0]


def make_grammar(tmp_path, monkeypatch, licences, outgoing):
    monkeypatch.setattr(check, "ROOT", tmp_path)
    (tmp_path / "schema").mkdir()
    (tmp_path / "schema/sources.schema.json").write_text(
        (Path(__file__).resolve().parent.parent / "schema/sources.schema.json").read_text())
    g = tmp_path / "grammars" / "xx"
    g.mkdir(parents=True)
    data = {"language": {"code": "xx", "name": "Xx"}, "outgoing_licence": outgoing,
            "sources": [{"name": f"s{i}", "url": "https://x.org", "licence": lic, "use": use,
                         "copied": "x"} for i, (lic, use) in enumerate(licences)]}
    (g / "SOURCES.yaml").write_text(yaml.safe_dump(data))
    (g / "LICENSE").write_text(L.DISPLAY.get(outgoing, outgoing))
    return g


def test_check_passes_after_write_and_fails_stale(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    assert any("README" in e for e in check.check_grammar(g))
    assert check.check_grammar(g, write=True) == []
    assert check.check_grammar(g) == []


def test_check_fails_on_wrong_outgoing(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-4.0")
    assert any("requires" in e or "require" in e for e in check.check_grammar(g, write=True))


def test_check_fails_on_nc_copied(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-NC-4.0", "copied")], "CC-BY-4.0")
    assert any("NC" in e for e in check.check_grammar(g))


def test_schema_requires_copied_description(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    d = yaml.safe_load((g / "SOURCES.yaml").read_text())
    del d["sources"][0]["copied"]
    (g / "SOURCES.yaml").write_text(yaml.safe_dump(d))
    assert any("schema" in e for e in check.check_grammar(g))


def test_real_grammars_pass():
    assert check.main([]) == 0


def test_parse_tag():
    assert release.parse_tag("swh-v1.2.3") == ("swh", "1.2.3")
    assert release.parse_tag("tam-v0.1.0-rc.1") == ("tam", "0.1.0-rc.1")
    for bad in ["swh-1.2.3", "v1.0.0", "swh-v1.2", "swh-v1.2.3.4"]:
        with pytest.raises(ValueError):
            release.parse_tag(bad)


def test_release_builds_deterministic_zip_and_sha(tmp_path):
    z1, d1 = release.build("_example-v0.0.1", tmp_path / "a")
    z2, d2 = release.build("_example-v0.0.1", tmp_path / "b")
    assert d1 == d2
    sha = (tmp_path / "a" / "_example-v0.0.1.zip.sha256").read_text()
    assert sha == f"{d1}  _example-v0.0.1.zip\n"
    names = zipfile.ZipFile(z1).namelist()
    assert "_example/SOURCES.yaml" in names and "_example/README.md" in names


def test_release_unknown_grammar():
    with pytest.raises(ValueError):
        release.build("nope-v1.0.0", "/nonexistent-unused")
