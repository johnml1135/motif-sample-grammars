"""tools/good_page.py on a small invented grammar: each criterion passes on it and fails when spoiled."""
import json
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
               '<rt class="RnGenericRec" guid="i"><Custom name="MotifIssueNumber"><Uni>1</Uni></Custom></rt>'],
        "ldml": ["xx", "en"],
        "status": "Demo",
        "source_url": "https://example.org/text/",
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
    write(root / "quality" / "corpora.json",
          {"corpora": [{"lang": "xx", "id": "text", "sourceMatch": ["example.org/text/"]}]})
    write(root / "results" / "xx.json", g["quality"])
    write(root / "snap" / "xx.json", g["snapshot"])
    fake = root / "pangloss"
    write(fake, FAKE_PANGLOSS.format(python=sys.executable, snapshot=str(root / "snap" / "xx.json")))
    fake.chmod(0o755)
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
    assert f"check {name}: FAIL xx" in out


@pytest.mark.parametrize("gloss, fault", [
    ("house", ""), ("", "empty"), ("/", "punctuation only"), ("= WORD, v", "cross-reference"),
    ("see OTHER", "cross-reference"), ("[no gloss] word", "placeholder"),
])
def test_gloss_faults(gloss, fault):
    assert good_page.gloss_fault(gloss) == fault


def test_a_variant_without_a_sense_relies_on_its_main_entry(tmp_path, capsys):
    g = invented()
    entries(g).append({"allomorphs": [{"forms": text("mot")}], "entryRefs": [{"kind": "variant"}]})
    assert check(build(tmp_path, g), "gloss", capsys)[0] == 0


def test_reporting_never_fails_and_marks_what_was_not_measured(tmp_path, capsys):
    g = invented()
    SPOIL["gloss"](g)
    build(tmp_path, g)
    run(["--repo", str(tmp_path), "--snapshots", str(tmp_path / "snap")])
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
