"""tools/good_page.py on a small invented grammar: each criterion passes on it and fails when spoiled."""
import json
import os
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import good_page  # noqa: E402

RULE = "11111111-1111-1111-1111-111111111111"
TEMPLATE = "22222222-2222-2222-2222-222222222222"

FAKE_PANGLOSS = """#!{python}
import pathlib, shutil, sys
args = sys.argv[1:]
out = pathlib.Path(args[args.index("--out") + 1])
if args[0] == "import":
    shutil.copy({snapshot!r}, out)
else:
    words = pathlib.Path(args[2]).read_text(encoding="utf-8").split("\\n")
    out.write_text("".join(f"{{i}}\\t{{w}}\\t1\\t{{'ok' if w != 'zzz' else 'none'}}\\t{{'a' if w != 'zzz' else '-'}}\\n"
                           for i, w in enumerate(words)), encoding="utf-8")
"""


def text(form):
    return [{"ws": "en", "form": form}]


def invented():
    """Everything a grammar needs to pass every criterion."""
    stem = {"lexemeMorphType": "stem", "allomorphs": [{"forms": text("mota")}],
            "senses": [{"gloss": text("house")}], "msas": [{"kind": "stem", "part_of_speech": "p"}]}
    suffix = {"lexemeMorphType": "suffix", "allomorphs": [{"forms": text("ku")}],
              "senses": [{"gloss": text("PL")}],
              "msas": [{"kind": "inflectional", "part_of_speech": "p", "slots": ["s"]}]}
    guide = f"""---
fwmd: 1
---
::: {{field=title}}
Sounds and spelling
:::
## Noun inflection
## Derivation
## Exceptions
## Sources
[mota]{{.v}} "house". See [the rule](/objects/{RULE}) and [the template](/objects/{TEMPLATE}).
"""
    return {
        "snapshot": {
            "schema": "pangloss.snapshot", "schemaVersion": 4,
            "project": {"vernacularWritingSystems": ["xx"], "analysisWritingSystems": ["en"]},
            "featureSystems": {"phonological": {"closedFeatures": [
                {"name": "voice", "values": [{"name": "+"}, {"name": "-"}]}]}},
            "phonology": {
                "phonemes": [{"name": "m", "features": {"values": [1]}}],
                "rules": [{"guid": RULE, "name": "final devoicing"}],
                "naturalClasses": [{"name": "Vowels"}]},
            "morphology": {
                "parserParameters": {"activeParser": "HC"},
                "partsOfSpeech": [{"affixTemplates": [{"guid": TEMPLATE, "name": "Noun"}],
                                   "affixSlots": [{"name": "Plural"}]}]},
            "lexicon": {"entries": [stem, suffix]},
        },
        "guide": guide,
        "rt": [f'<rt class="PhRule" guid="{RULE}"/>', f'<rt class="MoInflAffixTemplate" guid="{TEMPLATE}"/>',
               '<rt class="Text" guid="t"/>',
               '<rt class="RnResearchNbk" guid="n"><Records><objsur guid="i" t="o" /></Records></rt>',
               '<rt class="RnGenericRec" guid="i"><Custom name="MotifIssueNumber"><Uni>1</Uni></Custom></rt>'],
        "ldml": ["xx", "en"],
        "status": "Demo",
        "source_url": "https://example.org/text/",
        "corpora": [{"lang": "xx", "id": "text", "sourceMatch": ["example.org/text/"]}],
        "quality": {"groups": {"other": {"tokens": {"covered": 9, "total": 10}}},
                    "nonWords": {"accepted": 1, "total": 100}},
        "examples": {"xx": [{"word": "mota"}], "sentences": {"xx": [{"label": "Clean", "text": "Mota motaku."},
                                                                    {"label": "With typo", "text": "zzz"}]}},
    }


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content if isinstance(content, str) else json.dumps(content), encoding="utf-8")


