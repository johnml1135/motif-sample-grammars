import gzip
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import quality as Q  # noqa: E402
import wordlists as W  # noqa: E402
import wordstates as G  # noqa: E402


def make_root(tmp_path):
    (tmp_path / "grammars" / "xx" / "project").mkdir(parents=True)
    (tmp_path / "grammars" / "xx" / "project" / "xx.fwdata").write_text("grammar", encoding="utf-8")
    (tmp_path / "quality" / "wordlists").mkdir(parents=True)
    corpora = [{"id": "a", "lang": "xx", "group": "nt"}]
    (tmp_path / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    (tmp_path / "quality" / "wordlists" / "a.tsv.gz").write_bytes(gzip.compress(b"word\t1\n", mtime=0))
    (tmp_path / "tools").mkdir()
    (tmp_path / "tools" / "quality.py").write_text("script", encoding="utf-8")
    (tmp_path / "tools" / "heldout.py").write_text("layout", encoding="utf-8")
    (tmp_path / "tools" / "wordstates.py").write_text("grouping", encoding="utf-8")
    return tmp_path


def key(root, version="v1.0.0"):
    return Q.cache_key("xx", Q.inputs_of("xx", version, root))


def test_key_is_stable_and_ignores_the_v_of_the_version(tmp_path):
    root = make_root(tmp_path)
    assert key(root) == key(root) == key(root, "1.0.0")
    assert key(root, "v1.0.1") != key(root)


@pytest.mark.parametrize("changed", [
    "grammars/xx/project/xx.fwdata", "grammars/xx/project/extra.ldml",
    "quality/wordlists/a.tsv.gz", "tools/quality.py", "tools/heldout.py", "tools/wordstates.py",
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
    row = Q.G.tally({"a": 3, "b": 1, "c": 1}, {"a": "accepted", "b": "rejected", "c": "capped"})
    assert row["types"] == {"covered": 1, "total": 3}
    assert row["tokens"] == {"covered": 3, "total": 5}
    assert (row["capped"], row["timedOut"], row["skipped"]) == (1, 0, 0)


def test_tokens_keep_inner_apostrophes_and_hyphens_only():
    assert list(W.tokens("'Ng'ombe' wa-pili - 12a, b.")) == ["Ng'ombe", "wa-pili", "a", "b"]


def test_conllu_gives_surface_words_only(tmp_path):
    rows = ["# text = Vuolgge, mannat!", "1-2\tVuolgge\t_", "1\tvuol\tLEMMA", "2\tgge\tLEMMA", "3\t,\t,",
            "3.1\tghost\tLEMMA", "4\tmannat\tLEMMA", "5\t!\t!", "", "# sent_id = 2", "1\tdola\tLEMMA",
            "2\t2026\t2026", ""]
    url = "https://example.org/sample.conllu"
    data = "\n".join(rows).encode("utf-8")
    (tmp_path / hashlib.sha256(url.encode()).hexdigest()[:16]).write_bytes(data)
    corpus = {"id": "c", "url": url, "format": "conllu", "sha256": hashlib.sha256(data).hexdigest()}
    words = W.count_words(corpus, W.lines_of(corpus, tmp_path))[0]
    # The range's own form stands for its parts; the empty node, lemmas, punctuation and digits are left out.
    assert words == {"Vuolgge": 1, "mannat": 1, "dola": 1}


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
        self.suggested, self.documents = [], []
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
                rows = self.roots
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
                self.documents.append(request["document"])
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
def judged(set_aside=("held-typo",), stems=(1, 2, 3, 4), fixes=(), gaps=(), same=((3, 4),), who="agent"):
    return {"setAside": [{"word": w, "reason": "a typing error", "judgedBy": who} for w in set_aside],
            "addedStems": [{"id": eid(n), "judgedBy": who} for n in stems],
            "rightFixes": [{"word": w, "fix": f, "judgedBy": who} for w, f in fixes],
            "grammarGaps": [{"word": w, "judgedBy": who} for w in gaps],
            "sameWord": [[eid(n) for n in group] for group in same]}


JUDGED = judged()
HELD_WORDS = {"held-known": 4, "held-one": 3, "held-two": 2, "held-three": 1, "held-typo": 10, "shared": 1}


HELD = re.compile(r"held-(one|two|three|four|known|typo|gone)")  # words of the sets these tests make


def write_held_list(root, words, tokeniser=Q.M.TOKENISER, aside=0):
    text = f"# h\ttokeniser={tokeniser}\tsetAside={aside}\n" + "".join(f"{w}\t{n}\n" for w, n in words.items())
    (root / "quality" / "wordlists" / "h.tsv.gz").write_bytes(gzip.compress(text.encode(), mtime=0))


def make_held_root(tmp_path, stems=STEMS, judged="auto", words=HELD_WORDS, registered=None, **listed):
    if judged == "auto":
        numbers = [int(e["id"][4:-1]) for e in stems["entries"]] if isinstance(stems, dict) else []
        judged = globals()["judged"](stems=numbers, same=((3, 4),) if {3, 4} <= set(numbers) else ())
    root = make_measured_root(tmp_path)
    corpora = json.loads((root / "quality" / "corpora.json").read_text())["corpora"]
    corpora.append({"id": "h", "lang": "xx", "group": "heldout", "title": "T", "domain": "news",
                    "attribution": "A", "licence": "L", "licenceUrl": "u", "sourceMatch": ["x.org/h"],
                    **(registered or {})})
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
    result = Q.measure("xx", "pangloss", "v1.0.0", root, jobs=2)
    result["heldOut"] = Q.measure_held_sets("xx", "pangloss", "v1.0.0", root, jobs=2)["heldOut"]
    return result, fake


def test_a_held_out_set_is_measured_before_and_after_its_stems(monkeypatch, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path, aside=6))
    [held] = result["heldOut"]
    # The word set aside leaves both totals, by running and by different words.
    assert held["before"]["tokens"] == {"covered": 5, "total": 11}
    assert held["after"]["tokens"] == {"covered": 10, "total": 11}
    assert held["before"]["types"] == {"covered": 2, "total": 5}
    assert held["after"]["types"] == {"covered": 4, "total": 5}
    assert held["numerals"] == 6
    assert held["judges"] == {"agent": 5, "person": 0}


def test_every_word_is_in_one_state(monkeypatch, tmp_path):
    root = make_held_root(tmp_path, words={**HELD_WORDS, "held-four": 2},
                          judged=judged(gaps=("held-three", "held-known", "held-absent"), who="Ann Example"))
    held = measure_held(monkeypatch, root)[0]["heldOut"][0]
    states = {name: (n["types"], n["tokens"]) for name, n in held["states"].items()}
    # A gap judgement of a word that parses, or is not there, counts as stale and changes no state.
    assert states == {"parses": (2, 5), "needsStem": (2, 5), "grammarGap": (1, 1), "setAside": (1, 10),
                      "notJudged": (1, 2)}
    assert sum(n for n, _ in states.values()) == 7
    assert held["staleGaps"] == 2
    assert held["judges"] == {"agent": 0, "person": 8}
    assert held["before"]["tokens"]["total"] == 13  # a word not judged yet counts as a failure


def test_each_entry_is_a_word_unless_the_judged_file_joins_them(monkeypatch, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    assert result["heldOut"][0]["stemsAdded"] == 3


def test_a_stem_with_a_root_entry_or_that_parses_is_not_counted(monkeypatch, tmp_path):
    roots = [{"kind": "root", "form": "mu", "category": "n"},
             {"kind": "root", "form": "WA", "category": "v"},  # any class, ignoring case
             {"kind": "root", "form": "lim\u2019", "lexemeForm": "lim", "category": "v"},
             {"kind": "prefix", "form": "lima", "category": "v"}]
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path), roots=roots)
    held = result["heldOut"][0]
    # "lima" has only an affix of its form, so its word is still added.
    assert (held["stemsAdded"], held["alreadyInGrammar"]) == (1, 3)


# The grammar stores these under another form (kitab, kitap\u2019, reng, ankara\u2019), but they parse.
@pytest.mark.parametrize("stem, parses", [("kitap", "kitap"), ("a\u011fa\u00e7", "a\u011fa\u00e7"),
                                          ("renk", "Renk"), ("ankara", "Ankara"), ("istanbul", "\u0130stanbul"),
                                          ("Masa", "masa")])
def test_a_stem_that_parses_in_some_casing_is_not_counted(monkeypatch, tmp_path, stem, parses):
    fake = FakePangloss(["held-known", parses])
    monkeypatch.setattr(Q.subprocess, "run", fake)
    root = make_held_root(tmp_path, stems=document(entry(1, stem)))
    held = Q.measure_held_sets("xx", "pangloss", "v1.0.0", root, jobs=2)["heldOut"][0]
    assert (held["stemsAdded"], held["alreadyInGrammar"]) == (0, 1)


def test_a_stem_of_an_unknown_class_is_left_out_and_the_pair_stays(monkeypatch, capsys, tmp_path):
    gone = {"id": "sig_x", "pos": {"id": "pos-n", "label": "n"}, "mpr": []}
    stems = document(*STEMS["entries"], entry(9, "held-gone", signature="sig_x"), signatures=[*CLASSES, gone])
    result, fake = measure_held(monkeypatch, make_held_root(tmp_path, stems=stems))
    held = result["heldOut"][0]
    assert (held["droppedStems"], held["stemsAdded"]) == (1, 3)
    assert held["after"]["tokens"] == {"covered": 10, "total": 11}
    [sent] = {json.dumps(d) for d in fake.documents}
    assert "held-gone" not in sent and "sig_x" not in sent
    said = capsys.readouterr()
    assert not HELD.search(json.dumps(result) + said.out + said.err)


def fixes(monkeypatch, tmp_path, suggestions, judged=JUDGED, **fake):
    given = judged
    words = {**HELD_WORDS, "guzel": 5}
    result, used = measure_held(monkeypatch, make_held_root(tmp_path, words=words, judged=given),
                                suggestions=suggestions, **fake)
    return result, result["heldOut"][0]["before"], used


GUZEL = [("g\u00fczel", "diacritic")]
CONFIRMED = judged(fixes=[("guzel", "g\u00fczel")])


@pytest.mark.parametrize("kind", ["case", "script"])
def test_a_single_fix_of_case_or_script_counts_by_itself(monkeypatch, tmp_path, kind):
    result, row, used = fixes(monkeypatch, tmp_path, {"guzel": [("Guzel", kind)]})
    assert row["tokens"] == {"covered": 10, "total": 16}
    assert (row["fixed"], row["unread"]) == ({"types": 1, "tokens": 5}, {"types": 0, "tokens": 0})
    # Only words the text's pass turned down are asked, without edits and with bounds.
    asked = [(word, request) for word, _, request in used.suggested]
    assert {w for w, _ in asked} == {"held-one", "held-two", "held-three", "guzel"}
    assert all(r["maxEdits"] == 0 and r["timeoutMs"] <= 10000 and r["maxSuggestions"] <= 50 for _, r in asked)
    assert "fixed" not in result["sources"][0]


@pytest.mark.parametrize("confirmed", [(), (("guzel", "other"),)])
def test_an_accent_fix_nobody_confirmed_does_not_count(monkeypatch, tmp_path, confirmed):
    result, row, _ = fixes(monkeypatch, tmp_path, {"guzel": GUZEL}, judged=judged(fixes=confirmed))
    assert row["fixed"] == {"types": 0, "tokens": 0}
    assert row["unread"] == {"types": 1, "tokens": 5}
    assert result["heldOut"][0]["staleFixes"] == len(confirmed)


def test_a_confirmed_accent_fix_counts_and_an_unmatched_one_is_counted(monkeypatch, tmp_path):
    both = judged(fixes=[("guzel", "g\u00fczel"), ("held-absent", "x")])
    result, row, _ = fixes(monkeypatch, tmp_path, {"guzel": GUZEL}, judged=both)
    assert (row["fixed"]["tokens"], row["unread"]["tokens"]) == (5, 0)
    assert result["heldOut"][0]["staleFixes"] == 1


@pytest.mark.parametrize("answer, ambiguous, incomplete", [
    ([("olmu\u015f", "diacritic"), ("\u00f6lm\u00fc\u015f", "diacritic")], 1, 0),
    ({"complete": False, "stopReason": "deadline", "suggestions": [{"word": "x", "kind": "case"}]}, 0, 1),
    ({"complete": True, "limits": ["diacritic_variants_capped"], "suggestions": []}, 0, 1),
    ([("x", "edit")], 0, 0),
    ([], 0, 0),
])
def test_only_a_single_complete_fix_counts(monkeypatch, tmp_path, answer, ambiguous, incomplete):
    result, row, _ = fixes(monkeypatch, tmp_path, {"guzel": answer})
    assert row["tokens"]["covered"] == 5 and row["fixed"] == {"types": 0, "tokens": 0}
    assert (row["ambiguous"], row["incomplete"]) == (ambiguous, incomplete)
    assert result["heldOut"][0]["limited"]["types"] == incomplete


def test_a_fix_that_counted_stays_when_stems_make_it_ambiguous(monkeypatch, tmp_path):
    two = GUZEL + [("x", "diacritic")]
    result, _, _ = fixes(monkeypatch, tmp_path, {("guzel", False): GUZEL, ("guzel", True): two}, judged=CONFIRMED)
    held = result["heldOut"][0]
    assert (held["before"]["fixed"]["types"], held["after"]["fixed"]["types"]) == (1, 1)
    assert (held["after"]["ambiguous"], held["staleFixes"]) == (0, 0)


def reader(monkeypatch, tmp_path, ignored=True):
    fake = FakePangloss(["held-known", "shared"], unlocks=UNLOCKS, suggestions={"guzel": GUZEL})

    def run(args, input=None, **kwargs):
        if args[0] == "git":
            return subprocess.CompletedProcess(args, 0 if ignored else 1, "", "")
        return fake(args, input=input, **kwargs)

    monkeypatch.setattr(Q.subprocess, "run", run)
    monkeypatch.delenv("CI", raising=False)
    gone = {"id": "sig_x", "pos": {"id": "pos-n", "label": "n"}, "mpr": []}
    stems = document(entry(9, "held-gone", signature="sig_x"), signatures=[gone])
    return make_held_root(tmp_path, stems=stems, words={**HELD_WORDS, "guzel": 5})


def test_fixes_writes_the_unread_fixes_and_left_out_stems_and_prints_counts(monkeypatch, capsys, tmp_path):
    root = reader(monkeypatch, tmp_path)
    Q.write_to_judge("xx", "pangloss", root=root, jobs=2)
    written = root / "quality" / "local"
    assert (written / "h.unread-fixes.tsv").read_text(encoding="utf-8") == (
        "word\tfix\tkind\tcount\nguzel\tg\u00fczel\tdiacritic\t5\n")
    assert f"{eid(9)}\theld-gone\t" in (written / "h.dropped-stems.tsv").read_text(encoding="utf-8")
    assert "held-one\t3\n" in (written / "h.not-judged.tsv").read_text(encoding="utf-8")
    said = capsys.readouterr()
    assert "guzel" not in said.out + said.err and "held-" not in said.out + said.err


@pytest.mark.parametrize("ci, ignored, why", [("true", True, "CI"), ("1", True, "CI"), (None, False, "not ignored")])
def test_fixes_writes_nothing_in_ci_or_where_git_would_see_it(monkeypatch, tmp_path, ci, ignored, why):
    root = reader(monkeypatch, tmp_path, ignored)
    if ci:
        monkeypatch.setenv("CI", ci)
    with pytest.raises(SystemExit, match=why):
        Q.write_to_judge("xx", "pangloss", root=root, jobs=2)
    assert not (root / "quality" / "local").exists()


def test_the_default_folder_for_words_is_ignored_by_git():
    root = Path(__file__).resolve().parent.parent
    path = Q.M.local_dir(root) / "h.unread-fixes.tsv"
    assert subprocess.run(["git", "-C", str(root), "check-ignore", "-q", str(path)]).returncode == 0


def test_an_unexpected_error_is_named_by_its_type_only(monkeypatch, capsys, tmp_path):
    def fail(*args):
        raise ValueError("held-one")

    monkeypatch.setattr(Q, "load_added", fail)
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    said = capsys.readouterr()
    assert "(ValueError)" in said.out
    assert not HELD.search(json.dumps(result) + said.out + said.err)


def workflow(name):
    path = Path(__file__).resolve().parent.parent / ".github/workflows" / name
    loaded = yaml.safe_load(path.read_text("utf-8"))
    loaded["on"] = loaded.pop(True)  # YAML 1.1 reads the key `on` as true
    return loaded


def step(job, start):
    return next(s for s in job["steps"] if s.get("name", "").startswith(start))


def test_the_deploy_never_measures_or_waits_for_held_out_sets():
    pages, walk = workflow("pages.yml"), workflow("walkthroughs.yml")
    action = yaml.safe_load((Path(__file__).resolve().parent.parent / ".github/actions/build-site/action.yml").read_text("utf-8"))
    jobs = pages["jobs"]
    assert set(jobs) == {"quality", "build", "walkthroughs", "deploy"} and jobs["build"]["needs"] == "quality"
    # What publishing runs besides its own steps, so that the checks below see all of it.
    assert jobs["walkthroughs"]["needs"] == "build" and jobs["walkthroughs"]["uses"] == "./.github/workflows/walkthroughs.yml"
    assert jobs["deploy"]["needs"] == ["build", "walkthroughs"]
    steps = [s for job in [*jobs.values(), *walk["jobs"].values()] for s in job.get("steps", [])] + action["runs"]["steps"]
    assert {s["uses"] for s in steps if s.get("uses", "").startswith(".")} == {"./.github/actions/build-site"}
    assert set(walk["jobs"]) == {"walk"} and not {"needs", "uses"} & set(walk["jobs"]["walk"])
    for ran in (str(pages), str(walk), str(action)):
        for measures_or_waits in ("quality.py held", "gh workflow run", "gh run ", "workflow_run"):
            assert measures_or_waits not in ran
    # Only the quality job reads the held-out figures, from the cache, and a miss does not stop it.
    assert "quality-heldout" not in str(walk) + str(action)


def test_held_out_sets_are_measured_in_a_run_that_is_not_cancelled_and_cannot_start_itself():
    held = workflow("held-out.yml")
    assert set(held["on"]) == {"push", "workflow_dispatch"}
    assert held["concurrency"]["cancel-in-progress"] is False
    jobs = held["jobs"]
    assert jobs["measure"]["if"] == "needs.list.outputs.langs != '[]'"
    assert Q.HELD_SECONDS <= (jobs["measure"]["timeout-minutes"] - 10) * 60
    assert "permissions" not in jobs["measure"] and held["permissions"] == {"contents": "read"}
    assert [n for n, j in jobs.items() if "actions" in j.get("permissions", {})] == ["publish"]
    start = str(jobs["publish"])
    assert "gh workflow run pages.yml" in start and "gh workflow run held-out" not in str(held)
    assert "workflow_run" not in str(workflow("pages.yml")["on"])


def test_the_deploy_reads_the_newest_result_each_run_saved_under_its_own_key():
    measure = workflow("held-out.yml")["jobs"]["measure"]
    fetch = step(workflow("pages.yml")["jobs"]["quality"], "Fetch the held-out")["with"]
    look, keep = step(measure, "Look for")["with"], step(measure, "Keep")["with"]
    prefix = fetch["restore-keys"]
    assert look["restore-keys"] == prefix and look["path"] == fetch["path"] == keep["path"]
    assert keep["key"] == prefix + "${{ github.run_id }}-${{ github.run_attempt }}"
    assert step(measure, "Look for")["if"] == "${{ !inputs.measure_again }}"
    assert step(measure, "Keep")["if"] == step(measure, "Measure")["if"] == "steps.cache.outputs.cache-matched-key == ''"


def test_the_measuring_workflow_takes_the_release_pages_yml_names():
    env = workflow("pages.yml")["env"]
    assert Q.pins() == [f"{name}={env[name]}" for name in Q.PINS]


@pytest.mark.parametrize("failures, measured", [(1, True), (2, False)])
def test_an_engine_failure_is_tried_once_more_and_then_kept(monkeypatch, tmp_path, failures, measured):
    real, calls = Q.load_added, []

    def fails(*args, **kwargs):
        calls.append(1)
        if len(calls) <= failures:
            raise ValueError("boom")
        return real(*args, **kwargs)

    monkeypatch.setattr(Q, "load_added", fails)
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    assert len(calls) == 2
    assert ("before" in result["heldOut"][0]) is measured
    assert measured or result["heldOut"] == [{"id": "h", "notMeasured": Q.ENGINE_FAILED}]


def test_only_a_registered_set_asks_for_the_job(tmp_path):
    assert Q.held_langs(make_held_root(tmp_path / "with")) == ["xx"]
    assert Q.held_langs(make_measured_root(tmp_path / "without")) == []


def test_time_that_runs_out_is_named_and_leaves_the_other_figures(monkeypatch, tmp_path):
    monkeypatch.setattr(Q, "HELD_SECONDS", 0)
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    assert result["heldOut"] == [{"id": "h", "notMeasured": Q.TIME_RAN_OUT}]
    assert result["groups"]["nt"]["tokens"]["total"] == 6


def test_time_that_runs_out_inside_an_engine_call_is_named(monkeypatch, tmp_path):
    def slow(*args, **kwargs):
        raise subprocess.TimeoutExpired("pangloss", 1)

    monkeypatch.setattr(Q, "load_added", slow)
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    assert result["heldOut"] == [{"id": "h", "notMeasured": Q.TIME_RAN_OUT}]


@pytest.mark.parametrize("use", ["copied", "consulted"])
def test_the_check_refuses_a_text_the_grammar_lists_as_a_source(tmp_path, use):
    root = make_held_root(tmp_path)
    (root / "grammars" / "xx" / "SOURCES.yaml").write_text(
        f"sources:\n  - name: A text\n    url: https://X.org/h/all\n    use: {use}\n", encoding="utf-8")
    [problem] = Q.M.problems(Q.corpora_of("xx", root), root)
    assert f"SOURCES.yaml lists the same text as {use}" in problem


@pytest.mark.parametrize("domain", ["", "News", "health", "scripture"])
def test_a_set_needs_one_domain_of_the_list(monkeypatch, tmp_path, domain):
    root = make_held_root(tmp_path, registered={"domain": domain})
    assert any("domain" in p for p in Q.M.problems(Q.corpora_of("xx", root), root))
    assert "domain" in measure_held(monkeypatch, root)[0]["heldOut"][0]["notMeasured"]


def test_the_domains_are_the_six_chosen():
    assert Q.M.DOMAINS == ("Scripture", "news", "encyclopedia", "conversation", "fiction", "official")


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


def test_added_stems_and_held_out_words_reach_no_other_figure(monkeypatch, tmp_path):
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
    "unsigned": ({"judged": {"setAside": [{"word": "held-typo", "reason": "x"}]}}, {}, "setAside item 1"),
    "ai": ({"judged": judged(who="AI")}, {}, "judgedBy is"),
    "bad word": ({"judged": judged(set_aside=("held-absent",))}, {}, "not in the list"),
    "bad fix": ({"judged": {"rightFixes": [{"word": "held-one", "judgedBy": "agent"}]}}, {}, "rightFixes item 1"),
    "stem not judged": ({"judged": judged(stems=(1, 2, 3))}, {}, "addedStems must say"),
    "bad group": ({"judged": {**judged(), "sameWord": [[eid(1), "held-one"]]}}, {}, "sameWord item 1"),
    "typo": ({"judged": {**judged(), "wrongFixes": []}}, {}, "a field it may not have"),
    "old list": ({"tokeniser": "letters-and-marks-1"}, {}, "rule for held-out sets"),
    "crash": ({}, {"crash_on": "held-two"}, "the engine did not complete the measurement"),
}


