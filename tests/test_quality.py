import gzip
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import quality as Q  # noqa: E402
import wordlists as W  # noqa: E402


def make_root(tmp_path):
    (tmp_path / "grammars" / "xx" / "project").mkdir(parents=True)
    (tmp_path / "grammars" / "xx" / "project" / "xx.fwdata").write_text("grammar", encoding="utf-8")
    (tmp_path / "quality" / "wordlists").mkdir(parents=True)
    corpora = [{"id": "a", "lang": "xx", "group": "nt"}]
    (tmp_path / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    (tmp_path / "quality" / "wordlists" / "a.tsv.gz").write_bytes(gzip.compress(b"word\t1\n", mtime=0))
    (tmp_path / "tools").mkdir()
    (tmp_path / "tools" / "quality.py").write_text("script", encoding="utf-8")
    (tmp_path / "tools" / "measuring.py").write_text("layout", encoding="utf-8")
    return tmp_path


def key(root, version="v1.0.0"):
    return Q.cache_key("xx", Q.inputs_of("xx", version, root))


def test_key_is_stable_and_ignores_the_v_of_the_version(tmp_path):
    root = make_root(tmp_path)
    assert key(root) == key(root) == key(root, "1.0.0")
    assert key(root, "v1.0.1") != key(root)


@pytest.mark.parametrize("changed", [
    "grammars/xx/project/xx.fwdata", "grammars/xx/project/extra.ldml",
    "quality/wordlists/a.tsv.gz", "tools/quality.py", "tools/measuring.py",
])
def test_key_changes_with_each_input(tmp_path, changed):
    root = make_root(tmp_path)
    before = key(root)
    (root / changed).write_bytes(b"other")
    assert key(root) != before


def test_non_words_are_repeatable_and_not_listed():
    words = ["kitabu", "vitabu", "mtoto", "watoto", "Nyumba", "safari"]
    made = Q.non_words(words, count=50)
    assert made == Q.non_words(list(reversed(words)), count=50)
    assert len(made) == len(set(made)) == 50
    assert not {w.lower() for w in made} & {w.lower() for w in words}


def test_edits_keep_a_mark_with_its_letter():
    assert Q.clusters("e\u0301a") == ["e\u0301", "a"]


@pytest.mark.parametrize("result, expected", [
    ({"status": "accepted"}, "accepted"),
    ({"status": "misspelled"}, "rejected"),
    ({"status": "incomplete", "limits": ["timed_out"]}, "timedOut"),
    ({"status": "incomplete", "limits": ["capture_capped"]}, "capped"),
    ({"status": "incomplete", "limits": ["invalid_shape"]}, "skipped"),
])
def test_outcomes(result, expected):
    assert Q.outcome(result) == expected


def test_an_unjudged_word_fails_the_measurement():
    with pytest.raises(SystemExit):
        Q.outcome({"status": "unknown-language"})


def test_tally_counts_distinct_and_running_words():
    row = Q.tally({"a": 3, "b": 1, "c": 1}, {"a": "accepted", "b": "rejected", "c": "capped"})
    assert row["types"] == {"covered": 1, "total": 3}
    assert row["tokens"] == {"covered": 3, "total": 5}
    assert (row["capped"], row["timedOut"], row["skipped"]) == (1, 0, 0)


def test_tokens_keep_inner_apostrophes_and_hyphens_only():
    assert list(W.tokens("'Ng'ombe' wa-pili - 12a, b.")) == ["Ng'ombe", "wa-pili", "a", "b"]


def test_every_listed_corpus_has_its_committed_list():
    root = Path(__file__).resolve().parent.parent
    for lang_dir in (root / "grammars").iterdir():
        for corpus in Q.corpora_of(lang_dir.name):
            assert Q.list_path(corpus).is_file(), corpus["id"]
            assert Q.read_list(Q.list_path(corpus))


class FakePangloss:
    """Stands in for the pangloss binary: accepts the words in `accepts` and records what it was asked.

    A loaded added stem makes the words listed for it in `unlocks` accepted too, unless it is in `refuses`.
    """

    def __init__(self, accepts, drop=0, returncode=0, extra=None, unlocks=None, refuses=(), statuses=None,
                 suggestions=None, roots=(), crash_on=None):
        self.accepts, self.drop, self.returncode, self.extra = set(accepts), drop, returncode, extra
        self.unlocks, self.refuses, self.statuses = unlocks or {}, set(refuses), statuses or {}
        self.suggestions, self.roots, self.crash_on = suggestions or {}, list(roots), crash_on
        self.suggested = []
        self.commands, self.requests, self.asked = [], [], []

    def __call__(self, args, input=None, **kwargs):
        if args[1:] == ["--version"]:
            return subprocess.CompletedProcess(args, 0, "pangloss 1.0.0\nbuild x\n", "")
        self.commands.append(args[1:])
        lines = [json.dumps({"type": "ready"})]
        accepts = set(self.accepts)
        stems = []
        if self.crash_on and self.crash_on in input:
            return subprocess.CompletedProcess(args, 1, "", f"panicked at {self.crash_on}")
        for line in input.splitlines():
            request = json.loads(line)
            if request["op"] == "inventory":
                lines.append(json.dumps({"type": "result", "id": request["id"], "stemClasses": CLASSES}))
                continue
            if request["op"] == "lexiconSearch":
                rows = [r for r in self.roots if r["form"] == request["query"]]
                lines.append(json.dumps({"type": "result", "id": request["id"], "rows": rows}))
                continue
            if request["op"] == "suggest":
                self.suggested.append((request["word"], bool(stems), request))
                found = self.suggestions.get((request["word"], bool(stems)), self.suggestions.get(request["word"], []))
                group = found if isinstance(found, dict) else {
                    "complete": True, "suggestions": [{"word": w, "kind": k} for w, k in found]}
                lines.append(json.dumps({"type": "result", "id": request["id"], "results": [group]}))
                continue
            if request["op"] == "lexicon":
                entries = request["document"]["entries"]
                bad = [e for e in entries if e["stem"] in self.refuses]
                stems = [e["stem"] for e in entries if e not in bad]
                accepts.update(w for stem in stems for w in self.unlocks.get(stem, ()))
                lines.append(json.dumps({
                    "type": "result", "id": request["id"], "inactiveEntries": [e["id"] for e in bad],
                    "inactive": [{"id": e["id"], "stem": e["stem"], "diagnostics": ["invalidShape"]} for e in bad],
                    "supersededEntries": [],
                }))
                continue
            self.requests.append(request)
            self.asked.append(([c["word"] for c in request["checks"]], bool(stems)))
            results = [self.statuses.get(c["word"], {"status": "accepted" if c["word"] in accepts else "misspelled"})
                       for c in request["checks"]]
            lines.append(json.dumps({"type": "result", "id": request["id"], "results": results[self.drop:]}))
        if self.extra and (self.extra.get("id") != "lexicon" or '"op": "lexicon"' in input):
            lines.append(json.dumps(self.extra))
        return subprocess.CompletedProcess(args, self.returncode, "\n".join(lines) + "\n", "")


def make_measured_root(tmp_path):
    root = make_root(tmp_path)
    lists = {"a": ("nt", "shared\t3\nfirst\t1\n"), "b": ("nt", "shared\t2\n"), "c": ("other", "apart\t5\n")}
    corpora = [{"id": i, "lang": "xx", "group": group} for i, (group, _) in lists.items()]
    (root / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    for i, (_, text) in lists.items():
        (root / "quality" / "wordlists" / f"{i}.tsv.gz").write_bytes(gzip.compress(text.encode(), mtime=0))
    return root


def run_measure(monkeypatch, tmp_path, fake):
    monkeypatch.setattr(Q.subprocess, "run", fake)
    return Q.measure("xx", "pangloss", "v1.0.0", make_measured_root(tmp_path), jobs=2)


def test_measure_sums_running_words_within_a_group_only(monkeypatch, tmp_path):
    result = run_measure(monkeypatch, tmp_path, FakePangloss(["shared", "apart"]))
    assert result["groups"]["nt"]["tokens"] == {"covered": 5, "total": 6}
    assert result["groups"]["nt"]["types"] == {"covered": 1, "total": 2}
    assert result["groups"]["other"]["tokens"] == {"covered": 5, "total": 5}
    assert result["groups"]["other"]["types"] == {"covered": 1, "total": 1}
    assert [s["tokens"]["total"] for s in result["sources"]] == [4, 2, 5]


def test_measure_asks_without_the_guesser_under_the_sites_case_policy(monkeypatch, tmp_path):
    fake = FakePangloss([])
    run_measure(monkeypatch, tmp_path, fake)
    assert fake.commands and all("--guess=false" in command for command in fake.commands)
    assert fake.requests and all(r["casePolicy"] == "written-then-lower" for r in fake.requests)
    worker = Path(__file__).resolve().parent.parent / "site" / "assets" / "pangloss-worker.js"
    assert f"casePolicy: '{fake.requests[0]['casePolicy']}'" in worker.read_text(encoding="utf-8")


@pytest.mark.parametrize("fault", [
    {"drop": 1},
    {"returncode": 1},
    {"extra": {"type": "error", "message": "no"}},
])
def test_measure_fails_on_a_bad_serve_run(monkeypatch, tmp_path, fault):
    with pytest.raises(SystemExit):
        run_measure(monkeypatch, tmp_path, FakePangloss([], **fault))


@pytest.mark.parametrize("name, keep", [(None, True), ("capped", False), ("timedOut", False)])
def test_only_a_fully_decided_result_is_cacheable(name, keep):
    row = {"capped": 0, "timedOut": 0, "skipped": 3}
    if name:
        row[name] = 1
    assert Q.cacheable({"sources": [row]}) is keep


def test_a_source_with_another_checksum_is_refused(tmp_path):
    url = "https://example.org/text"
    (tmp_path / hashlib.sha256(url.encode()).hexdigest()[:16]).write_bytes(b"words")
    assert W.fetch(url, tmp_path, hashlib.sha256(b"words").hexdigest()) == b"words"
    with pytest.raises(SystemExit):
        W.fetch(url, tmp_path, hashlib.sha256(b"other").hexdigest())


CLASSES = [{"id": "sig_n", "pos": {"id": "pos-n", "label": "n"}, "mpr": [{"id": "g9", "label": "G9"}]},
           {"id": "sig_v", "pos": {"id": "pos-v", "label": "v"}, "mpr": []}]


def eid(number):
    return f"pgl_{number:021d}A"


def entry(number, stem, gloss="", signature="sig_n"):
    return {"id": eid(number), "stem": stem, "gloss": gloss, "signatures": [signature], "dateCreated": "d",
            "dateModified": "d", "authority": "supplied", "state": "active"}


def document(*entries, signatures=CLASSES):
    return {"schemaVersion": 2, "grammarName": "xx", "sourceGrammarFingerprint": "", "glossLanguage": "en",
            "signatures": list(signatures), "entries": list(entries)}


# Two entries share a gloss and class; the judged file makes another two one word.
STEMS = document(entry(1, "mu", "thing"), entry(2, "wa", "thing"), entry(3, "lim", "farm", "sig_v"),
                 entry(4, "lima", "farm", "sig_v"))
UNLOCKS = {"mu": ["held-one"], "lim": ["held-two"]}
JUDGED = {"judgedBy": "AI", "notValid": [{"word": "held-typo", "reason": "a typing error"}],
          "sameWord": [[eid(3), eid(4)]]}
HELD_WORDS = {"held-known": 4, "held-one": 3, "held-two": 2, "held-three": 1, "held-typo": 10, "shared": 1}


def write_held_list(root, words, tokeniser=Q.M.TOKENISER, aside=0):
    text = f"# h\ttokeniser={tokeniser}\tsetAside={aside}\n" + "".join(f"{w}\t{n}\n" for w, n in words.items())
    (root / "quality" / "wordlists" / "h.tsv.gz").write_bytes(gzip.compress(text.encode(), mtime=0))


def make_held_root(tmp_path, stems=STEMS, judged=JUDGED, words=HELD_WORDS, **listed):
    root = make_measured_root(tmp_path)
    corpora = json.loads((root / "quality" / "corpora.json").read_text())["corpora"]
    corpora.append({"id": "h", "lang": "xx", "group": "heldout", "title": "T", "attribution": "A",
                    "licence": "L", "licenceUrl": "u", "sourceMatch": ["x"]})
    (root / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    write_held_list(root, words, **listed)
    (root / "quality" / "added-stems").mkdir()
    for name, data in (("h.roots.json", stems), ("h.judged.json", judged)):
        if data is not None:
            text = data if isinstance(data, str) else json.dumps(data)
            (root / "quality" / "added-stems" / name).write_text(text, encoding="utf-8")
    return root


def measure_held(monkeypatch, root, **fake):
    fake = FakePangloss(["held-known", "shared"], **{"unlocks": UNLOCKS, **fake})
    monkeypatch.setattr(Q.subprocess, "run", fake)
    return Q.measure("xx", "pangloss", "v1.0.0", root, jobs=2), fake


def test_a_measuring_text_is_measured_before_and_after_its_stems(monkeypatch, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path, aside=6))
    [held] = result["heldOut"]
    # The word judged not valid leaves both denominators, by running and by distinct words.
    assert held["before"]["tokens"] == {"covered": 5, "total": 11}
    assert held["after"]["tokens"] == {"covered": 10, "total": 11}
    assert held["before"]["types"] == {"covered": 2, "total": 5}
    assert held["after"]["types"] == {"covered": 4, "total": 5}
    assert held["excluded"] == {"types": 1, "tokens": 10}
    assert (held["judgedBy"], held["setAside"]) == ("AI", 6)


def test_each_entry_is_a_word_unless_the_judged_file_joins_them(monkeypatch, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    assert result["heldOut"][0]["stemsAdded"] == 3


def test_a_stem_the_grammar_has_is_counted_apart(monkeypatch, tmp_path):
    roots = [{"kind": "root", "form": "mu", "category": "n", "features": ["gen:9", "G9"]},
             {"kind": "root", "form": "wa", "category": "v", "features": []},  # another part of speech
             {"kind": "root", "form": "lim", "category": "v", "features": []},
             {"kind": "prefix", "form": "lima", "category": "v", "features": []}]
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path), roots=roots)
    held = result["heldOut"][0]
    # "mu" and "lim" are there already; "lima" still makes its word one that is added.
    assert (held["stemsAdded"], held["alreadyInGrammar"]) == (2, 2)


def fixes(monkeypatch, tmp_path, suggestions, judged=JUDGED, **fake):
    words = {**HELD_WORDS, "guzel": 5}
    result, used = measure_held(monkeypatch, make_held_root(tmp_path, words=words, judged=judged),
                                suggestions=suggestions, **fake)
    return result, result["heldOut"][0]["before"], used


def test_a_word_with_one_spelling_fix_counts_as_parsed(monkeypatch, tmp_path):
    result, row, used = fixes(monkeypatch, tmp_path, {"guzel": [("g\u00fczel", "diacritic")],
                                                      "apart": [("apar\u00fe", "diacritic")]})
    assert row["tokens"] == {"covered": 10, "total": 16}
    assert row["fixed"] == {"types": 1, "tokens": 5}
    assert (row["ambiguous"], row["incomplete"]) == (0, 0)
    # Only words the text's pass turned down are asked, without edits and with bounds.
    asked = [(word, request) for word, _, request in used.suggested]
    assert {w for w, _ in asked} == {"held-one", "held-two", "held-three", "guzel"}
    assert all(r["maxEdits"] == 0 and r["timeoutMs"] <= 10000 and r["maxSuggestions"] <= 50 for _, r in asked)
    assert "fixed" not in result["sources"][0] and result["sources"][2]["tokens"]["covered"] == 0


@pytest.mark.parametrize("answer, ambiguous, incomplete, cached", [
    ([("olmu\u015f", "diacritic"), ("\u00f6lm\u00fc\u015f", "diacritic")], 1, 0, True),
    ({"complete": False, "stopReason": "deadline", "suggestions": [{"word": "x", "kind": "diacritic"}]}, 0, 1, False),
    ({"complete": True, "limits": ["diacritic_variants_capped"], "suggestions": []}, 0, 1, True),
    ([("x", "edit")], 0, 0, True),
    ([], 0, 0, True),
])
def test_only_a_single_complete_fix_counts(monkeypatch, tmp_path, answer, ambiguous, incomplete, cached):
    result, row, _ = fixes(monkeypatch, tmp_path, {"guzel": answer})
    assert row["tokens"]["covered"] == 5 and row["fixed"] == {"types": 0, "tokens": 0}
    assert (row["ambiguous"], row["incomplete"]) == (ambiguous, incomplete)
    assert Q.cacheable(result) is cached


def test_a_listed_wrong_fix_leaves_the_word_valid_and_not_parsed(monkeypatch, tmp_path):
    judged = {**JUDGED, "wrongFixes": [{"word": "guzel", "fix": "g\u00fczel", "reason": "another word"}]}
    _, row, _ = fixes(monkeypatch, tmp_path, {"guzel": [("g\u00fczel", "diacritic")]}, judged=judged)
    assert row["tokens"] == {"covered": 5, "total": 16}
    assert (row["fixed"]["types"], row["wrongFixes"]) == (0, 1)


def test_with_stems_a_fix_can_become_ambiguous(monkeypatch, tmp_path):
    one = [("g\u00fczel", "diacritic")]
    result, _, _ = fixes(monkeypatch, tmp_path, {("guzel", False): one, ("guzel", True): one + [("x", "diacritic")]})
    held = result["heldOut"][0]
    assert (held["before"]["fixed"]["types"], held["after"]["fixed"]["types"]) == (1, 0)
    assert held["after"]["ambiguous"] == 1


@pytest.mark.parametrize("word, status", [
    ("held-nyuma-mbele", {"status": "incomplete", "limits": ["invalid_shape"]}),
    ("held-\u03bbugha", {"status": "other-script"}),
    ("held-\u0430na", {"status": "wrong-script"}),
    ("held-etc", {"status": "ignored"}),
])
def test_a_word_the_engine_passes_over_stays_in_the_total(monkeypatch, tmp_path, word, status):
    root = make_held_root(tmp_path, words={**HELD_WORDS, word: 7})
    result, _ = measure_held(monkeypatch, root, statuses={word: status})
    [held] = result["heldOut"]
    for row, covered in ((held["before"], 5), (held["after"], 10)):
        assert row["tokens"] == {"covered": covered, "total": 18}
        assert row["types"]["total"] == 6
        assert row["skipped"] == 1


def test_added_stems_and_measuring_words_reach_no_other_figure(monkeypatch, tmp_path):
    unlocks = {"mu": ["held-one", "first", "apart"]}
    suggestions = {"first": [("firs\u0163", "diacritic")]}
    with_held, fake = measure_held(monkeypatch, make_held_root(tmp_path / "with"), unlocks=unlocks,
                                   suggestions=suggestions)
    monkeypatch.setattr(Q.subprocess, "run", FakePangloss(["held-known", "shared"], unlocks=unlocks,
                                                          suggestions=suggestions))
    without = Q.measure("xx", "pangloss", "v1.0.0", make_measured_root(tmp_path / "without"), jobs=2)
    for name in ("sources", "groups", "nonWords"):
        assert with_held[name] == without[name]
    assert "heldOut" not in without
    loaded = [words for words, stems in fake.asked if stems]
    assert loaded and all(w.startswith("held-") or w == "shared" for words in loaded for w in words)


BAD = {
    "refused": ({}, {"refuses": ["wa"]}, "PanGloss cannot use 1 added stems (invalidShape 1)"),
    "document": ({}, {"extra": {"type": "error", "id": "lexicon", "code": "lexicon_invalid",
                                "message": "held-one"}}, "PanGloss refused the list of added stems (lexicon_invalid)"),
    "missing": ({"stems": None}, {}, "the list of added stems is missing"),
    "not json": ({"stems": "held-one {"}, {}, "cannot be read as JSON"),
    "unmapped": ({"stems": document(entry(1, "held-one", signature="sig_x"))}, {}, "entry 1 of"),
    "class": ({"stems": document(entry(1, "mu"), signatures=[
        {"id": "sig_n", "pos": {"id": "gone", "label": "n"}, "mpr": []}]), "judged": None}, {}, "1 classes"),
    "unsigned": ({"judged": {"notValid": JUDGED["notValid"]}}, {}, "judgedBy"),
    "bad word": ({"judged": {"judgedBy": "AI", "notValid": [{"word": "held-absent", "reason": "x"}]}}, {},
                 "notValid item 1"),
    "bad fix": ({"judged": {"judgedBy": "AI", "wrongFixes": [{"word": "held-one", "fix": "x"}]}}, {},
                "wrongFixes item 1"),
    "bad group": ({"judged": {"judgedBy": "AI", "sameWord": [[eid(1), "held-one"]]}}, {}, "sameWord item 1"),
    "typo": ({"judged": {"judgedBy": "AI", "wrongfixes": []}}, {}, "a field it may not have"),
    "old list": ({"tokeniser": "letters-and-marks-1"}, {}, "rule for measuring texts"),
    "crash": ({}, {"crash_on": "held-two"}, "the engine did not complete the measurement"),
}


@pytest.mark.parametrize("name", BAD)
def test_a_bad_measuring_text_loses_only_its_pair_and_names_no_word(monkeypatch, capsys, tmp_path, name):
    files, fake, why = BAD[name]
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path, **files), **fake)
    [held] = result["heldOut"]
    assert set(held) == {"id", "notMeasured"} and why in held["notMeasured"]
    assert result["groups"]["nt"]["tokens"]["total"] == 6 and len(result["sources"]) == 3
    assert not Q.cacheable(result)
    said = capsys.readouterr()
    assert "held-" not in json.dumps(result) + said.out + said.err