def build(root, g):
    grammar = root / "grammars" / "xx"
    write(grammar / "project" / "xx.fwdata", "<languageproject>\n" + "\n".join(g["rt"]) + "\n</languageproject>\n")
    for ws in g["ldml"]:
        write(grammar / "project" / "WritingSystemStore" / f"{ws}.ldml", "")
    write(grammar / "guide" / "guide-xx.fwmd", g["guide"])
    write(grammar / "SOURCES.yaml", f"status: {g['status']}\nsources:\n  - url: {g['source_url']}\n")
    write(root / "site" / "examples.json", g["examples"])
    write(root / "quality" / "corpora.json", {"corpora": g["corpora"]})
    write(root / "results" / "xx.json", g["quality"])
    write(root / "snap" / "xx.json", g["snapshot"])
    fake = root / "pangloss"
    write(fake, FAKE_PANGLOSS.format(python=sys.executable, snapshot=str(root / "snap" / "xx.json")))
    fake.chmod(0o755)
    if os.name == "nt":  # Windows reads no shebang line.
        script, fake = fake, root / "pangloss.cmd"
        write(fake, f'@"{sys.executable}" "{script}" %*\n')
    return ["--repo", str(root), "--quality", str(root / "results"), "--pangloss", str(fake)]


def entries(g):
    return g["snapshot"]["lexicon"]["entries"]


def set_guide(old, new):
    def spoil(g):
        assert old in g["guide"]
        g["guide"] = g["guide"].replace(old, new)
    return spoil


SPOIL = {
    "demo_words": lambda g: g["examples"]["xx"].append({"word": "zzz"}),
    "coverage": lambda g: g["quality"]["groups"]["other"]["tokens"].update(covered=7),
    "nonwords": lambda g: g["quality"]["nonWords"].update(accepted=6),
    "texts_related": lambda g: g.update(source_url="https://example.org/other/"),
    "guide_links_rules": set_guide(TEMPLATE, RULE),
    "guide_topics": set_guide("## Exceptions", "## Other"),
    "guide_examples": set_guide('[mota]{.v} "house".', "[mota]{.v}."),
    "guide_words_marked": set_guide("[mota]{.v}", "*mota*"),
    "guide_plain": set_guide("## Sources", "## Sources\nThe oracle agreed."),
    "guide_decision_records": set_guide("---\nfwmd: 1\n---\n", "---\nfwmd: 1\nposition: 2\n---\n::: {field=title}\nMore\n:::\n"
                                        "---\nfwmd: 1\nposition: 1\n---\n::: {field=title}\nDecision records\n:::\n"
                                        "---\nfwmd: 1\nposition: 0\n---\n"),
    "guide_review_claims": set_guide("## Sources", "## Sources\nThis was checked by a person."),
    "guide_links_resolve": set_guide("## Sources", "## Sources\n[gone](/objects/99999999-9999-9999-9999-999999999999)"),
    "names": lambda g: g["snapshot"]["phonology"]["rules"][0].update(name="R2 cases"),
    "features_linguistic": lambda g: g["snapshot"]["featureSystems"]["phonological"]["closedFeatures"][0]["values"]
    .append({"name": "saved and imported 1"}),
    "features_or_reason": lambda g: g["snapshot"]["phonology"]["phonemes"].append({"name": "a"}),
    "gloss": lambda g: entries(g)[0]["senses"][0].update(gloss=text("")),
    "pos": lambda g: entries(g)[0]["msas"][0].pop("part_of_speech"),
    "affix": lambda g: entries(g)[1]["msas"][0].pop("slots"),
    "issues": lambda g: g["rt"].pop(),
    "opens": lambda g: g["snapshot"]["morphology"]["parserParameters"].update(activeParser="XAmple"),
    "texts": lambda g: g["rt"].pop(2),
}


def run(args, *extra):
    sys.argv = ["good_page.py", *args, *extra]
    good_page.main()


def check(args, name, capsys):
    with pytest.raises(SystemExit) as stop:
        run(args, "--check", name, "xx")
    return stop.value.code, capsys.readouterr().out


