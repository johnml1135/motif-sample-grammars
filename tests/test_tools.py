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


def full_licence(spdx):
    return "\n".join(check.FULL_TEXT[spdx]) + "\n" + "filler text\n" * 600


def make_grammar(tmp_path, monkeypatch, licences, outgoing):
    monkeypatch.setattr(check, "ROOT", tmp_path)
    (tmp_path / "schema").mkdir()
    (tmp_path / "schema/sources.schema.json").write_text(
        (Path(__file__).resolve().parent.parent / "schema/sources.schema.json").read_text())
    g = tmp_path / "grammars" / "xx"
    g.mkdir(parents=True)
    data = {"language": {"code": "xx", "name": "Xx"}, "outgoing_licence": outgoing, "status": "Demo", "owner": "someone",
            "sources": [{"name": f"s{i}", "url": "https://x.org", "licence": lic, "use": use,
                         "copied": "x"} for i, (lic, use) in enumerate(licences)]}
    (g / "SOURCES.yaml").write_text(yaml.safe_dump(data))
    (g / "LICENSE").write_text(full_licence(outgoing))
    for sub in ("project", "guide"):
        (g / sub).mkdir()
        (g / sub / "f.txt").write_text("x")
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
    z1, d1 = release.build("_example-v0.0.1", tmp_path / "a", allow_example=True)
    z2, d2 = release.build("_example-v0.0.1", tmp_path / "b", allow_example=True)
    assert d1 == d2
    sha = (tmp_path / "a" / "_example-v0.0.1.zip.sha256").read_text()
    assert sha == f"{d1}  _example-v0.0.1.zip\n"
    names = zipfile.ZipFile(z1).namelist()
    assert "_example/SOURCES.yaml" in names and "_example/README.md" in names


def test_release_unknown_grammar():
    with pytest.raises(ValueError):
        release.build("nope-v1.0.0", "/nonexistent-unused")


@pytest.mark.parametrize("lic", ["", "cc-by-4.0", " CC-BY-4.0", "CC-BY-4.0 ", "GPL-2.0-only", "AGPL-3.0-only",
                                 "AGPL-3.0-or-later", "LGPL-3.0-only", "LGPL-2.1-or-later", "GFDL-1.3-only",
                                 "GFDL-1.3-or-later", "Some-Unlisted-1.0"])
def test_fail_closed_ids(lic):
    with pytest.raises(L.LicenceError):
        L.outgoing_licence([src(lic)])


def test_gpl2_or_later_is_gpl3():
    assert L.outgoing_licence([src("GPL-2.0-or-later")]) == L.GPL_3


def test_by_sa_3_alone_is_by_sa_4():
    assert L.outgoing_licence([src("CC-BY-SA-3.0")]) == L.CC_BY_SA_4


def test_by_sa_3_with_gpl_fails():
    with pytest.raises(L.LicenceError):
        L.outgoing_licence([src("CC-BY-SA-3.0"), src("GPL-3.0-only")])


def test_by_sa_4_with_gpl_is_gpl3():
    assert L.outgoing_licence([src("CC-BY-SA-4.0"), src("GPL-3.0-or-later")]) == L.GPL_3


def test_agpl_consulted_is_fine():
    assert L.outgoing_licence([src("AGPL-3.0-only", "consulted")]) == L.CC_BY_4


