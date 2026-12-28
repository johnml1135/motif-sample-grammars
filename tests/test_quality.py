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
    return tmp_path


def key(root, version="v1.0.0"):
    return Q.cache_key("xx", Q.inputs_of("xx", version, root))


def test_key_is_stable_and_ignores_the_v_of_the_version(tmp_path):
    root = make_root(tmp_path)
    assert key(root) == key(root) == key(root, "1.0.0")
    assert key(root, "v1.0.1") != key(root)


@pytest.mark.parametrize("changed", [
    "grammars/xx/project/xx.fwdata", "grammars/xx/project/extra.ldml",
    "quality/wordlists/a.tsv.gz", "tools/quality.py",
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

    def __init__(self, accepts, drop=0, returncode=0, extra=None, unlocks=None, refuses=(), statuses=None):
        self.accepts, self.drop, self.returncode, self.extra = set(accepts), drop, returncode, extra
        self.unlocks, self.refuses, self.statuses = unlocks or {}, set(refuses), statuses or {}
        self.commands, self.requests, self.asked = [], [], []

    def __call__(self, args, input=None, **kwargs):
        if args[1:] == ["--version"]:
            return subprocess.CompletedProcess(args, 0, "pangloss 1.0.0\nbuild x\n", "")
        self.commands.append(args[1:])
        lines = [json.dumps({"type": "ready"})]
        accepts = set(self.accepts)
        stems = []
        for line in input.splitlines():
            request = json.loads(line)
            if request["op"] == "inventory":
                lines.append(json.dumps({"type": "result", "id": request["id"], "stemClasses": CLASSES}))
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


CLASSES = [{"id": "sig_n", "pos": {"id": "pos-n", "label": "N"}, "mpr": []},
           {"id": "sig_v", "pos": {"id": "pos-v", "label": "V"}, "mpr": []}]


def entry(number, stem, gloss, signature="sig_n"):
    return {"id": f"pgl_{number}", "stem": stem, "gloss": gloss, "signatures": [signature]}


def document(*entries, signatures=CLASSES):
    return {"schemaVersion": 2, "grammarName": "xx", "signatures": list(signatures), "entries": list(entries)}


# Two entries with one gloss and part of speech are one word: three entries add two stems.
STEMS = document(entry(1, "mu", "person"), entry(2, "wa", "person"), entry(3, "lim", "farm", "sig_v"))
UNLOCKS = {"mu": ["held-one"], "lim": ["held-two"]}
JUDGED = {"judgedBy": "AI", "notValid": [{"word": "held-typo", "reason": "a typing error"}]}


def make_held_root(tmp_path, stems=STEMS, judged=JUDGED):
    root = make_measured_root(tmp_path)
    corpora = json.loads((root / "quality" / "corpora.json").read_text())["corpora"]
    corpora.append({"id": "h", "lang": "xx", "group": "heldout"})
    (root / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    text = "held-known\t4\nheld-one\t3\nheld-two\t2\nheld-three\t1\nheld-typo\t10\nshared\t1\n"
    (root / "quality" / "wordlists" / "h.tsv.gz").write_bytes(gzip.compress(text.encode(), mtime=0))
    (root / "quality" / "added-stems").mkdir()
    for name, data in (("h.roots.json", stems), ("h.judged.json", judged)):
        if data is not None:
            (root / "quality" / "added-stems" / name).write_text(json.dumps(data), encoding="utf-8")
    return root


def measure_held(monkeypatch, root, **fake):
    fake = FakePangloss(["held-known", "shared"], **{"unlocks": UNLOCKS, **fake})
    monkeypatch.setattr(Q.subprocess, "run", fake)
    return Q.measure("xx", "pangloss", "v1.0.0", root, jobs=2), fake


def test_a_held_out_text_is_measured_before_and_after_its_stems(monkeypatch, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    [held] = result["heldOut"]
    # The word judged not valid leaves both denominators, by running and by distinct words.
    assert held["before"]["tokens"] == {"covered": 5, "total": 11}
    assert held["after"]["tokens"] == {"covered": 10, "total": 11}
    assert held["before"]["types"] == {"covered": 2, "total": 5}
    assert held["after"]["types"] == {"covered": 4, "total": 5}
    assert held["excluded"] == {"types": 1, "tokens": 10}
    assert (held["stemsAdded"], held["entries"], held["judgedBy"]) == (2, 3, "AI")


def test_added_stems_and_held_out_words_reach_no_other_figure(monkeypatch, tmp_path):
    unlocks = {"mu": ["held-one", "first", "apart"]}
    with_held, fake = measure_held(monkeypatch, make_held_root(tmp_path / "with"), unlocks=unlocks)
    monkeypatch.setattr(Q.subprocess, "run", FakePangloss(["held-known", "shared"], unlocks=unlocks))
    without = Q.measure("xx", "pangloss", "v1.0.0", make_measured_root(tmp_path / "without"), jobs=2)
    for name in ("sources", "groups", "nonWords"):
        assert with_held[name] == without[name]
    assert "heldOut" not in without
    loaded = [words for words, stems in fake.asked if stems]
    assert loaded and all(w.startswith("held-") or w == "shared" for words in loaded for w in words)


def test_the_result_holds_no_word_of_a_held_out_text(monkeypatch, tmp_path):
    result, _ = measure_held(monkeypatch, make_held_root(tmp_path))
    assert "held-" not in json.dumps(result)


@pytest.mark.parametrize("change, message", [
    ({"fake": {"refuses": ["wa"]}}, "cannot use 1 entries: pgl_2"),
    ({"fake": {"extra": {"type": "error", "id": "lexicon", "code": "lexicon_invalid"}}}, "refused"),
    ({"stems": None}, "is missing"),
    ({"stems": document(entry(1, "mu", "person", "sig_x"))}, "sig_x"),
    ({"stems": document(entry(1, "mu", "person"),
                        signatures=[{"id": "sig_n", "pos": {"id": "pos-gone", "label": "N"}, "mpr": []}])}, "sig_n"),
    ({"judged": {"notValid": JUDGED["notValid"]}}, "judgedBy"),
    ({"judged": {"judgedBy": "AI", "notValid": [{"word": "absent", "reason": "x"}]}}, "item 1"),
    ({"judged": {"judgedBy": "AI", "notValid": [{"word": "held-typo"}]}}, "item 1"),
])
def test_a_held_out_text_that_cannot_be_measured_as_written_fails(monkeypatch, tmp_path, change, message):
    root = make_held_root(tmp_path, **{k: v for k, v in change.items() if k != "fake"})
    with pytest.raises(SystemExit, match=message):
        measure_held(monkeypatch, root, **change.get("fake", {}))


@pytest.mark.parametrize("changed", [
    "quality/added-stems/h.roots.json", "quality/added-stems/h.judged.json", "quality/wordlists/h.tsv.gz",
])
def test_key_changes_with_each_held_out_input(tmp_path, changed):
    root = make_held_root(tmp_path)
    (root / "tools").joinpath("quality.py").write_text("script", encoding="utf-8")
    before = key(root)
    (root / changed).write_bytes(b"other")
    assert key(root) != before


@pytest.mark.parametrize("which", ["before", "after"])
def test_an_undecided_held_out_word_keeps_the_result_uncached(which):
    row = {"capped": 0, "timedOut": 0}
    held = {"before": dict(row), "after": dict(row)}
    held[which]["timedOut"] = 1
    assert Q.cacheable({"sources": [], "heldOut": [held]}) is False


@pytest.mark.parametrize("word, status", [
    ("held-nyuma-mbele", {"status": "incomplete", "limits": ["invalid_shape"]}),
    ("held-\u03bbugha", {"status": "other-script"}),
    ("held-\u0430na", {"status": "wrong-script"}),
    ("held-etc", {"status": "ignored"}),
])
def test_a_word_the_engine_passes_over_stays_in_the_held_out_total(monkeypatch, tmp_path, word, status):
    root = make_held_root(tmp_path)
    path = root / "quality" / "wordlists" / "h.tsv.gz"
    path.write_bytes(gzip.compress(gzip.decompress(path.read_bytes()) + f"{word}\t7\n".encode(), mtime=0))
    result, _ = measure_held(monkeypatch, root, statuses={word: status})
    [held] = result["heldOut"]
    for row, covered in ((held["before"], 5), (held["after"], 10)):
        assert row["tokens"] == {"covered": covered, "total": 18}
        assert row["types"]["total"] == 6
        assert row["skipped"] == 1