def test_every_criterion_has_a_spoiled_case():
    assert sorted(SPOIL) == sorted(c[0] for c in good_page.CRITERIA)


@pytest.mark.parametrize("name", sorted(SPOIL))
def test_criterion_passes_then_fails(name, tmp_path, capsys):
    assert check(build(tmp_path / "good", invented()), name, capsys)[0] == 0
    spoiled = invented()
    SPOIL[name](spoiled)
    code, out = check(build(tmp_path / "bad", spoiled), name, capsys)
    assert code == 1
    assert f"check {name}: not met: xx" in out


HELD_OUT = {"lang": "xx", "id": "unseen", "group": "heldout", "sourceMatch": ["example.org/unseen/"]}


def test_a_held_out_set_is_not_looked_for_in_sources(tmp_path, capsys):
    g = invented()
    g["corpora"].append(HELD_OUT)
    assert check(build(tmp_path, g), "texts_related", capsys)[0] == 0


@pytest.mark.parametrize("corpora", [
    [{"lang": "xx", "id": "other", "group": "other", "sourceMatch": ["example.org/other/"]}, HELD_OUT],
    [HELD_OUT],
], ids=["an unlisted measured text", "held-out sets only"])
def test_a_held_out_set_does_not_stand_in_for_a_listed_text(corpora, tmp_path, capsys):
    g = invented()
    g["corpora"] = corpora
    code, out = check(build(tmp_path, g), "texts_related", capsys)
    assert code == 1
    assert "check texts_related: not met: xx" in out


@pytest.mark.parametrize("gloss, fault", [
    ("house", ""), ("", "empty"), ("/", "punctuation only"), ("= WORD, v", "cross-reference"),
    ("see OTHER", "cross-reference"), ("[no gloss] word", "placeholder"),
])
def test_gloss_faults(gloss, fault):
    assert good_page.gloss_fault(gloss) == fault


def test_a_variant_without_a_sense_relies_on_its_main_entry(tmp_path, capsys):
    g = invented()
    entries(g).append({"lexemeMorphType": "stem", "allomorphs": [{"forms": text("mot")}], "senses": [], "msas": [],
                       "entryRefs": [{"kind": "variant"}]})
    assert check(build(tmp_path, g), "gloss", capsys)[0] == 0


def record(title, guid, position, parent=""):
    return (f'---\nrecord: "/lists/GDR/GDR-{position}"\nguid: {guid}\nparent: "{parent}"\nposition: {position}\n---\n'
            f"::: {{field=title}}\n{title}\n:::\n")


@pytest.mark.parametrize("records, met", [
    ([("Sounds", "a", 1)], True),
    ([("Sounds", "a", 1), (" decision RECORDS ", "b", 2)], True),
    # File order says nothing: position does.
    ([("Decision records", "b", 2), ("Sounds", "a", 1)], True),
    # What is under it, or under another section, is not a top-level section.
    ([("Sounds", "a", 1), ("Decision records", "b", 2), ("One choice", "c", 9, "b")], True),
    ([("Sounds", "a", 1), ("Decision records", "c", 1, "a"), ("Words", "b", 2)], True),
    ([("Decision records", "b", 1), ("Sounds", "a", 2)], False),
    ([("Decision records", "a", 1), ("Decision records", "b", 2)], False),
    # A section number may stand before the title, escaped as a Guide writes it.
    *[([(f"{n} Decision records", "b", 1), ("Sounds", "a", 2)], False) for n in ("10\\.", "10.", "10", "10.2", "10)", "10\\)")],
    ([("Sounds", "a", 1), ("10\\. Decision records", "b", 2)], True),
    ([("Decision records", "a", 1), ("10\\. decision records", "b", 2)], False),
    # A near miss is another section, so its place does not matter.
    ([("Decision records of 2025", "b", 1), ("Sounds", "a", 2)], True),
    ([("Old decision records", "b", 1), ("Sounds", "a", 2)], True),
])
def test_decision_records_are_one_section_and_the_last(records, met, tmp_path, capsys):
    g = invented()
    g["guide"] = "".join(record(*r) for r in records)
    assert check(build(tmp_path, g), "guide_decision_records", capsys)[0] == (0 if met else 1)