def test_missing_licence_fails_schema(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    d = yaml.safe_load((g / "SOURCES.yaml").read_text())
    d["sources"][0]["licence"] = ""
    (g / "SOURCES.yaml").write_text(yaml.safe_dump(d))
    assert any("schema" in e for e in check.check_grammar(g))


def test_missing_or_empty_project_and_guide_fail(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    check.check_grammar(g, write=True)
    (g / "project/f.txt").unlink()
    (g / "guide/f.txt").unlink()
    (g / "guide").rmdir()
    errs = check.check_grammar(g)
    assert any("project/" in e for e in errs) and any("guide/" in e for e in errs)


@pytest.mark.parametrize("text", ["CC BY 4.0", "Creative Commons Attribution 4.0 International Public License"])
def test_stub_licence_fails(tmp_path, monkeypatch, text):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    check.check_grammar(g, write=True)
    (g / "LICENSE").write_text(text)
    assert any("full" in e for e in check.check_grammar(g))


def test_wrong_full_licence_fails(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-SA-4.0")
    check.check_grammar(g, write=True)
    (g / "LICENSE").write_text(full_licence("CC-BY-4.0"))
    assert any("full" in e for e in check.check_grammar(g))


def test_readme_escapes_pipes():
    data = {"language": {"code": "xx", "name": "Xx"}, "outgoing_licence": "CC-BY-4.0",
            "sources": [{"name": "a|b", "url": "https://x.org", "licence": "CC-BY-4.0",
                         "use": "copied", "copied": "c|d"},
                        {"name": "e|f", "url": "https://x.org", "licence": "MIT", "use": "consulted"}]}
    out = readme_gen.render(data)
    assert "[a\\|b]" in out and "c\\|d" in out and "[e\\|f]" in out


def test_release_refuses_example_unless_dry_run(tmp_path):
    with pytest.raises(ValueError, match="example"):
        release.build("_example-v0.0.1", tmp_path)


@pytest.mark.parametrize("code, chosen, wanted", [
    ("xxx", "&lt;ActiveParser&gt;HC&lt;/ActiveParser&gt;", None),
    ("xxx", "&lt;ActiveParser&gt;XAmple&lt;/ActiveParser&gt;", "does not name HermitCrab"),
    ("xxx", "", "does not name HermitCrab"),
    ("tur", "", None),
    ("tur", "&lt;ActiveParser&gt;HC&lt;/ActiveParser&gt;", "remove it from NO_PARSER_SET"),
])
def test_project_must_name_hermitcrab(tmp_path, monkeypatch, code, chosen, wanted):
    monkeypatch.setattr(check, "NO_PARSER_SET", {"tur"})
    (tmp_path / code / "project").mkdir(parents=True)
    (tmp_path / code / "project" / f"{code}.fwdata").write_text(
        f"<ParserParameters>\n<Uni>&lt;ParserParameters&gt;{chosen}&lt;HC /&gt;&lt;/ParserParameters&gt;</Uni>\n"
        "</ParserParameters>", encoding="utf-8")
    errs = check.check_parser(tmp_path / code)
    assert not errs if wanted is None else len(errs) == 1 and wanted in errs[0]


def edit_sources(g, **changes):
    """Set each key of SOURCES.yaml, or drop it when the value is None."""
    d = yaml.safe_load((g / "SOURCES.yaml").read_text())
    for key, value in changes.items():
        d.pop(key, None)
        if value is not None:
            d[key] = value
    (g / "SOURCES.yaml").write_text(yaml.safe_dump(d))


@pytest.mark.parametrize("key", ["status", "owner"])
def test_status_and_owner_are_required(tmp_path, monkeypatch, key):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    edit_sources(g, **{key: None})
    assert any("schema" in e and repr(key) in e for e in check.check_grammar(g, write=True))


@pytest.mark.parametrize("status", ["Demo", "Reviewed", "Maintained"])
def test_the_three_statuses_pass(tmp_path, monkeypatch, status):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    edit_sources(g, status=status)
    assert check.check_grammar(g, write=True) == []


@pytest.mark.parametrize("changes", [{"status": "demo"}, {"status": "Draft"}, {"status": ""}, {"owner": ""},
                                     {"owner": "two words"}])
def test_other_statuses_and_owners_fail(tmp_path, monkeypatch, changes):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-4.0", "copied")], "CC-BY-4.0")
    edit_sources(g, **changes)
    assert any("schema" in e for e in check.check_grammar(g, write=True))


def test_unpublished_unknown_licence_passes_and_renders_notice(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-SA-4.0")
    edit_sources(g, published=False, outgoing_licence="unknown")
    (g / "LICENSE").write_text("Licence status: unknown pending verification of the original import.\n")
    assert check.check_grammar(g, write=True) == []
    assert check.check_grammar(g) == []
    readme = (g / "README.md").read_text()
    assert "unknown (not currently published; pending verification of the original import)" in readme
    assert "The rest of this grammar is under" not in readme


@pytest.mark.parametrize("published", [None, True])
def test_unknown_licence_requires_published_false(tmp_path, monkeypatch, published):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-SA-4.0")
    edit_sources(g, published=published, outgoing_licence="unknown")
    (g / "LICENSE").write_text("Licence status: unknown.\n")
    assert any("schema" in e for e in check.check_grammar(g, write=True))


@pytest.mark.parametrize("spdx", ["CC-BY-4.0", "CC-BY-SA-4.0", "GPL-3.0-only"])
def test_unknown_licence_rejects_full_public_licence_text(tmp_path, monkeypatch, spdx):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-SA-4.0")
    edit_sources(g, published=False, outgoing_licence="unknown")
    (g / "LICENSE").write_text(full_licence(spdx) + "\nunknown\n")
    errs = check.check_grammar(g, write=True)
    assert any("must not contain a full public licence text" in e for e in errs)


@pytest.mark.parametrize("content", ["", "   \n", "Pending review.\n"])
def test_unknown_licence_requires_unknown_notice(tmp_path, monkeypatch, content):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-SA-4.0")
    edit_sources(g, published=False, outgoing_licence="unknown")
    (g / "LICENSE").write_text(content)
    errs = check.check_grammar(g, write=True)
    assert any("LICENSE" in e for e in errs)


def test_unpublished_known_licence_still_checks_sources_and_license(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-4.0")
    edit_sources(g, published=False)
    errs = check.check_grammar(g, write=True)
    assert any("requires" in e or "require" in e for e in errs)


def test_release_refuses_unpublished_and_unknown_licence(tmp_path, monkeypatch):
    g = make_grammar(tmp_path, monkeypatch, [("CC-BY-SA-4.0", "copied")], "CC-BY-SA-4.0")
    monkeypatch.setattr(release, "ROOT", tmp_path)
    edit_sources(g, published=False)
    check.check_grammar(g, write=True)
    with pytest.raises(ValueError, match="published: false"):
        release.build("xx-v0.1.0", tmp_path / "dist")
    edit_sources(g, published=False, outgoing_licence="unknown")
    (g / "LICENSE").write_text("Licence status: unknown.\n")
    check.check_grammar(g, write=True)
    with pytest.raises(ValueError, match="published: false|unknown"):
        release.build("xx-v0.1.0", tmp_path / "dist")
    # Even if published were somehow omitted with outgoing_licence: unknown, release still refuses.
    edit_sources(g, published=None, outgoing_licence="unknown")
    with pytest.raises(ValueError, match="outgoing_licence: unknown"):
        release.build("xx-v0.1.0", tmp_path / "dist")


def test_release_refuses_ceb(tmp_path):
    with pytest.raises(ValueError, match="published: false"):
        release.build("ceb-v0.1.0", tmp_path / "dist")