def test_no_word_of_a_measuring_text_reaches_the_result_or_the_log(monkeypatch, capsys, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    said = capsys.readouterr()
    assert "held-" not in json.dumps(result) + said.out + said.err


@pytest.mark.parametrize("fault", ["crash", "error reply"])
def test_a_failing_pass_over_a_measuring_text_quotes_no_word(monkeypatch, fault):
    def run(args, input=None, **kwargs):
        if fault == "crash":
            return subprocess.CompletedProcess(args, 1, "", "panicked at held-one")
        reply = {"type": "error", "id": "0", "code": "bad_request", "message": "bad word held-one"}
        return subprocess.CompletedProcess(args, 0, json.dumps(reply) + "\n", "")

    monkeypatch.setattr(Q.subprocess, "run", run)
    for ask in (lambda: Q.check_words("p", "f", ["held-one"], 1, held_out=True),
                lambda: Q.suggest_fixes("p", "f", ["held-one"], 1)):
        with pytest.raises(SystemExit) as failed:
            ask()
        assert "held-one" not in str(failed.value)


@pytest.mark.parametrize("changed", [
    "quality/added-stems/h.roots.json", "quality/added-stems/h.judged.json", "quality/wordlists/h.tsv.gz",
])
def test_key_changes_with_each_measuring_input(tmp_path, changed):
    root = make_held_root(tmp_path)
    before = key(root)
    (root / changed).write_bytes(b"other")
    assert key(root) != before


@pytest.mark.parametrize("which", ["before", "after"])
def test_an_undecided_measuring_word_keeps_the_result_uncached(which):
    row = {"capped": 0, "timedOut": 0, "fixTimedOut": 0}
    held = {"before": dict(row), "after": dict(row)}
    held[which]["timedOut"] = 1
    assert Q.cacheable({"sources": [], "heldOut": [held]}) is False


def test_the_committed_measuring_files_are_well_formed():
    root = Path(__file__).resolve().parent.parent
    corpora = [c for lang in (root / "grammars").iterdir() for c in Q.corpora_of(lang.name)]
    found = Q.M.problems(corpora, root)
    assert found == []


def test_the_format_check_finds_bad_files_without_the_engine(tmp_path):
    good = make_held_root(tmp_path / "good")
    bad = make_held_root(tmp_path / "bad", stems=document(entry(1, "two words")), judged=None)
    assert Q.M.problems(Q.corpora_of("xx", good), good) == []
    assert Q.M.problems(Q.corpora_of("xx", bad), bad) == ["h: entry 1 of the list of added stems is not well formed"]


@pytest.mark.parametrize("text, expected", [
    ("Ankara 1990'larda,", ["Ankara", "1990'larda"]),
    ("(Sosyo-ekonomik) durum.", ["Sosyo-ekonomik", "durum"]),
    ("yapt\u0131klar\u0131' dedi", ["yapt\u0131klar\u0131", "dedi"]),
    ("Ankara\u2019n\u0131n \u2018evi\u2019", ["Ankara\u2019n\u0131n", "evi"]),
    ("gitti\u2014geldi ve/veya", ["gitti", "geldi", "ve", "veya"]),
    ("evet\u2013hay\u0131r", ["evet", "hay\u0131r"]),
    ("bir\u2026iki \u00fc\u00e7..d\u00f6rt", ["bir", "iki", "\u00fc\u00e7", "d\u00f6rt"]),
    ("1990\u20131995'te", ["1995'te"]),
])
def test_a_measuring_text_is_split_only_at_the_listed_marks(text, expected):
    assert [t for t, is_word in Q.M.tokens(text) if is_word] == expected


def test_tokens_without_a_letter_are_counted_and_left_out():
    text = "1990 12:30 50% 1990\u20131995'te . - \u2014 saat"
    counts, tokeniser, extra = W.count_words({"group": "heldout"}, [text])
    assert dict(counts) == {"1995'te": 1, "saat": 1}
    assert (tokeniser, extra) == (Q.M.TOKENISER, "\tsetAside=4")


def test_other_lists_are_split_as_before():
    counts, tokeniser, extra = W.count_words({"group": "nt"}, ["1990'larda ve/veya"])
    assert dict(counts) == {"larda": 1, "ve": 1, "veya": 1}
    assert (tokeniser, extra) == ("letters-and-marks-1", "")