TITLES = json.loads((Path(__file__).resolve().parent.parent / "site/test/fixtures/decision-titles.json")
                    .read_text(encoding="utf-8"))


@pytest.mark.parametrize("field, title, matches",
                         [(*case, kind == "match") for kind in ("match", "miss") for case in TITLES[kind]])
def test_a_title_is_read_as_the_site_reads_it(field, title, matches, tmp_path, capsys):
    g = invented()
    # First of two, so the check fails exactly when the title is the one looked for.
    g["guide"] = (f"---\nfwmd: 1\nposition: 1\n---\n::: {field}\n{title}\n:::\n"
                  + record("Sounds", "a", 2))
    assert check(build(tmp_path, g), "guide_decision_records", capsys)[0] == (1 if matches else 0)


@pytest.mark.parametrize("position, met", [("null", False), ("~", False), ("", False), ("1 # note", False),
                                           ('"1"', False), ("first", False), ("3 # note", True)])
def test_a_position_the_site_accepts_is_measured(position, met, tmp_path, capsys):
    g = invented()
    g["guide"] = (f"---\nfwmd: 1\nposition: {position}\n---\n::: {{field=title}}\nDecision records\n:::\n"
                  + record("Sounds", "a", 2))
    assert check(build(tmp_path, g), "guide_decision_records", capsys)[0] == (0 if met else 1)


def test_reporting_never_fails_and_marks_what_was_not_measured(tmp_path, capsys):
    g = invented()
    SPOIL["gloss"](g)
    build(tmp_path, g)
    with pytest.raises(SystemExit) as stop:
        run(["--repo", str(tmp_path), "--snapshots", str(tmp_path / "snap")])
    assert stop.value.code == 0
    out = capsys.readouterr().out
    assert "| every entry has a meaningful gloss | Lexicon | must | NO 1/2 |" in out
    assert "| at most 5% of made-up non-words accepted | Quality | better | n/m |" in out


OBJECT = "/objects/11111111-1111-1111-1111-111111111111"


@pytest.mark.parametrize("marked", [
    "[mota]{.v}",
    f"[mota]({OBJECT}){{.v tool=lexiconEdit}}",
    f"[mota]({OBJECT}){{tool=lexiconEdit bold=on .v italic=on}}",
    f"[mota]({OBJECT}){{.name .v}}",
    "[mota](https://example.org/a_(b)_[c]){italic=on .v}",
    "[mota](https://example.org/a_(b_(c))){.v}",
])
def test_a_marked_word_counts_with_or_without_a_link(marked):
    assert len(re.findall(good_page.MARKED, f"Say {marked} now.")) == 1


@pytest.mark.parametrize("unmarked", [
    f"[R1]({OBJECT}){{tool=PhonologicalRuleEdit}}",
    "`R1` and {.v} alone",
    "[house]{.a}",
    f"[house]({OBJECT}){{.vx tool=lexiconEdit}}",
    "[house](https://example.org/a.v){lang=en}",
    "[mota](https://example.org/x) then {.v}",
])
def test_a_rule_code_or_another_writing_system_does_not_count(unmarked):
    assert re.findall(good_page.MARKED, f"Say {unmarked} now.") == []


def ready(root, g, *extra):
    """Arguments that measure from the ready snapshot, with no pangloss."""
    build(root, g)
    return ["--repo", str(root), "--snapshots", str(root / "snap"), *extra]


def unmeasured(args, name, capsys, lang="xx"):
    with pytest.raises(SystemExit) as stop:
        run(args, "--check", name, lang)
    assert stop.value.code == 2
    out = capsys.readouterr().out
    assert f"check {name}: could not measure: {lang}" in out
    assert f"check {name}: met" not in out
    return out