@pytest.mark.parametrize("name", BAD)
def test_a_bad_held_out_set_loses_only_its_pair_and_names_no_word(monkeypatch, capsys, tmp_path, name):
    files, fake, why = BAD[name]
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path, **files), **fake)
    [held] = result["heldOut"]
    assert set(held) == {"id", "notMeasured"} and why in held["notMeasured"]
    assert result["groups"]["nt"]["tokens"]["total"] == 6 and len(result["sources"]) == 3
    said = capsys.readouterr()
    assert not HELD.search(json.dumps(result) + said.out + said.err)


def test_no_word_of_a_held_out_set_reaches_the_result_or_the_log(monkeypatch, capsys, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    said = capsys.readouterr()
    assert not HELD.search(json.dumps(result) + said.out + said.err)


@pytest.mark.parametrize("fault", ["crash", "error reply"])
def test_a_failing_pass_over_a_held_out_set_quotes_no_word(monkeypatch, fault):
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
def test_key_changes_with_each_held_out_input(tmp_path, changed):
    root = make_held_root(tmp_path)
    before = key(root)
    (root / changed).write_bytes(b"other")
    assert key(root) != before


def test_the_committed_held_out_files_are_well_formed():
    root = Path(__file__).resolve().parent.parent
    corpora = [c for lang in (root / "grammars").iterdir() for c in Q.corpora_of(lang.name)]
    found = Q.M.problems(corpora, root)
    assert found == []


def test_the_format_check_finds_bad_files_without_the_engine(tmp_path):
    good = make_held_root(tmp_path / "good")
    bad = make_held_root(tmp_path / "bad", stems=document(entry(1, "two words")))
    assert Q.M.problems(Q.corpora_of("xx", good), good) == []
    assert Q.M.problems(Q.corpora_of("xx", bad), bad) == ["h: entry 1 of the list of added stems is not well formed"]


@pytest.mark.parametrize("text, expected", [
    ("Ankara 1990'larda,", ["Ankara", "1990'larda"]),
    ("(Sosyo-ekonomik) durum.", ["Sosyo-ekonomik", "durum"]),
    ("yapt\u0131klar\u0131' dedi.", ["yapt\u0131klar\u0131'", "dedi"]),
    ("paris\u2019.", ["paris\u2019"]),
    ("\u2018iki evi\u2019 dedi", ["iki", "evi", "dedi"]),
    ("'masa', dedi", ["masa", "dedi"]),
    ("\"kitap\u2019\" `ev` Ankara|", ["kitap\u2019", "ev", "Ankara"]),
    ("\u200bAnka\u200bra\u200e \ufeffev\u00ad \u200c\u00f6z\u200c", ["Ankara", "ev", "\u00f6z"]),
    ("mi\u200cravam \u00b0C +ev=", ["mi\u200cravam", "C", "ev"]),
    ("Ankara\u2019n\u0131n \u2018evi\u2019", ["Ankara\u2019n\u0131n", "evi"]),
    ("gitti\u2014geldi ve/veya", ["gitti", "geldi", "ve", "veya"]),
    ("evet\u2013hay\u0131r", ["evet", "hay\u0131r"]),
    ("bir\u2026iki \u00fc\u00e7..d\u00f6rt", ["bir", "iki", "\u00fc\u00e7", "d\u00f6rt"]),
    ("1990\u20131995'te", ["1995'te"]),
])
def test_a_held_out_set_is_split_only_at_the_listed_marks(text, expected):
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


def test_the_check_wants_every_listed_text_credited(tmp_path):
    root = make_held_root(tmp_path)
    [corpus] = [c for c in Q.corpora_of("xx", root) if c["group"] == "heldout"]
    text = dict.fromkeys(Q.M.TEXT_FIELDS, "x")
    check = {"by": "agent", "sample": 4, "agreed": 3, "blind": False, "corrected": 1, "listsRead": ["added stems"]}
    assert Q.M.problems([{**corpus, "texts": [text], "crossCheck": check}], root) == []
    for bad in ({**text, "licence": ""}, {**text, "author": 7}):
        [said] = Q.M.problems([{**corpus, "texts": [text, bad]}], root)
        assert "every item of `texts`" in said
    for bad in ("agent", {**check, "agreed": 5}, {**check, "sample": "4"}):
        [said] = Q.M.problems([{**corpus, "crossCheck": bad}], root)
        assert "`crossCheck` needs" in said


def test_added_stems_in_a_class_of_names_are_counted(monkeypatch, tmp_path):
    named = [{**CLASSES[0], "pos": {"id": "pos-n", "label": "prop"}}, CLASSES[1]]
    monkeypatch.setitem(globals(), "CLASSES", named)
    held = measure_held(monkeypatch, make_held_root(tmp_path))[0]["heldOut"][0]
    assert (held["stemsAdded"], held["namesAdded"]) == (3, 2)  # "mu" and "wa"; the two "lim" forms are one verb


def test_a_result_with_a_set_not_measured_says_which(tmp_path):
    rows = [{"id": "a", "before": {}}, {"id": "b", "notMeasured": Q.TIME_RAN_OUT}]
    assert Q.unmeasured({"heldOut": rows}) == [f"b: {Q.TIME_RAN_OUT}"]
    assert Q.unmeasured({"heldOut": rows[:1]}) == []


def test_measure_again_keeps_a_result_only_when_every_set_was_measured(monkeypatch, tmp_path):
    out = tmp_path / "out.json"
    result = {"heldOut": [{"id": "b", "notMeasured": Q.TIME_RAN_OUT}]}
    monkeypatch.setattr(Q, "measure_held_sets", lambda *a: result)
    args = ["quality.py", "held-out", "xx", "--pangloss", "p", "--pangloss-version", "v1", "--out", str(out)]
    monkeypatch.setattr(sys, "argv", args)
    Q.main()  # a first result is kept as it is
    monkeypatch.setattr(sys, "argv", [*args, "--all-or-fail"])
    with pytest.raises(SystemExit, match="not kept"):
        Q.main()
    step_run = step(workflow("held-out.yml")["jobs"]["measure"], "Measure")["run"]
    assert "${{ inputs.measure_again && '--all-or-fail' || '' }}" in step_run