@pytest.mark.parametrize("name", ["gloss", "affix", "issues", "opens"])
def test_no_grammar_is_not_a_pass(name, tmp_path, capsys):
    (tmp_path / "grammars" / "x").mkdir(parents=True)
    with pytest.raises(SystemExit) as stop:
        run(["--repo", str(tmp_path)], "--check", name)
    assert stop.value.code == 2
    assert "no grammar found" in capsys.readouterr().out


def test_an_unknown_language_is_not_a_pass(tmp_path, capsys):
    args = build(tmp_path, invented())
    assert "unknown language" in unmeasured(args, "gloss", capsys, lang="zz")


@pytest.mark.parametrize("path", [
    ("featureSystems", "phonological", "closedFeatures"),
    ("morphology", "partsOfSpeech"),
    ("morphology", "parserParameters", "activeParser"),
    ("lexicon", "entries", 1, "lexemeMorphType"),
])
def test_an_absent_snapshot_field_is_not_a_pass(path, tmp_path, capsys):
    g = invented()
    at = g["snapshot"]
    for key in path[:-1]:
        at = at[key]
    del at[path[-1]]
    assert f"lacks the field '{path[-1]}'" in unmeasured(build(tmp_path, g), "opens", capsys)


@pytest.mark.parametrize("key, rt", [("affixTemplates", "MoInflAffixTemplate"), ("affixSlots", "MoInflAffixSlot")])
def test_a_renamed_field_that_may_be_omitted_is_not_a_pass(key, rt, tmp_path, capsys):
    g = invented()
    pos = g["snapshot"]["morphology"]["partsOfSpeech"][0]
    pos["renamed"] = pos.pop(key)
    g["rt"].append(f'<rt class="{rt}" guid="extra"/>')
    assert "and the snapshot none" in unmeasured(build(tmp_path, g), "names", capsys)


def test_none_in_the_grammar_is_met_and_said(tmp_path, capsys):
    args = build(tmp_path, invented())
    code, out = check(args, "features_linguistic", capsys)
    assert code == 0 and "read the list" in out and "voice (2 values)" in out
    g = invented()
    g["snapshot"]["featureSystems"]["phonological"]["closedFeatures"] = []
    code, out = check(build(tmp_path / "none", g), "features_linguistic", capsys)
    assert code == 0 and "none in this grammar" in out


def test_another_snapshot_version_is_not_a_pass(tmp_path, capsys):
    g = invented()
    g["snapshot"]["schemaVersion"] = 5
    assert "version 4" in unmeasured(build(tmp_path, g), "gloss", capsys)


def test_a_snapshot_older_than_the_project_is_refused(tmp_path, capsys):
    args = ready(tmp_path, invented())
    os.utime(tmp_path / "snap" / "xx.json", (1000, 1000))
    out = unmeasured(args, "gloss", capsys)
    assert "stale snapshot" in out and "pangloss import" in out


def test_a_snapshot_of_other_objects_is_refused_whatever_its_time(tmp_path, capsys):
    g = invented()
    g["snapshot"]["conversionProvenance"] = {"sourceCensus": {"classOccurrences": {"LexEntry": 1}}}
    assert "stale snapshot" in unmeasured(ready(tmp_path, g), "gloss", capsys)


def test_a_guide_with_no_record_is_not_a_pass(tmp_path, capsys):
    g = invented()
    g["guide"] = "A guide in another shape.\n"
    assert "no record found" in unmeasured(build(tmp_path, g), "guide_plain", capsys)


@pytest.mark.parametrize("name, reason", [
    ("demo_words", "pass --pangloss"), ("coverage", "pass --quality"), ("nonwords", "pass --quality"),
])
def test_what_needs_more_input_says_so(name, reason, tmp_path, capsys):
    assert reason in unmeasured(ready(tmp_path, invented()), name, capsys)


def test_an_issue_outside_the_notebook_is_not_counted(tmp_path, capsys):
    g = invented()
    g["rt"] = [r for r in g["rt"] if "RnResearchNbk" not in r]
    assert check(build(tmp_path, g), "issues", capsys)[0] == 1
